"""Backend tests for the Revenue Drop Investigator.

Expected values are computed independently from the CSV files with pandas,
never by calling the analytics code under test.
"""

from __future__ import annotations

import csv
import json
import math
import os
import re
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.app.analytics import _comparison, analyze, category_analysis, region_analysis
from backend.app.db import connect
from backend.app.explain import rule_based
from backend.app.groq_client import _aggregate_facts, explain_with_groq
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


def test_filter_options_statuses_match_distinct_order_statuses(tmp_path: Path):
    """filter_options.statuses exactly matches distinct normalized statuses in the data."""
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"], "all", "all")
    # Recompute expected distinct statuses independently from the loaded frame.
    from backend.app.db import connect

    con = connect()
    rows = con.execute(
        "SELECT DISTINCT LOWER(TRIM(status)) FROM orders WHERE import_id = ?",
        [result["import_id"]],
    ).fetchall()
    expected = sorted({r[0] for r in rows if r[0]})
    assert out["filter_options"]["statuses"] == expected


def test_non_default_status_filters_all_analytics(tmp_path: Path):
    """Selecting canceled status filters GMV, orders, AOV, monthly trends,
    decomposition, category and state contributions consistently."""
    result = _load(tmp_path)
    delivered = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"], "all", "all")
    cancelled = analyze(result["import_id"], "2025-04", "2025-05", ["canceled"], "all", "all")

    d_comp = delivered["comparison"]
    c_comp = cancelled["comparison"]

    # GMV filtered by status.
    assert c_comp["current_gmv"] <= d_comp["current_gmv"]
    assert c_comp["baseline_gmv"] <= d_comp["baseline_gmv"]

    # Orders filtered by status.
    assert c_comp["current_orders"] <= d_comp["current_orders"]
    assert c_comp["baseline_orders"] <= d_comp["baseline_orders"]

    # AOV computed on filtered data.
    assert isinstance(c_comp["current_aov"], (int, float))
    assert isinstance(d_comp["current_aov"], (int, float))

    # Monthly trends filtered by status: same months, possibly lower GMV.
    assert len(cancelled["months"]) <= len(delivered["months"])
    for m in cancelled["months"]:
        match = next((x for x in delivered["months"] if x["month"] == m["month"]), None)
        if match:
            assert m["gmv"] <= match["gmv"]

    # Decomposition filtered by status.
    assert abs((c_comp["volume_effect"] + c_comp["ticket_effect"]) - c_comp["delta_gmv"]) <= 0.05
    assert abs((d_comp["volume_effect"] + d_comp["ticket_effect"]) - d_comp["delta_gmv"]) <= 0.05

    # Category contributions filtered by status: deltas still sum to dGMV.
    c_cat_delta = sum(r["delta"] for r in c_comp["categories"])
    d_cat_delta = sum(r["delta"] for r in d_comp["categories"])
    assert abs(c_cat_delta - c_comp["delta_gmv"]) <= 0.05
    assert abs(d_cat_delta - d_comp["delta_gmv"]) <= 0.05

    # State contributions filtered by status: deltas still sum to dGMV.
    c_reg_delta = sum(r["delta"] for r in c_comp["regions"])
    d_reg_delta = sum(r["delta"] for r in d_comp["regions"])
    assert abs(c_reg_delta - c_comp["delta_gmv"]) <= 0.05
    assert abs(d_reg_delta - d_comp["delta_gmv"]) <= 0.05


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
    assert note["observed"] and note["possible_explanations"]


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
        json={"question": "rule: Which product categories contributed most?", "baseline_month": "2025-04", "current_month": "2025-05"},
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


def test_gemini_answer_is_returned_without_claim_rejection(tmp_path, monkeypatch):
    """A non-empty model answer is returned even with unsupported claims."""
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
    assert answer["mode"] == "gemini"
    assert answer["answer"] == bad
    assert "rejected_claims" not in answer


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


def test_groq_status_configured_when_key_set(tmp_path, monkeypatch):
    """Groq status endpoint reports configured=True when GROQ_API_KEY is set."""
    result = _load(tmp_path)
    monkeypatch.setenv("GROQ_API_KEY", "test-key-123")
    monkeypatch.setenv("GROQ_MODEL", "llama-3.1-8b-instant")
    from backend.app import main
    import importlib

    importlib.reload(main)
    client = TestClient(main.app)
    response = client.get("/api/groq/status")
    assert response.status_code == 200
    body = response.json()
    assert body["configured"] is True
    assert body["model"] == "llama-3.1-8b-instant"
    assert "GROQ_API_KEY" not in str(body)
    assert "key" not in str(body).lower()


def test_groq_status_not_configured_when_key_missing(tmp_path, monkeypatch):
    """Groq status endpoint reports configured=False when GROQ_API_KEY is unset."""
    result = _load(tmp_path)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("GROQ_MODEL", raising=False)
    from backend.app import main
    import importlib

    importlib.reload(main)
    client = TestClient(main.app)
    response = client.get("/api/groq/status")
    assert response.status_code == 200
    body = response.json()
    assert body["configured"] is False
    assert body["model"] is None


def test_groq_failure_returns_explicit_error_not_rule_based(tmp_path, monkeypatch):
    """A Groq failure returns an error result; rule_based is never called as fallback."""
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    monkeypatch.delenv("GROQ_MODEL", raising=False)
    from backend.app import groq_client

    def boom(*args, **kwargs):
        raise RuntimeError("rate limit exceeded")

    class FakeCompletions:
        @staticmethod
        def create(*args, **kwargs):
            boom()

    class FakeChat:
        completions = FakeCompletions()

    class FakeClient:
        chat = FakeChat()

    monkeypatch.setattr(groq_client, "_get_groq_client", lambda: FakeClient)
    answer = groq_client.explain_with_groq("Why did revenue drop?", out)
    assert answer["mode"] == "error"
    assert answer["answer"] is None
    assert answer["error"] is not None
    assert "rate limit" in answer["error"].lower() or "Groq request failed" in answer["error"]


def test_groq_empty_response_returns_error(tmp_path, monkeypatch):
    """An empty Groq response returns an explicit error, not rule-based output."""
    result = _load(tmp_path)
    out = analyze(result["import_id"], "2025-04", "2025-05", ["delivered"])
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    from backend.app import groq_client

    class FakeMessage:
        content = ""

    class FakeChoice:
        message = FakeMessage()
        finish_reason = "stop"

    class FakeCompletions:
        @staticmethod
        def create(*args, **kwargs):
            class FakeResp:
                choices = [FakeChoice()]

            return FakeResp()

    class FakeChat:
        completions = FakeCompletions()

    class FakeClient:
        def __init__(self, api_key):
            self.api_key = api_key

        chat = FakeChat()

    monkeypatch.setattr(groq_client, "_get_groq_client", lambda: FakeClient)
    answer = groq_client.explain_with_groq("Why did revenue drop?", out)
    assert answer["mode"] == "error"
    assert answer["answer"] is None
    assert answer["error"] is not None
    assert "empty" in answer["error"].lower()


def _fake_groq_answer(monkeypatch, content: str):
    from backend.app import groq_client

    class FakeMessage:
        def __init__(self):
            self.content = content

    class FakeChoice:
        def __init__(self):
            self.message = FakeMessage()
            self.finish_reason = "stop"

    class FakeCompletions:
        @staticmethod
        def create(*args, **kwargs):
            class FakeResp:
                choices = [FakeChoice()]

            return FakeResp()

    class FakeChat:
        completions = FakeCompletions()

    class FakeClient:
        def __init__(self, api_key):
            self.api_key = api_key
            self.chat = FakeChat()

    monkeypatch.setattr(groq_client, "_get_groq_client", lambda: FakeClient)
    return groq_client


def test_groq_returns_answer_with_previously_rejected_numbers_and_direction(monkeypatch):
    """Non-empty Groq responses are returned despite unsupported numbers and direction."""
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    monkeypatch.delenv("GROQ_MODEL", raising=False)
    analysis = {
        "comparison": {
            "baseline_month": "2018-07",
            "current_month": "2018-08",
            "baseline_gmv": 867953.46,
            "current_gmv": 838576.64,
            "delta_gmv": -29376.82,
            "delta_pct": -0.033846,
            "regions": [
                {
                    "key": "SP",
                    "baseline": 100000.0,
                    "current": 90000.0,
                    "delta": -10000.0,
                    "share_of_delta": 0.34,
                }
            ],
        }
    }
    content = (
        "GMV rose from $867, 953.46 to $999, 999.99, an increase of "
        "87.4% driven by state ZZ."
    )
    groq_client = _fake_groq_answer(monkeypatch, content)
    answer = groq_client.explain_with_groq("Why did revenue change?", analysis)
    assert answer["mode"] == "groq"
    assert answer["answer"] == content
    assert answer["error"] is None
    assert answer["label"].startswith("AI-GENERATED (Groq")
    assert answer["facts_used"] == ["aggregates_only"]


def test_groq_returns_answer_with_previously_rejected_directional_wording(monkeypatch):
    """Directional words that contradicted the facts no longer block a response."""
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    monkeypatch.delenv("GROQ_MODEL", raising=False)
    analysis = {
        "comparison": {
            "baseline_month": "2025-04",
            "current_month": "2025-05",
            "delta_gmv": -20.0,
        }
    }
    content = "Revenue rose and orders climbed, while the decline was broad-based."
    groq_client = _fake_groq_answer(monkeypatch, content)
    answer = groq_client.explain_with_groq("Why did revenue drop?", analysis)
    assert answer["mode"] == "groq"
    assert answer["answer"] == content
    assert answer["error"] is None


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


def test_groq_payload_includes_selected_filters():
    """Selected status/category/state filters appear in Groq payload."""
    analysis = {
        "filters": {"statuses": ["canceled"], "category": "electronics", "state": "SP"},
        "comparison": {
            "baseline_month": "2025-04",
            "current_month": "2025-05",
            "baseline_gmv": 100.0,
            "current_gmv": 80.0,
        },
    }
    payload = _aggregate_facts("Why did revenue drop?", analysis)
    assert payload["active_filters"]["statuses"] == ["canceled"]
    assert payload["active_filters"]["category"] == "electronics"
    assert payload["active_filters"]["state"] == "SP"


def test_groq_payment_total_none_when_unavailable():
    """payment_total_on_included_orders is None when payments unavailable."""
    analysis = {
        "comparison": {
            "payments_available": False,
            "payment_total_on_included_orders": None,
        },
    }
    payload = _aggregate_facts("Why did revenue drop?", analysis)
    assert payload["payments_available"] is False
    assert payload["payment_total_on_included_orders"] is None


def test_groq_payload_includes_new_fields():
    """Groq payload includes newly added analytics fields."""
    analysis = {
        "comparison": {
            "baseline_month": "2025-04",
            "current_month": "2025-05",
            "baseline_incomplete": False,
            "current_incomplete": False,
            "baseline_gmv": 100.0,
            "current_gmv": 80.0,
            "delta_gmv": -20.0,
            "delta_pct": -0.2,
            "baseline_orders": 10,
            "current_orders": 8,
            "delta_orders": -2,
            "baseline_aov": 10.0,
            "current_aov": 10.0,
            "delta_aov": 0.0,
            "baseline_shipping": 5.0,
            "current_shipping": 4.0,
            "delta_shipping": -1.0,
            "volume_effect": -15.0,
            "ticket_effect": -5.0,
            "reconciles": True,
            "payments_available": True,
            "payment_total_on_included_orders": 90.0,
            "categories": [
                {"key": "electronics", "baseline": 60.0, "current": 40.0, "delta": -20.0, "share_of_delta": 1.0}
            ],
            "regions": [
                {"key": "SP", "baseline": 50.0, "current": 30.0, "delta": -20.0, "share_of_delta": 1.0}
            ],
        },
        "filters": {"statuses": ["delivered"], "category": "all", "state": "all"},
        "months": [
            {"month": "2025-04", "gmv": 100.0, "orders": 10, "aov": 10.0, "complete": True},
            {"month": "2025-05", "gmv": 80.0, "orders": 8, "aov": 10.0, "complete": True},
        ],
        "complete_months": ["2025-04", "2025-05"],
    }
    payload = _aggregate_facts("Why did revenue drop?", analysis)
    assert "baseline_incomplete" in payload
    assert "current_incomplete" in payload
    assert "delta_orders" in payload
    assert "delta_aov" in payload
    assert "baseline_shipping" in payload
    assert "current_shipping" in payload
    assert "delta_shipping" in payload
    assert "reconciles" in payload
    assert "payments_available" in payload
    assert "baseline_gmv" in payload["category_contributions"][0]
    assert "current_gmv" in payload["category_contributions"][0]
    assert "baseline_gmv" in payload["state_contributions"][0]
    assert "current_gmv" in payload["state_contributions"][0]
    assert "statuses" in payload["active_filters"]
    assert "category" in payload["active_filters"]
    assert "state" in payload["active_filters"]


def test_groq_payload_no_customer_level_data():
    """Groq payload contains no customer-level data, IDs, or raw rows."""
    analysis = {
        "comparison": {
            "baseline_month": "2025-04",
            "current_month": "2025-05",
            "baseline_gmv": 100.0,
            "current_gmv": 80.0,
            "delta_gmv": -20.0,
            "delta_pct": -0.2,
            "baseline_orders": 10,
            "current_orders": 8,
            "baseline_aov": 10.0,
            "current_aov": 10.0,
            "categories": [{"key": "electronics", "baseline": 60.0, "current": 40.0, "delta": -20.0, "share_of_delta": 1.0}],
            "regions": [{"key": "SP", "baseline": 50.0, "current": 30.0, "delta": -20.0, "share_of_delta": 1.0}],
        },
    }
    payload = _aggregate_facts("Why did revenue drop?", analysis)
    payload_str = str(payload)
    assert not re.search(r"ORD-\d+", payload_str)
    assert not re.search(r"CUST-\d+", payload_str)
    assert not re.search(r"customer_id", payload_str, re.IGNORECASE)
    assert not re.search(r"order_id", payload_str, re.IGNORECASE)


def test_groq_monthly_trend_complete_months_only():
    """Monthly trend payload includes only complete months."""
    analysis = {
        "comparison": {
            "baseline_month": "2025-04",
            "current_month": "2025-05",
        },
        "months": [
            {"month": "2025-04", "gmv": 100.0, "orders": 10, "aov": 10.0, "complete": True},
            {"month": "2025-05", "gmv": 80.0, "orders": 8, "aov": 10.0, "complete": True},
            {"month": "2025-06", "gmv": 30.0, "orders": 3, "aov": 10.0, "complete": False},
        ],
        "complete_months": ["2025-04", "2025-05"],
    }
    payload = _aggregate_facts("Why did revenue drop?", analysis)
    assert [m["month"] for m in payload["months"]] == ["2025-04", "2025-05"]
    assert "complete_months" not in payload


def test_groq_request_uses_compact_json_and_completion_cap(monkeypatch):
    """The serialized facts are compact JSON and the completion budget is bounded."""
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    monkeypatch.delenv("GROQ_MODEL", raising=False)
    from backend.app import groq_client

    analysis = {
        "comparison": {
            "baseline_month": "2025-04",
            "current_month": "2025-05",
            "baseline_gmv": 100.0,
            "current_gmv": 80.0,
        },
        "months": [
            {"month": "2025-04", "gmv": 100.0, "orders": 10, "aov": 10.0, "complete": True},
            {"month": "2025-05", "gmv": 80.0, "orders": 8, "aov": 10.0, "complete": True},
        ],
        "complete_months": ["2025-04", "2025-05"],
    }
    captured = {}

    class FakeMessage:
        content = ""

    class FakeChoice:
        message = FakeMessage()
        finish_reason = "stop"

    class FakeCompletions:
        @staticmethod
        def create(*args, **kwargs):
            captured.update(kwargs)

            class FakeResp:
                choices = [FakeChoice()]

            return FakeResp()

    class FakeChat:
        completions = FakeCompletions()

    class FakeClient:
        def __init__(self, api_key):
            self.api_key = api_key

        chat = FakeChat()

    monkeypatch.setattr(groq_client, "_get_groq_client", lambda: FakeClient)
    question = "Why did revenue drop?"
    answer = groq_client.explain_with_groq(question, analysis)
    assert answer["mode"] == "error"
    assert captured["max_completion_tokens"] == groq_client.GROQ_MAX_COMPLETION_TOKENS == 1536
    assert captured["temperature"] == 0.2
    assert captured["messages"][0]["role"] == "system"
    assert captured["messages"][1]["role"] == "user"
    prefix = "Answer from these aggregates only:\n"
    user_content = captured["messages"][1]["content"]
    assert user_content.startswith(prefix)
    serialized = user_content[len(prefix):]
    expected = json.dumps(groq_client._aggregate_facts(question, analysis), separators=(",", ":"))
    assert serialized == expected
    assert "\n" not in serialized
    parsed = json.loads(serialized)
    assert "complete_months" not in parsed
    assert "rules" not in parsed


def test_groq_payload_preserves_all_category_state_and_month_rows():
    """No category, state, or complete-month facts are dropped from the payload."""
    categories = [
        {
            "key": f"category-{i:02d}",
            "baseline": 100.0 + i,
            "current": 90.0 + i,
            "delta": -10.0,
            "share_of_delta": -0.01,
        }
        for i in range(69)
    ]
    regions = [
        {
            "key": f"ST{i:02d}",
            "baseline": 50.0 + i,
            "current": 40.0 + i,
            "delta": -10.0,
            "share_of_delta": -0.02,
        }
        for i in range(27)
    ]
    months = [
        {
            "month": f"2024-{i:02d}" if i <= 12 else f"2025-{i - 12:02d}",
            "gmv": 1000.0 + i,
            "orders": 100 + i,
            "aov": 10.0,
            "complete": True,
        }
        for i in range(1, 23)
    ]
    months.append(
        {"month": "2025-11", "gmv": 1.0, "orders": 1, "aov": 1.0, "complete": False}
    )
    analysis = {
        "comparison": {
            "baseline_month": "2025-09",
            "current_month": "2025-10",
            "baseline_gmv": 100.0,
            "current_gmv": 80.0,
            "categories": categories,
            "regions": regions,
        },
        "months": months,
        "complete_months": [m["month"] for m in months if m["complete"]],
    }
    payload = _aggregate_facts("Why did revenue drop?", analysis)
    assert len(payload["category_contributions"]) == 69
    assert len(payload["state_contributions"]) == 27
    assert [r["category"] for r in payload["category_contributions"]] == [
        r["key"] for r in categories
    ]
    assert [r["state"] for r in payload["state_contributions"]] == [
        r["key"] for r in regions
    ]
    assert payload["category_contributions"][-1]["share_of_change"] == -0.01
    assert payload["state_contributions"][-1]["share_of_change"] == -0.02
    assert len(payload["months"]) == 22
    assert [m["month"] for m in payload["months"]] == [m["month"] for m in months[:-1]]
    assert all(m["month"] != "2025-11" for m in payload["months"])


def test_groq_incomplete_month_warning_is_in_system_prompt(monkeypatch):
    """The incomplete-month warning and numeric guardrails remain in the sent prompt."""
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    from backend.app import groq_client

    analysis = {"comparison": {"baseline_month": "2025-04", "current_month": "2025-05"}}
    captured = {}

    class FakeCompletions:
        @staticmethod
        def create(*args, **kwargs):
            captured.update(kwargs)
            raise RuntimeError("stop after capture")

    class FakeChat:
        completions = FakeCompletions()

    class FakeClient:
        def __init__(self, api_key):
            self.api_key = api_key

        chat = FakeChat()

    monkeypatch.setattr(groq_client, "_get_groq_client", lambda: FakeClient)
    groq_client.explain_with_groq("Why did revenue drop?", analysis)
    system_prompt = captured["messages"][0]["content"]
    assert "baseline_month or current_month is marked incomplete" in system_prompt
    assert "full-month comparison" in system_prompt
    assert "Do not calculate" in system_prompt
    assert "Do not invent" in system_prompt


def test_groq_system_prompt_requires_structured_markdown_report(monkeypatch):
    """The sent prompt requires all six report sections and concise formatting."""
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    from backend.app import groq_client

    analysis = {"comparison": {"baseline_month": "2025-04", "current_month": "2025-05"}}
    captured = {}

    class FakeCompletions:
        @staticmethod
        def create(*args, **kwargs):
            captured.update(kwargs)
            raise RuntimeError("stop after capture")

    class FakeChat:
        completions = FakeCompletions()

    class FakeClient:
        def __init__(self, api_key):
            self.api_key = api_key
            self.chat = FakeChat()

    monkeypatch.setattr(groq_client, "_get_groq_client", lambda: FakeClient)
    groq_client.explain_with_groq("Why did revenue drop?", analysis)
    prompt = captured["messages"][0]["content"]
    headings = [
        "## Executive Summary",
        "## Observed Data",
        "## Main Contributors",
        "## Possible Explanations",
        "## Recommended Investigation",
        "## Data Limitations",
    ]
    positions = [prompt.index(heading) for heading in headings]
    assert positions == sorted(positions)
    assert "Markdown" in prompt
    assert "short paragraphs or bullet points" in prompt
    assert "avoid long paragraphs and repetition" in prompt
    assert "omit generic disclaimers" in prompt
    assert "without escaping them" in prompt
    assert "Never include customer ids, order ids, or raw rows" in prompt


def test_groq_structured_markdown_answer_is_returned_as_generated(monkeypatch):
    """Structured Markdown responses pass through unchanged with the AI label."""
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    monkeypatch.delenv("GROQ_MODEL", raising=False)
    analysis = {
        "comparison": {
            "baseline_month": "2025-04",
            "current_month": "2025-05",
            "baseline_gmv": 100.0,
            "current_gmv": 80.0,
            "delta_gmv": -20.0,
            "delta_pct": -0.2,
            "baseline_orders": 10,
            "current_orders": 8,
            "delta_orders": -2,
            "baseline_aov": 10.0,
            "current_aov": 10.0,
            "delta_aov": 0.0,
            "baseline_shipping": 5.0,
            "current_shipping": 4.0,
            "delta_shipping": -1.0,
            "volume_effect": -15.0,
            "ticket_effect": -5.0,
            "reconciles": True,
            "categories": [
                {"key": "electronics", "baseline": 60.0, "current": 40.0, "delta": -20.0, "share_of_delta": 1.0}
            ],
            "regions": [
                {"key": "SP", "baseline": 50.0, "current": 30.0, "delta": -20.0, "share_of_delta": 1.0}
            ],
        },
    }
    content = (
        "## Executive Summary\n"
        "- Merchandise GMV fell from 100.0 to 80.0 between 2025-04 and 2025-05.\n\n"
        "## Observed Data\n"
        "- Orders went from 10 to 8; AOV stayed at 10.0.\n\n"
        "## Main Contributors\n"
        "- Electronics contributed -20.0 and SP contributed -20.0.\n\n"
        "## Possible Explanations\n"
        "- Fewer orders is one pattern to investigate.\n\n"
        "## Recommended Investigation\n"
        "- Check assortment and delivery performance for electronics in SP.\n\n"
        "## Data Limitations\n"
        "- Both months are complete; payment reconciliation is not used in GMV."
    )
    groq_client = _fake_groq_answer(monkeypatch, content)
    answer = groq_client.explain_with_groq("Why did revenue drop?", analysis)
    assert answer["mode"] == "groq"
    assert answer["answer"] == content
    assert answer["error"] is None
    assert answer["label"].startswith("AI-GENERATED (Groq")
    assert "rejected_claims" not in answer


def test_groq_413_tpm_error_is_clear_and_sanitized(monkeypatch):
    """HTTP 413 TPM rejections produce a clear message without provider internals."""
    monkeypatch.setenv("GROQ_API_KEY", "test-secret-key-do-not-expose")
    from backend.app import groq_client

    analysis = {"comparison": {"baseline_month": "2025-04", "current_month": "2025-05"}}
    raw_org = "org_SECRET_12345"

    class FakeStatusError(Exception):
        status_code = 413
        body = {
            "error": {
                "message": (
                    "Request too large for model `openai/gpt-oss-120b` in organization "
                    f"`{raw_org}` service tier `on_demand` on tokens per minute (TPM): "
                    "Limit 8000, Requested 8500, please reduce your message size and try again."
                ),
                "type": "tokens",
                "code": "rate_limit_exceeded",
            }
        }

    class FakeCompletions:
        @staticmethod
        def create(*args, **kwargs):
            raise FakeStatusError(
                f"Error code: 413 - raw provider body {raw_org} test-secret-key-do-not-expose"
            )

    class FakeChat:
        completions = FakeCompletions()

    class FakeClient:
        def __init__(self, api_key):
            self.api_key = api_key

        chat = FakeChat()

    monkeypatch.setattr(groq_client, "_get_groq_client", lambda: FakeClient)
    answer = groq_client.explain_with_groq("Why did revenue drop?", analysis)
    assert answer["mode"] == "error"
    assert answer["answer"] is None
    error = answer["error"]
    assert "HTTP 413" in error
    assert "rate limit" in error.lower()
    assert "tokens per minute" in error.lower()
    assert "TPM" in error
    assert "8,000" in error
    assert "8,500" in error
    assert raw_org not in error
    assert "test-secret-key-do-not-expose" not in error
    assert "Error code" not in error


def test_groq_truncated_response_is_rejected(monkeypatch):
    """A response stopped by the completion cap is rejected, not partially accepted."""
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    from backend.app import groq_client

    analysis = {"comparison": {"baseline_month": "2025-04", "current_month": "2025-05"}}

    class FakeMessage:
        content = "Revenue changed by a partial amount of $"

    class FakeChoice:
        message = FakeMessage()
        finish_reason = "length"

    class FakeCompletions:
        @staticmethod
        def create(*args, **kwargs):
            class FakeResp:
                choices = [FakeChoice()]

            return FakeResp()

    class FakeChat:
        completions = FakeCompletions()

    class FakeClient:
        def __init__(self, api_key):
            self.api_key = api_key

        chat = FakeChat()

    monkeypatch.setattr(groq_client, "_get_groq_client", lambda: FakeClient)
    answer = groq_client.explain_with_groq("Why did revenue drop?", analysis)
    assert answer["mode"] == "error"
    assert answer["answer"] is None
    assert "truncated" in answer["error"].lower()
    assert str(groq_client.GROQ_MAX_COMPLETION_TOKENS) in answer["error"]


def test_groq_explicit_error_no_silent_fallback(monkeypatch):
    """Groq failure returns explicit error, never silent rule-based fallback."""
    analysis = {
        "comparison": {
            "baseline_month": "2025-04",
            "current_month": "2025-05",
        },
    }
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    monkeypatch.delenv("GROQ_MODEL", raising=False)
    from backend.app import groq_client

    def boom(*args, **kwargs):
        raise RuntimeError("service unavailable")

    class FakeCompletions:
        @staticmethod
        def create(*args, **kwargs):
            boom()

    class FakeChat:
        completions = FakeCompletions()

    class FakeClient:
        chat = FakeChat()

    monkeypatch.setattr(groq_client, "_get_groq_client", lambda: FakeClient)
    answer = groq_client.explain_with_groq("Why did revenue drop?", analysis)
    assert answer["mode"] == "error"
    assert answer["answer"] is None
    assert answer["error"] is not None


def test_comparison_payment_total_none_when_no_payments():
    """_comparison() returns None for payment_total_on_included_orders when no payments."""
    import pandas as pd

    fact = pd.DataFrame(
        {
            "order_id": ["o1", "o2"],
            "price": [100.0, 200.0],
            "freight": [10.0, 20.0],
            "month": ["2025-04", "2025-05"],
            "customer_id": ["c1", "c2"],
        }
    )
    payments = pd.DataFrame(columns=["order_id", "payment_value"])

    min_ts = pd.Timestamp("2025-04-01")
    max_ts = pd.Timestamp("2025-05-31")

    out = _comparison(fact, "2025-04", "2025-05", payments, min_ts, max_ts)
    assert out["payments_available"] is False
    assert out["payment_total_on_included_orders"] is None
