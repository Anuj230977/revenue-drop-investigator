"""Backend tests for the Revenue Drop Investigator.

Expected values are computed independently from the CSV files with pandas,
never by calling the analytics code under test.
"""

from __future__ import annotations

import csv
import math
import os
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.app.analytics import analyze, category_analysis, region_analysis
from backend.app.db import connect
from backend.app.explain import (
    direction_claims_supported,
    label_claims_supported,
    numeric_claims_supported,
    rule_based,
    validate_answer,
)
from backend.app.importer import ImportValidationError, classify, ingest_files, quality
from backend.app.main import app
from backend.app.synthetic import APRIL_GMV, APRIL_N, MAY_GMV, MAY_N, write_synthetic


def _load(tmp_path: Path, label: str = "test") -> dict:
    files = write_synthetic(tmp_path)
    return ingest_files([(p.name, p) for p in files.values()], label)


def _independent_totals(folder: Path, month: str, statuses: set[str]) -> tuple[float, int, float]:
    """Recompute GMV / orders / shipping from the raw CSVs with plain pandas."""
    orders = pd.read_csv(folder / "olist_orders_dataset.csv", dtype=str)
    items = pd.read_csv(folder / "olist_order_items_dataset.csv", dtype={"order_id": str, "order_item_id": str})
    orders = orders.drop_duplicates(subset=["order_id"], keep="first")
    orders["purchase_ts"] = pd.to_datetime(orders["order_purchase_timestamp"], errors="coerce")
    orders = orders[orders["order_status"].str.lower().isin(statuses) & orders["purchase_ts"].notna()]
    items["price"] = pd.to_numeric(items["price"], errors="coerce")
    items["freight_value"] = pd.to_numeric(items["freight_value"], errors="coerce")
    items = items.drop_duplicates(subset=["order_id", "order_item_id"], keep="first")
    items = items[(items["price"] > 0) & (items["freight_value"] >= 0)]
    fact = items.merge(orders[["order_id", "purchase_ts"]], on="order_id", how="inner")
    fact = fact[fact["purchase_ts"].dt.strftime("%Y-%m") == month]
    gmv = float(fact["price"].sum())
    orders_n = int(fact["order_id"].nunique())
    shipping = float(fact["freight_value"].sum())
    return round(gmv, 2), orders_n, round(shipping, 2)


# ---------------------------------------------------------------------------
# Import and validation
# ---------------------------------------------------------------------------


def test_import_reports_counts_and_quality(tmp_path: Path):
    result = _load(tmp_path)
    assert result["files"] == ["customers", "items", "orders", "payments", "products", "translation"]
    assert result["counts"]["orders"] > 1000
    assert result["counts"]["items"] > result["counts"]["orders"]
    codes = {issue["code"] for issue in result["issues"]}
    assert {"invalid_order", "duplicate_order", "duplicate_item", "unmatched_item"} <= codes
    report = quality(result["import_id"])
    assert report["summary"]["orders"] == result["counts"]["orders"]
    assert report["summary"]["gmv"] > 0
    assert report["synthetic"] is False
    assert len(report["files"]) == 6


def test_schema_validation_rejects_bad_files(tmp_path: Path):
    bad = tmp_path / "olist_orders_dataset.csv"
    bad.write_text("order_id,order_status\na,delivered\n", encoding="utf-8")
    with pytest.raises(ImportValidationError) as exc:
        ingest_files([("olist_orders_dataset.csv", bad)], "bad")
    assert "customer_id" in str(exc.value)

    unknown = tmp_path / "notes.csv"
    unknown.write_text("a,b\n1,2\n", encoding="utf-8")
    with pytest.raises(ImportValidationError) as exc:
        ingest_files([("notes.csv", unknown)], "bad")
    assert "not a recognised Olist file" in str(exc.value)


def test_missing_required_file(tmp_path: Path):
    orders = tmp_path / "olist_orders_dataset.csv"
    orders.write_text(
        "order_id,customer_id,order_status,order_purchase_timestamp\n", encoding="utf-8"
    )
    with pytest.raises(ImportValidationError) as exc:
        ingest_files([("olist_orders_dataset.csv", orders)], "bad")
    assert "order_items" in str(exc.value)


def test_duplicate_rows_are_not_double_counted(tmp_path: Path):
    """Two identical item rows must add the price once."""
    tmp = tmp_path / "dup"
    tmp.mkdir()
    orders = tmp / "olist_orders_dataset.csv"
    items = tmp / "olist_order_items_dataset.csv"
    orders.write_text(
        "order_id,customer_id,order_status,order_purchase_timestamp\n"
        "o1,c1,delivered,2025-01-15 10:00:00\n",
        encoding="utf-8",
    )
    items.write_text(
        "order_id,order_item_id,product_id,price,freight_value\n"
        "o1,1,p1,100.0,10.0\n"
        "o1,1,p1,100.0,10.0\n"
        "o1,2,p1,50.0,5.0\n",
        encoding="utf-8",
    )
    result = ingest_files([("olist_orders_dataset.csv", orders), ("olist_order_items_dataset.csv", items)], "dup")
    assert result["counts"]["items"] == 2
    codes = {issue["code"]: issue["count"] for issue in result["issues"]}
    assert codes.get("duplicate_item") == 1
    out = analyze(result["import_id"], "2025-01", "2025-01", ["delivered"])
    # Only one complete month: no comparison, but the monthly row must be exact.
    assert out["months"][0]["gmv"] == 150.0


def test_orphan_items_and_payments_are_excluded(tmp_path: Path):
    tmp = tmp_path / "orphans"
    tmp.mkdir()
    orders = tmp / "olist_orders_dataset.csv"
    items = tmp / "olist_order_items_dataset.csv"
    payments = tmp / "olist_order_payments_dataset.csv"
    orders.write_text(
        "order_id,customer_id,order_status,order_purchase_timestamp\n"
        "o1,c1,delivered,2025-01-15 10:00:00\n",
        encoding="utf-8",
    )
    items.write_text(
        "order_id,order_item_id,product_id,price,freight_value\n"
        "o1,1,p1,100.0,10.0\n"
        "o-missing,1,p1,999.0,10.0\n",
        encoding="utf-8",
    )
    payments.write_text(
        "order_id,payment_sequential,payment_type,payment_value\n"
        "o1,1,credit_card,110.0\n"
        "o-missing,1,credit_card,999.0\n",
        encoding="utf-8",
    )
    result = ingest_files(
        [
            ("olist_orders_dataset.csv", orders),
            ("olist_order_items_dataset.csv", items),
            ("olist_order_payments_dataset.csv", payments),
        ],
        "orphans",
    )
    codes = {issue["code"]: issue["count"] for issue in result["issues"]}
    assert codes["unmatched_item"] == 1
    assert codes["unmatched_payment"] == 1
    out = analyze(result["import_id"], "2025-01", "2025-01", ["delivered"])
    assert out["months"][0]["gmv"] == 100.0


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------


def test_gmv_matches_independent_calculation(tmp_path: Path):
    result = _load(tmp_path)
    folder = tmp_path
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    comp = out["comparison"]
    assert comp is not None
    expected_april = _independent_totals(folder, "2025-04", {"delivered"})
    expected_may = _independent_totals(folder, "2025-05", {"delivered"})
    assert comp["baseline_gmv"] == expected_april[0]
    assert comp["current_gmv"] == expected_may[0]
    assert comp["baseline_orders"] == expected_april[1]
    assert comp["current_orders"] == expected_may[1]
    assert comp["baseline_shipping"] == expected_april[2]
    assert comp["current_shipping"] == expected_may[2]


def test_generator_constants_match_raw_files(tmp_path: Path):
    """The published constants must equal an independent read of the CSVs."""
    files = write_synthetic(tmp_path)
    del files
    april = _independent_totals(tmp_path, "2025-04", {"delivered"})
    may = _independent_totals(tmp_path, "2025-05", {"delivered"})
    assert april[0] == APRIL_GMV
    assert april[1] == APRIL_N
    assert may[0] == MAY_GMV
    assert may[1] == MAY_N


def test_symmetric_decomposition_reconciles(tmp_path: Path):
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    comp = out["comparison"]
    n0, n1 = comp["baseline_orders"], comp["current_orders"]
    a0 = comp["baseline_gmv"] / n0
    a1 = comp["current_gmv"] / n1
    expected_volume = (n1 - n0) * (a0 + a1) / 2
    expected_ticket = (a1 - a0) * (n0 + n1) / 2
    assert math.isclose(comp["volume_effect"], round(expected_volume, 2), abs_tol=0.01)
    assert math.isclose(comp["ticket_effect"], round(expected_ticket, 2), abs_tol=0.01)
    total = comp["volume_effect"] + comp["ticket_effect"]
    assert math.isclose(total, comp["delta_gmv"], abs_tol=0.02)
    assert comp["reconciles"] is True


def _write_small_dataset(folder: Path, rows: list[tuple[str, str, float]]) -> Path:
    """Write a minimal orders+items pair: (order_id, timestamp, price)."""
    folder.mkdir(parents=True, exist_ok=True)
    orders = folder / "olist_orders_dataset.csv"
    items = folder / "olist_order_items_dataset.csv"
    with orders.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["order_id", "customer_id", "order_status", "order_purchase_timestamp"])
        for order_id, ts, _price in rows:
            writer.writerow([order_id, f"c-{order_id}", "delivered", ts])
    with items.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["order_id", "order_item_id", "product_id", "price", "freight_value"])
        for order_id, _ts, price in rows:
            writer.writerow([order_id, 1, "p1", price, 0.0])
    return folder


def test_decomposition_is_exact_for_hand_computed_case(tmp_path: Path):
    """Hand-worked case: 10 orders at 100 -> 8 orders at 90.

    dR = 720 - 1000 = -280
    volume = (8 - 10) * (100 + 90) / 2 = -190
    ticket  = (90 - 100) * (10 + 8) / 2 = -90
    -190 + -90 = -280
    """
    rows = [(f"o{i}", "2025-01-31 10:00:00", 100.0) for i in range(1, 6)]
    # One order on the first of the month so the dataset covers all of January.
    rows += [(f"o{i}", "2025-01-01 10:00:00", 100.0) for i in range(6, 11)]
    rows += [(f"o{i}", "2025-02-28 10:00:00", 90.0) for i in range(11, 15)]
    rows += [(f"o{i}", "2025-02-10 10:00:00", 90.0) for i in range(15, 19)]
    folder = _write_small_dataset(tmp_path / "small", rows)
    result = ingest_files(
        [
            ("olist_orders_dataset.csv", folder / "olist_orders_dataset.csv"),
            ("olist_order_items_dataset.csv", folder / "olist_order_items_dataset.csv"),
        ],
        "small",
    )
    out = analyze(result["import_id"], "2025-01", "2025-02", ["delivered"])
    comp = out["comparison"]
    assert comp is not None
    assert comp["baseline_gmv"] == 1000.0
    assert comp["current_gmv"] == 720.0
    assert comp["delta_gmv"] == -280.0
    assert comp["baseline_orders"] == 10
    assert comp["current_orders"] == 8
    assert comp["baseline_aov"] == 100.0
    assert comp["current_aov"] == 90.0
    assert comp["volume_effect"] == -190.0
    assert comp["ticket_effect"] == -90.0
    assert comp["reconciles"] is True


def test_category_and_region_contributions_sum_to_delta(tmp_path: Path):
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    comp = out["comparison"]
    assert math.isclose(sum(r["delta"] for r in comp["categories"]), comp["delta_gmv"], abs_tol=0.05)
    assert math.isclose(sum(r["delta"] for r in comp["regions"]), comp["delta_gmv"], abs_tol=0.05)
    assert math.isclose(sum(r["share_of_delta"] or 0 for r in comp["categories"]), 1.0, abs_tol=0.01)
    # Every baseline/current category value is non-negative.
    assert all(r["baseline"] >= 0 and r["current"] >= 0 for r in comp["categories"])


def test_category_and_region_endpoints(tmp_path: Path):
    result = _load(tmp_path)
    cats = category_analysis(result["import_id"], "2025-04", "2025-05", ["delivered"], "all")
    regs = region_analysis(result["import_id"], "2025-04", "2025-05", ["delivered"], "all")
    assert cats["categories"] and regs["regions"]
    assert cats["delta_gmv"] == regs["delta_gmv"]
    assert all("key" in row and "delta" in row for row in cats["categories"])


def test_filters_change_results_consistently(tmp_path: Path):
    result = _load(tmp_path)
    everything = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"], "all", "all")
    categories = everything["filter_options"]["categories"]
    assert categories
    single = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"], categories[0], "all")
    assert single["comparison"]["current_gmv"] <= everything["comparison"]["current_gmv"]
    state = everything["filter_options"]["states"][0]
    filtered = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"], "all", state)
    assert filtered["comparison"]["current_gmv"] <= everything["comparison"]["current_gmv"]


def test_cancelled_orders_are_excluded_by_default(tmp_path: Path):
    result = _load(tmp_path)
    delivered = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"], "all", "all")
    cancelled = analyze(result["import_id"], "2025-04", "2025-05", ["canceled"], "all", "all")
    assert delivered["comparison"]["baseline_gmv"] > cancelled["comparison"]["baseline_gmv"] > 0


def test_incomplete_month_is_never_compared(tmp_path: Path):
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-06", ["delivered"])
    assert "2025-06" not in out["complete_months"]
    # An explicitly requested incomplete month is rejected, never silently
    # replaced with a different month.
    assert out["comparison"] is None
    assert out["error"] and "2025-06" in out["error"] and "incomplete" in out["error"].lower()
    assert out["current_incomplete"] is True
    assert out["baseline_incomplete"] is False
    june = next(m for m in out["months"] if m["month"] == "2025-06")
    assert june["complete"] is False
    assert june["growth_pct"] is None
    # With no explicit request the default still compares the last two
    # complete months.
    auto = analyze(result["import_id"], None, None, ["delivered"])
    assert auto["comparison"]["baseline_month"] == "2025-04"
    assert auto["comparison"]["current_month"] == "2025-05"


def test_unknown_category_and_state_roll_up_without_losing_gmv(tmp_path: Path):
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"], "all", "all")
    comp = out["comparison"]
    keys = {r["key"] for r in comp["categories"]}
    assert "unassigned" in keys
    assert "UNASSIGNED" in {r["key"] for r in comp["regions"]}
    assert math.isclose(sum(r["delta"] for r in comp["categories"]), comp["delta_gmv"], abs_tol=0.05)


def test_payments_are_not_joined_into_gmv(tmp_path: Path):
    """Two payment rows per order must not inflate GMV toward the payment total."""
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    comp = out["comparison"]
    assert comp["payment_total_on_included_orders"] > comp["current_gmv"]
    # Payments cover price + freight, so they must exceed GMV by roughly shipping.
    gap = comp["payment_total_on_included_orders"] - comp["current_gmv"]
    assert gap > 0
    assert gap >= comp["current_shipping"] * 0.9


def test_single_month_has_no_comparison(tmp_path: Path):
    rows = [
        (f"o{i}", "2025-01-31 10:00:00" if i > 1 else "2025-01-01 10:00:00", 100.0)
        for i in range(1, 4)
    ]
    folder = _write_small_dataset(tmp_path / "one-month", rows)
    result = ingest_files(
        [
            ("olist_orders_dataset.csv", folder / "olist_orders_dataset.csv"),
            ("olist_order_items_dataset.csv", folder / "olist_order_items_dataset.csv"),
        ],
        "one-month",
    )
    out = analyze(result["import_id"], "2025-01", "2025-01", ["delivered"])
    assert out["comparison"] is None
    assert out["error"]
    assert out["complete_months"] == ["2025-01"]


# ---------------------------------------------------------------------------
# AI validation
# ---------------------------------------------------------------------------


def test_rule_based_does_not_invent_numbers(tmp_path: Path):
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    note = rule_based("Why did revenue drop?", out)
    assert note["mode"] == "rule-based"
    assert "RULE-BASED" in note["label"]
    assert numeric_claims_supported(note["answer"], out) == []
    assert direction_claims_supported(note["answer"], out) == []
    assert label_claims_supported(note["answer"], out) == []
    assert note["observed"] and note["possible_explanations"]


def test_validator_rejects_unknown_amounts_and_percentages(tmp_path: Path):
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    bad_amount = numeric_claims_supported("Revenue fell by $999999 which is not real.", out)
    assert bad_amount and all("999999" in claim for claim in bad_amount)
    assert numeric_claims_supported("Revenue fell by 87.4%.", out) == ["87.4%"]
    # A percentage that exists in the facts is accepted.
    real = abs(out["comparison"]["delta_pct"]) * 100
    assert numeric_claims_supported(f"Revenue changed by {real:.1f}%.", out) == []


def test_validator_rejects_wrong_direction_and_labels(tmp_path: Path):
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    assert direction_claims_supported("Revenue increased sharply.", out) == ["increased"]
    assert direction_claims_supported("Revenue decreased sharply.", out) == []
    assert label_claims_supported("The state ZZ drove the decline.", out) == ["ZZ"]
    assert validate_answer("Revenue increased in ZZ by $999999.", out)


def test_gemini_is_not_called_without_a_key(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.delenv("GEMINI_ALLOW_LIVE", raising=False)
    from backend.app import gemini_client

    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    answer = gemini_client.explain_with_optional_model("Why?", out)
    assert answer["mode"] == "rule-based"
    assert "No Gemini key" in answer["note"]


def test_gemini_live_requires_opt_in(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
    monkeypatch.delenv("GEMINI_ALLOW_LIVE", raising=False)
    from backend.app import gemini_client

    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    answer = gemini_client.explain_with_optional_model("Why?", out)
    assert answer["mode"] == "rule-based"
    assert "live calls are off" in answer["note"]


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------


def test_api_health_and_dataset():
    client = TestClient(app)
    health = client.get("/api/health").json()
    assert health["ok"] is True
    assert health["service"] == "revenue-drop-investigator"
    assert client.get("/api/dataset").status_code == 200
    assert client.get("/api/imports").status_code == 200


def test_api_flow():
    client = TestClient(app)
    loaded = client.post("/api/demo/load")
    assert loaded.status_code == 200, loaded.text
    body = loaded.json()
    assert body["label"] == "SYNTHETIC DEMO DATA"
    assert body["counts"]["orders"] > 0

    analyzed = client.post(
        "/api/analyze",
        json={"baseline_month": "2025-04", "current_month": "2025-05", "statuses": ["delivered"]},
    )
    assert analyzed.status_code == 200, analyzed.text
    analysis = analyzed.json()
    assert analysis["comparison"]["baseline_gmv"] == APRIL_GMV
    assert analysis["comparison"]["current_gmv"] == MAY_GMV
    assert analysis["synthetic"] is True
    assert analysis["comparison"]["reconciles"] is True

    categories = client.get("/api/categories", params={"baseline_month": "2025-04", "current_month": "2025-05"})
    assert categories.status_code == 200
    assert categories.json()["categories"]

    regions = client.get("/api/regions", params={"baseline_month": "2025-04", "current_month": "2025-05"})
    assert regions.status_code == 200
    assert regions.json()["regions"]

    months = client.get("/api/months")
    assert months.status_code == 200
    assert months.json()["complete_months"]

    explain = client.post(
        "/api/explain",
        json={"question": "Which product categories contributed most?", "baseline_month": "2025-04", "current_month": "2025-05"},
    )
    assert explain.status_code == 200, explain.text
    assert explain.json()["mode"] == "rule-based"

    report = client.get("/api/export/report.md")
    assert report.status_code == 200
    assert "Symmetric split" in report.text
    quality_csv = client.get("/api/export/quality")
    assert "invalid_order" in quality_csv.text
    analysis_csv = client.get("/api/export/analysis.csv")
    assert "slice,key" in analysis_csv.text
    bundle = client.get("/api/export/bundle")
    assert bundle.json()["analysis"]["comparison"]["reconciles"] is True

    imports = client.get("/api/imports").json()
    assert imports["active_import_id"]
    assert imports["imports"]


def test_api_import_rejects_non_csv():
    client = TestClient(app)
    response = client.post(
        "/api/import",
        files=[("files", ("attack.py", b"print(1)", "text/x-python"))],
    )
    assert response.status_code == 400
    assert "CSV" in response.json()["detail"]


def test_api_import_never_escapes_the_upload_directory():
    client = TestClient(app)
    header = "order_id,customer_id,order_status,order_purchase_timestamp\n"
    response = client.post(
        "/api/import",
        files=[("files", ("../../olist_orders_dataset.csv", header.encode(), "text/csv"))],
    )
    # The directory part is discarded, so the file is stored under uploads/.
    assert response.status_code == 400
    upload_root = Path(os.environ["DATA_DIR"]) / "uploads"
    assert not (Path.cwd() / "olist_orders_dataset.csv").exists()
    assert upload_root.exists()
    assert all(".." not in str(p) for p in upload_root.rglob("*"))


def test_api_upload_of_real_csvs(tmp_path: Path):
    client = TestClient(app)
    files = write_synthetic(tmp_path)
    payload = [("files", (p.name, p.read_bytes(), "text/csv")) for p in files.values()]
    response = client.post("/api/import", files=payload)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["label"] == "UPLOADED CSV"
    analyzed = client.post(
        "/api/analyze",
        json={"baseline_month": "2025-04", "current_month": "2025-05", "statuses": ["delivered"]},
    )
    assert analyzed.status_code == 200
    assert analyzed.json()["comparison"]["baseline_gmv"] == APRIL_GMV


def test_api_activate_switches_dataset(tmp_path: Path):
    client = TestClient(app)
    first = client.post("/api/demo/load").json()["import_id"]
    second = _load(tmp_path / "second", label="SECOND")["import_id"]
    assert client.post(f"/api/imports/{second}/activate").status_code == 200
    assert client.get("/api/quality").json()["import_id"] == second
    assert client.post(f"/api/imports/{first}/activate").status_code == 200
    assert client.get("/api/quality").json()["import_id"] == first


def test_api_404_without_dataset():
    client = TestClient(app)
    # A fresh empty database state is exercised in a subprocess-free way by
    # pointing at an import id that does not exist.
    response = client.get("/api/quality", params={"import_id": "does-not-exist"})
    assert response.status_code == 404


def test_gemini_answer_is_validated_against_facts(tmp_path, monkeypatch):
    """A model answer with an invented amount is rejected; a clean one is kept."""
    import google.genai as genai

    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    comp = out["comparison"]

    class FakeResponse:
        def __init__(self, text: str):
            self.text = text

    class FakeModels:
        def __init__(self, text: str):
            self.text = text

        def generate_content(self, model, contents):  # noqa: ANN001 - test double
            return FakeResponse(self.text)

    class FakeClient:
        def __init__(self, text: str, api_key=None):
            self.models = FakeModels(text)

    monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
    monkeypatch.setenv("GEMINI_ALLOW_LIVE", "1")
    from backend.app import gemini_client

    good = (
        f"GMV changed from ${comp['baseline_gmv']:,.0f} to ${comp['current_gmv']:,.0f} "
        f"({abs(comp['delta_pct']) * 100:.1f}%). The change is an accounting observation, not a cause."
    )
    monkeypatch.setattr(genai, "Client", lambda api_key: FakeClient(good))
    answer = gemini_client.explain_with_optional_model("Why?", out)
    assert answer["mode"] == "gemini"
    assert answer["answer"] == good

    bad = "Revenue increased by $999999 because customers in ZZ vanished."
    monkeypatch.setattr(genai, "Client", lambda api_key: FakeClient(bad))
    answer = gemini_client.explain_with_optional_model("Why?", out)
    assert answer["mode"] == "rule-based"
    assert answer["rejected_claims"]
    assert "not supported" in answer["note"]


def test_gemini_failure_falls_back(tmp_path, monkeypatch):
    import google.genai as genai

    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
    monkeypatch.setenv("GEMINI_ALLOW_LIVE", "1")

    def boom(api_key):
        raise RuntimeError("quota exceeded")

    monkeypatch.setattr(genai, "Client", boom)
    from backend.app import gemini_client

    answer = gemini_client.explain_with_optional_model("Why?", out)
    assert answer["mode"] == "rule-based"
    assert "failed" in answer["note"]


def test_export_endpoints_return_real_content():
    client = TestClient(app)
    assert client.post("/api/demo/load").status_code == 200
    report = client.get(
        "/api/export/report.md",
        params={"baseline_month": "2025-04", "current_month": "2025-05"},
    )
    assert report.status_code == 200
    text = report.text
    assert "Symmetric split" in text
    assert "Volume effect" in text
    assert "Metric definitions" in text
    assert "2025-04" in text
    bundle = client.get("/api/export/bundle").json()
    assert bundle["quality"]["summary"]["orders"] > 0
    assert bundle["imports"]
    analysis_csv = client.get("/api/export/analysis.csv").text
    assert analysis_csv.splitlines()[0] == "slice,key,baseline_gmv,current_gmv,delta_gmv,share_of_delta"
    assert "category,electronics" in analysis_csv
    assert "state,SP" in analysis_csv
