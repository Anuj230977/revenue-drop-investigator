"""Regression tests for the review fixes: months, dedupe, uploads, AI responses."""

from __future__ import annotations

import csv
import io
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app import uploads as upload_mod
from backend.app.analytics import analyze
from backend.app.db import connect
from backend.app.explain import rule_based
from backend.app.importer import (
    ImportValidationError,
    activate_import,
    classify,
    ingest_files,
    list_imports,
    quality,
    remove_import_uploads,
    save_upload_streams,
)
from backend.app.main import app, build_markdown_report, _neutralize_csv_formula

ORDERS_HEADER = ["order_id", "customer_id", "order_status", "order_purchase_timestamp"]
ITEMS_HEADER = ["order_id", "order_item_id", "product_id", "price", "freight_value"]
PAY_HEADER = ["order_id", "payment_sequential", "payment_type", "payment_value"]
CUST_HEADER = ["customer_id", "customer_state"]
PROD_HEADER = ["product_id", "product_category_name"]
TRANS_HEADER = ["product_category_name", "product_category_name_english"]


def _csv(path: Path, header: list[str], rows: list[tuple] | list[list]) -> Path:
    with path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(header)
        writer.writerows(rows)
    return path


def _dataset(
    folder: Path,
    orders: list[tuple],
    items: list[tuple],
    *,
    customers: list[tuple] | None = None,
    products: list[tuple] | None = None,
    translation: list[tuple] | None = None,
    payments: list[tuple] | None = None,
) -> list[tuple[str, Path]]:
    folder.mkdir(parents=True, exist_ok=True)
    files: list[tuple[str, Path]] = [
        ("olist_orders_dataset.csv", _csv(folder / "olist_orders_dataset.csv", ORDERS_HEADER, orders)),
        ("olist_order_items_dataset.csv", _csv(folder / "olist_order_items_dataset.csv", ITEMS_HEADER, items)),
    ]
    if customers is not None:
        files.append(("olist_customers_dataset.csv", _csv(folder / "olist_customers_dataset.csv", CUST_HEADER, customers)))
    if products is not None:
        files.append(("olist_products_dataset.csv", _csv(folder / "olist_products_dataset.csv", PROD_HEADER, products)))
    if translation is not None:
        files.append((
            "product_category_name_translation.csv",
            _csv(folder / "product_category_name_translation.csv", TRANS_HEADER, translation),
        ))
    if payments is not None:
        files.append((
            "olist_order_payments_dataset.csv",
            _csv(folder / "olist_order_payments_dataset.csv", PAY_HEADER, payments),
        ))
    return files


def _ingest(folder: Path, label: str = "hardening", **kwargs) -> dict:
    orders = kwargs.pop("orders")
    items = kwargs.pop("items")
    files = _dataset(folder, orders, items, **kwargs)
    return ingest_files(files, label)


# ---------------------------------------------------------------------------
# Month completeness and comparisons
# ---------------------------------------------------------------------------


def test_completeness_uses_global_dataset_not_filtered_rows(tmp_path: Path):
    orders = [
        ("o1", "c1", "delivered", "2025-01-01 10:00:00"),
        ("o2", "c2", "delivered", "2025-01-31 10:00:00"),
        ("o3", "c1", "delivered", "2025-02-28 10:00:00"),
        ("o4", "c2", "delivered", "2025-02-28 11:00:00"),
    ]
    items = [
        ("o1", "1", "p1", "100.0", "0"),
        ("o2", "1", "p1", "100.0", "0"),
        ("o3", "1", "p1", "90.0", "0"),
        ("o4", "1", "p1", "90.0", "0"),
    ]
    result = _ingest(
        tmp_path / "global",
        orders=orders,
        items=items,
        customers=[("c1", "SP"), ("c2", "RJ")],
    )
    # Filtering to SP leaves only Jan 1 in January. The dataset as a whole
    # spans Jan 1 to Jan 31, so January is still a complete month.
    out = analyze(result["import_id"], "2025-01", "2025-02", ["delivered"], "all", "SP")
    jan = next(m for m in out["months"] if m["month"] == "2025-01")
    assert jan["complete"] is True
    assert out["complete_months"] == ["2025-01", "2025-02"]
    comp = out["comparison"]
    assert comp is not None
    assert comp["baseline_gmv"] == 100.0
    assert comp["current_gmv"] == 90.0


def test_latest_partial_month_is_incomplete_even_for_earlier_filters(tmp_path: Path):
    orders = [
        ("o1", "c1", "delivered", "2025-01-01 10:00:00"),
        ("o2", "c1", "delivered", "2025-02-10 10:00:00"),
    ]
    items = [("o1", "1", "p1", "100.0", "0"), ("o2", "1", "p1", "50.0", "0")]
    result = _ingest(tmp_path / "partial", orders=orders, items=items)
    out = analyze(result["import_id"], None, None, ["delivered"])
    feb = next(m for m in out["months"] if m["month"] == "2025-02")
    assert feb["complete"] is False
    assert feb["growth_pct"] is None
    assert out["complete_months"] == ["2025-01"]
    assert out["comparison"] is None
    out_feb = analyze(result["import_id"], "2025-01", "2025-02", ["delivered"])
    assert out_feb["comparison"] is None
    assert "2025-02" in out_feb["error"]


def test_growth_is_only_for_consecutive_complete_months(tmp_path: Path):
    orders = [
        ("o1", "c1", "delivered", "2025-01-01 10:00:00"),
        ("o3", "c1", "delivered", "2025-03-31 10:00:00"),
        ("o4", "c1", "delivered", "2025-04-30 10:00:00"),
    ]
    items = [
        ("o1", "1", "p1", "100.0", "0"),
        ("o3", "1", "p1", "120.0", "0"),
        ("o4", "1", "p1", "150.0", "0"),
    ]
    result = _ingest(tmp_path / "gap", orders=orders, items=items)
    out = analyze(result["import_id"], None, None, ["delivered"])
    growth = {m["month"]: m["growth_pct"] for m in out["months"]}
    assert growth["2025-01"] is None
    assert growth["2025-03"] is None  # February is missing: not consecutive
    assert growth["2025-04"] == pytest.approx(0.25)
    assert out["complete_months"] == ["2025-01", "2025-03", "2025-04"]
    assert out["comparison"]["baseline_month"] == "2025-03"
    assert out["comparison"]["current_month"] == "2025-04"


def test_explicit_invalid_months_are_rejected_without_substitution(tmp_path: Path):
    orders = [
        ("o1", "c1", "delivered", "2025-01-01 10:00:00"),
        ("o2", "c1", "delivered", "2025-02-28 10:00:00"),
    ]
    items = [("o1", "1", "p1", "100.0", "0"), ("o2", "1", "p1", "110.0", "0")]
    result = _ingest(tmp_path / "invalid-months", orders=orders, items=items)
    unknown = analyze(result["import_id"], "2025-01", "2025-09", ["delivered"])
    assert unknown["comparison"] is None
    assert "2025-09" in unknown["error"] and "not present" in unknown["error"]

    same = analyze(result["import_id"], "2025-01", "2025-01", ["delivered"])
    assert same["comparison"] is None
    assert "different" in same["error"]

    # One explicit month is combined with an automatic distinct partner.
    one = analyze(result["import_id"], "2025-01", None, ["delivered"])
    assert one["comparison"]["baseline_month"] == "2025-01"
    assert one["comparison"]["current_month"] == "2025-02"
    other = analyze(result["import_id"], None, "2025-01", ["delivered"])
    assert other["comparison"]["baseline_month"] == "2025-02"
    assert other["comparison"]["current_month"] == "2025-01"


def test_explicit_month_without_filter_rows_is_reported(tmp_path: Path):
    orders = [
        ("o1", "c1", "delivered", "2025-01-01 10:00:00"),
        ("o2", "c2", "delivered", "2025-02-28 10:00:00"),
    ]
    items = [("o1", "1", "p1", "100.0", "0"), ("o2", "1", "p1", "110.0", "0")]
    result = _ingest(
        tmp_path / "filter-month",
        orders=orders,
        items=items,
        customers=[("c1", "SP"), ("c2", "RJ")],
    )
    out = analyze(result["import_id"], "2025-01", "2025-02", ["delivered"], "all", "SP")
    assert out["comparison"] is None
    assert "no data for the current filters" in out["error"]


# ---------------------------------------------------------------------------
# Duplicate handling and relationships
# ---------------------------------------------------------------------------


def test_conflicting_duplicate_orders_keep_one_coherent_row(tmp_path: Path):
    orders = [
        ("o1", "c-old", "canceled", "2025-01-20 10:00:00"),
        ("o1", "c-new", "delivered", "2025-01-10 10:00:00"),
        ("o1", "c-third", "delivered", "2025-01-15 10:00:00"),
    ]
    items = [("o1", "1", "p1", "100.0", "10.0")]
    customers = [("c-old", "SP"), ("c-new", "RJ"), ("c-third", "SP"), ("c-new", "SP")]
    result = _ingest(tmp_path / "dup-orders", orders=orders, items=items, customers=customers)
    codes = {i["code"]: i["count"] for i in result["issues"]}
    assert codes["duplicate_order"] >= 1
    assert codes["conflicting_order"] == 1
    assert codes["duplicate_customer"] == 1
    assert codes["conflicting_customer"] == 1
    row = connect().execute(
        "SELECT customer_id, status FROM orders WHERE import_id = ?", [result["import_id"]]
    ).fetchall()
    assert row == [("c-new", "delivered")]
    # The kept row's own customer (RJ, the first customer row) is used.
    rj = analyze(result["import_id"], None, None, ["delivered"], "all", "RJ")
    assert rj["months"][0]["gmv"] == 100.0
    sp = analyze(result["import_id"], None, None, ["delivered"], "all", "SP")
    assert sp["months"] == []
    canceled = analyze(result["import_id"], None, None, ["canceled"])
    assert canceled["months"] == []


def test_invalid_item_cannot_shadow_a_valid_duplicate(tmp_path: Path):
    orders = [("o1", "c1", "delivered", "2025-01-15 10:00:00")]
    items = [
        ("o1", "1", "p1", "-5", "0"),      # invalid first row for key (o1, 1)
        ("o1", "1", "p1", "100.0", "10.0"),  # valid row must be kept
        ("o1", "1", "p1", "999.0", "10.0"),  # valid duplicate must be dropped
        ("o1", "", "p1", "20.0", "0"),      # blank item id, kept once
        ("o1", "", "p1", "20.0", "0"),      # duplicate blank id
        ("o1", "", "p2", "30.0", "0"),      # different product, kept
    ]
    result = _ingest(tmp_path / "items", orders=orders, items=items)
    codes = {i["code"]: i["count"] for i in result["issues"]}
    assert codes["invalid_item"] == 1
    assert codes["duplicate_item"] == 2
    assert codes["conflicting_item"] == 1
    assert result["counts"]["items"] == 3
    out = analyze(result["import_id"], None, None, ["delivered"])
    assert out["months"][0]["gmv"] == 150.0
    assert out["months"][0]["shipping"] == 10.0


def test_duplicate_translation_and_products_do_not_multiply_gmv(tmp_path: Path):
    orders = [("o1", "c1", "delivered", "2025-01-15 10:00:00")]
    items = [
        ("o1", "1", "p1", "100.0", "5.0"),
        ("o1", "2", "p2", "50.0", "5.0"),
    ]
    translation = [
        ("bed_bath_table", "bed_bath_table_en"),
        ("bed_bath_table", "conflicting_english_name"),
    ]
    products = [
        ("p1", "bed_bath_table"),
        ("p1", "bed_bath_table"),
        ("p2", "unknown_category"),
    ]
    result = _ingest(
        tmp_path / "translation",
        orders=orders,
        items=items,
        translation=translation,
        products=products,
    )
    codes = {i["code"]: i["count"] for i in result["issues"]}
    assert codes["duplicate_translation"] == 1
    assert codes["conflicting_translation"] == 1
    assert codes["duplicate_product"] == 1
    assert codes["missing_translation"] == 1
    assert result["counts"]["products"] == 2
    out = analyze(result["import_id"], None, None, ["delivered"])
    assert out["months"][0]["gmv"] == 150.0
    assert out["months"][0]["orders"] == 1
    assert out["months"][0]["shipping"] == 10.0
    # Filtering by the translated name returns the full price once.
    by_cat = analyze(result["import_id"], None, None, ["delivered"], "bed_bath_table_en", "all")
    assert by_cat["months"][0]["gmv"] == 100.0
    by_orig = analyze(result["import_id"], None, None, ["delivered"], "unknown_category", "all")
    assert by_orig["months"][0]["gmv"] == 50.0


def test_relationship_and_quality_summary(tmp_path: Path):
    orders = [
        ("o1", "c1", "delivered", "2025-01-15 10:00:00"),
        ("o2", "c-missing", "delivered", "2025-01-16 10:00:00"),
        ("o3", "", "delivered", "2025-01-17 10:00:00"),  # invalid: missing customer is fine
    ]
    items = [
        ("o1", "1", "p1", "100.0", "10.0"),
        ("o2", "1", "p-missing", "50.0", "5.0"),
        ("o3", "1", "p1", "25.0", "0"),
        ("o-orphan", "1", "p1", "999.0", "0"),
    ]
    payments = [
        ("o1", "1", "credit_card", "60.0"),
        ("o1", "2", "voucher", "55.0"),
        ("o2", "1", "credit_card", "55.0"),
        ("o1", "1", "credit_card", "60.0"),  # duplicate payment
        ("o-orphan", "1", "credit_card", "999.0"),
    ]
    result = _ingest(
        tmp_path / "relations",
        orders=orders,
        items=items,
        payments=payments,
        customers=[("c1", "SP")],
        products=[("p1", "cat1")],
    )
    codes = {i["code"]: i["count"] for i in result["issues"]}
    assert codes["unmatched_item"] == 1
    assert codes["unmatched_payment"] == 1
    assert codes["unmatched_customer"] == 2  # o2 (missing) and o3 (blank customer id)
    assert codes["unmatched_product"] == 1
    assert codes["duplicate_payment"] == 1

    report = quality(result["import_id"])
    summary = report["summary"]
    assert summary["orders"] == 3
    assert summary["items"] == 3
    assert summary["payments"] == 3
    assert summary["gmv"] == 175.0
    assert summary["shipping"] == 15.0
    assert summary["payment_total"] == 170.0
    assert summary["payment_gap"] == pytest.approx(170.0 - 175.0 - 15.0)
    assert summary["unassigned_states"] == 2  # o2 (missing) and o3 (blank)
    assert summary["unassigned_categories"] == 1  # p-missing
    history = {item["import_id"]: item for item in list_imports()}
    assert history[result["import_id"]]["orders"] == 3
    assert history[result["import_id"]]["items"] == 3
    assert history[result["import_id"]]["issue_count"] == sum(codes.values())


# ---------------------------------------------------------------------------
# Streaming uploads
# ---------------------------------------------------------------------------


class _ChunkedStream:
    def __init__(self, data: bytes, chunk: int = 4):
        self.data = data
        self.chunk = chunk
        self.offset = 0
        self.returned = 0

    def read(self, size: int = -1) -> bytes:
        take = min(self.chunk, self.data.__len__() - self.offset)
        if take <= 0:
            return b""
        chunk = self.data[self.offset : self.offset + take]
        self.offset += take
        self.returned += take
        return chunk

    @property
    def remaining(self) -> int:
        return len(self.data) - self.offset


def test_stream_is_cut_off_at_size_limit_without_full_read():
    stream = _ChunkedStream(b"a" * 20, chunk=4)
    with pytest.raises(ImportValidationError, match="exceeds"):
        save_upload_streams([("olist_orders_dataset.csv", stream)], import_id="limitcase", max_bytes=10)
    assert stream.returned <= 12
    assert stream.remaining >= 8
    assert not (upload_mod.UPLOAD_DIR / "limitcase").exists()


def test_file_extension_is_rejected_before_reading_bytes():
    class _Exploding:
        def read(self, _size: int = -1) -> bytes:
            raise AssertionError("must not read bytes for a rejected name")

    with pytest.raises(ImportValidationError, match="CSV"):
        save_upload_streams([("attack.py", _Exploding())], import_id="never")


def test_upload_names_cannot_escape_upload_directory():
    with pytest.raises(ImportValidationError):
        save_upload_streams([("..", io.BytesIO(b"x"))])
    import_id, saved = save_upload_streams(
        [("../../olist_orders_dataset.csv", io.BytesIO(b"order_id\n1\n"))], import_id="travcase"
    )
    assert import_id == "travcase"
    path = saved[0][1]
    assert path.parent == upload_mod.UPLOAD_DIR / "travcase"
    assert path.name == "olist_orders_dataset.csv"
    assert path.read_bytes() == b"order_id\n1\n"
    assert not (upload_mod.UPLOAD_DIR.parent / "olist_orders_dataset.csv").exists()
    remove_import_uploads("travcase")
    assert not (upload_mod.UPLOAD_DIR / "travcase").exists()


def test_blank_too_many_and_total_limits():
    with pytest.raises(ImportValidationError, match="empty"):
        save_upload_streams([("olist_orders_dataset.csv", io.BytesIO(b"  \n\t\n"))], import_id="blankcase")
    assert not (upload_mod.UPLOAD_DIR / "blankcase").exists()

    with pytest.raises(ImportValidationError, match="Too many files"):
        save_upload_streams(
            [("a.csv", io.BytesIO(b"a\n1\n")), ("b.csv", io.BytesIO(b"b\n1\n"))], max_files=1
        )

    with pytest.raises(ImportValidationError, match="total size limit"):
        save_upload_streams(
            [("a.csv", io.BytesIO(b"a" * 6)), ("b.csv", io.BytesIO(b"b" * 6))],
            import_id="totalcase",
            max_bytes=10,
            total_bytes=10,
        )
    assert not (upload_mod.UPLOAD_DIR / "totalcase").exists()


def test_binary_payload_is_rejected_and_directory_removed():
    with pytest.raises(ImportValidationError, match="binary"):
        save_upload_streams(
            [("olist_orders_dataset.csv", io.BytesIO(b"order_id\n1\x002\n"))], import_id="bincase"
        )
    assert not (upload_mod.UPLOAD_DIR / "bincase").exists()


# ---------------------------------------------------------------------------
# API security, provenance and error handling
# ---------------------------------------------------------------------------


def _synthetic_files(folder: Path) -> dict[str, Path]:
    from backend.app.synthetic import write_synthetic

    return write_synthetic(folder)


def test_api_upload_preserves_originals_and_handles_supplementary_files(tmp_path: Path):
    client = TestClient(app)
    files = _synthetic_files(tmp_path / "syn")
    reviews = tmp_path / "olist_order_reviews_dataset.csv"
    reviews.write_text("review_id,order_id,review_score\nr1,o1,5\n", encoding="utf-8")
    payload = [("files", (p.name, p.read_bytes(), "text/csv")) for p in files.values()]
    payload.append(("files", (reviews.name, reviews.read_bytes(), "text/csv")))
    response = client.post("/api/import", files=payload)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["label"] == "UPLOADED CSV"
    assert "olist_order_reviews_dataset.csv" in body["unknown_files"]
    assert "unsupported_file" in {issue["code"] for issue in body["issues"]}
    stored_dir = upload_mod.UPLOAD_DIR / body["import_id"]
    assert (stored_dir / "olist_order_reviews_dataset.csv").read_bytes() == reviews.read_bytes()
    assert (stored_dir / "olist_orders_dataset.csv").read_bytes() == (files["orders"]).read_bytes()


def test_api_failed_import_leaves_no_orphan_upload_and_hides_details(tmp_path: Path):
    client = TestClient(app)
    before = {p.name for p in upload_mod.UPLOAD_DIR.iterdir()} if upload_mod.UPLOAD_DIR.exists() else set()
    header = b"order_id,customer_id,order_status,order_purchase_timestamp\no1,c1,delivered,2025-01-15 10:00:00\n"
    response = client.post(
        "/api/import",
        files=[("files", ("olist_orders_dataset.csv", header, "text/csv"))],
    )
    assert response.status_code == 400
    assert "order_items" in response.json()["detail"]
    after = {p.name for p in upload_mod.UPLOAD_DIR.iterdir()} if upload_mod.UPLOAD_DIR.exists() else set()
    assert after == before


def test_api_missing_multipart_field_returns_validation_detail_array():
    client = TestClient(app)
    response = client.post("/api/import")
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert isinstance(detail, list) and detail and "msg" in detail[0]


def test_api_size_limit_enforced_streaming(tmp_path: Path, monkeypatch):
    client = TestClient(app)
    monkeypatch.setattr(upload_mod, "MAX_UPLOAD_BYTES", 64)
    monkeypatch.setattr(upload_mod, "MAX_UPLOAD_TOTAL_BYTES", 1000)
    before = {p.name for p in upload_mod.UPLOAD_DIR.iterdir()} if upload_mod.UPLOAD_DIR.exists() else set()
    payload = b"order_id,customer_id,order_status,order_purchase_timestamp\n" + b"x" * 200
    response = client.post(
        "/api/import",
        files=[("files", ("olist_orders_dataset.csv", payload, "text/csv"))],
    )
    assert response.status_code == 400
    assert "exceeds" in response.json()["detail"]
    after = {p.name for p in upload_mod.UPLOAD_DIR.iterdir()} if upload_mod.UPLOAD_DIR.exists() else set()
    assert after == before


def test_cors_is_restricted_to_local_origins():
    client = TestClient(app)
    allowed = client.get("/api/health", headers={"Origin": "http://127.0.0.1:8080"})
    assert allowed.headers.get("access-control-allow-origin") == "http://127.0.0.1:8080"
    blocked = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert blocked.headers.get("access-control-allow-origin") is None


def test_analysis_exports_without_comparison():
    client = TestClient(app)
    # One full calendar month needs the dataset to reach both the first and the
    # last day of January.
    orders = [
        ("o1", "c1", "delivered", "2025-01-01 10:00:00"),
        ("o2", "c1", "delivered", "2025-01-31 10:00:00"),
    ]
    items = [("o1", "1", "p1", "100.0", "0"), ("o2", "1", "p1", "100.0", "0")]
    files = _dataset(Path(upload_mod.UPLOAD_DIR).parent / "one-month", orders, items)
    payload = [("files", (p.name, p.read_bytes(), "text/csv")) for _name, p in files]
    loaded = client.post("/api/import", files=payload)
    assert loaded.status_code == 200, loaded.text
    csv_export = client.get("/api/export/analysis.csv")
    assert csv_export.status_code == 404
    report = client.get("/api/export/report.md")
    assert report.status_code == 200
    assert "Only one complete month" in report.text
    assert "Active filters: order status = delivered; category = all; state = all" in report.text
    explained = client.post(
        "/api/explain",
        json={"question": "rule: Why?", "baseline_month": "2025-01", "current_month": "2025-03"},
    )
    assert explained.status_code == 200
    body = explained.json()
    assert body["mode"] == "rule-based"
    assert "not two complete months to compare" in body["answer"]


# ---------------------------------------------------------------------------
# Screenshot regressions: partial imports, partial months, filter context
# ---------------------------------------------------------------------------


def _four_order_months(extra_orders: list[tuple] | None = None) -> tuple[list[tuple], list[tuple]]:
    orders = [
        ("o1", "c1", "delivered", "2025-01-01 10:00:00"),
        ("o2", "c1", "delivered", "2025-01-31 10:00:00"),
        ("o3", "c1", "delivered", "2025-02-01 10:00:00"),
        ("o4", "c1", "delivered", "2025-02-28 10:00:00"),
    ]
    items = [
        ("o1", "1", "p1", "40.0", "4.0"),
        ("o2", "1", "p1", "60.0", "6.0"),
        ("o3", "1", "p1", "30.0", "3.0"),
        ("o4", "1", "p1", "40.0", "4.0"),
    ]
    if extra_orders:
        orders += extra_orders
        items += [(row[0], "1", "p1", "10.0", "1.0") for row in extra_orders]
    return orders, items


def test_two_file_import_rolls_categories_to_unassigned_and_reports_missing_payments(tmp_path: Path):
    orders, items = _four_order_months()
    result = _ingest(tmp_path / "two-files", orders=orders, items=items)
    codes = {issue["code"] for issue in result["issues"]}
    assert {"missing_payments", "missing_customers", "missing_products"} <= codes

    out = analyze(result["import_id"], None, None, ["delivered"])
    assert out["complete_months"] == ["2025-01", "2025-02"]
    comp = out["comparison"]
    assert comp is not None
    assert [row["key"] for row in comp["categories"]] == ["unassigned"]
    assert [row["key"] for row in comp["regions"]] == ["UNASSIGNED"]
    assert comp["payments_available"] is False
    assert comp["payment_total_on_included_orders"] is None
    assert comp["baseline_gmv"] == 100.0
    assert comp["current_gmv"] == 70.0

    report = quality(result["import_id"])
    assert report["summary"]["payments_available"] is False
    assert report["summary"]["payment_gap"] is None
    markdown = build_markdown_report(out, report)
    assert "| unassigned |" in markdown
    assert "| nan |" not in markdown
    assert "No payments file was imported" in markdown
    assert "Payments on included orders: $0.00" not in markdown
    assert "Active filters: order status = delivered; category = all; state = all" in markdown


def test_report_includes_active_filters(tmp_path: Path):
    orders, items = _four_order_months()
    result = _ingest(
        tmp_path / "filters",
        orders=orders,
        items=items,
        customers=[("c1", "SP")],
        products=[("p1", "cat1")],
        payments=[(order_id, "1", "credit_card", "44.0") for order_id, *_ in orders],
    )
    out = analyze(result["import_id"], "2025-01", "2025-02", ["delivered"], "cat1", "SP")
    comp = out["comparison"]
    assert comp is not None and comp["payments_available"] is True
    markdown = build_markdown_report(out, quality(result["import_id"]))
    assert "Active filters: order status = delivered; category = cat1; state = SP" in markdown
    assert "Payments on included orders:" in markdown
    assert "No payments file was imported" not in markdown


def test_partial_first_month_is_incomplete_and_never_grows(tmp_path: Path):
    orders = [
        ("o1", "c1", "delivered", "2025-01-15 10:00:00"),
        ("o2", "c1", "delivered", "2025-01-31 10:00:00"),
        ("o3", "c1", "delivered", "2025-02-01 09:00:00"),
        ("o4", "c1", "delivered", "2025-02-28 10:00:00"),
        ("o5", "c1", "delivered", "2025-03-15 10:00:00"),
    ]
    items = [
        ("o1", "1", "p1", "10.0", "0"),
        ("o2", "1", "p1", "20.0", "0"),
        ("o3", "1", "p1", "30.0", "0"),
        ("o4", "1", "p1", "40.0", "0"),
        ("o5", "1", "p1", "50.0", "0"),
    ]
    result = _ingest(tmp_path / "partial-first", orders=orders, items=items)
    out = analyze(result["import_id"], None, None, ["delivered"])
    months = {m["month"]: m for m in out["months"]}
    # The dataset starts mid-January and ends mid-March.
    assert months["2025-01"]["complete"] is False
    assert months["2025-01"]["growth_pct"] is None
    assert months["2025-02"]["complete"] is True
    assert months["2025-02"]["growth_pct"] is None  # previous month is incomplete
    assert months["2025-03"]["complete"] is False
    assert months["2025-03"]["growth_pct"] is None
    assert out["complete_months"] == ["2025-02"]
    rejected = analyze(result["import_id"], "2025-01", "2025-02", ["delivered"])
    assert rejected["comparison"] is None
    assert "2025-01" in rejected["error"] and "does not cover" in rejected["error"]


def test_rule_based_state_advice_only_recommends_negative_states_and_lists_movers(tmp_path: Path):
    orders = [
        ("a1", "c1", "delivered", "2025-01-01 10:00:00"),
        ("a2", "c1", "delivered", "2025-01-31 10:00:00"),
        ("b1", "c1", "delivered", "2025-02-01 10:00:00"),
        ("b2", "c2", "delivered", "2025-02-28 10:00:00"),
    ]
    items = [
        ("a1", "1", "p1", "100.0", "0"),
        ("a2", "1", "p1", "100.0", "0"),
        ("b1", "1", "p1", "250.0", "0"),
        ("b2", "1", "p2", "130.0", "0"),
    ]
    result = _ingest(
        tmp_path / "all-positive",
        orders=orders,
        items=items,
        customers=[("c1", "SP"), ("c2", "RJ")],
        products=[("p1", "cat1"), ("p2", "cat2")],
    )
    out = analyze(result["import_id"], "2025-01", "2025-02", ["delivered"])
    comp = out["comparison"]
    assert comp is not None and comp["delta_gmv"] == 180.0
    assert all(row["delta"] > 0 for row in comp["categories"])
    assert all(row["delta"] > 0 for row in comp["regions"])

    states = rule_based("Which states drove the change in GMV?", out)
    assert "largest negative contribution" not in states["answer"]
    assert "No state had a negative contribution" in states["answer"]
    assert any("State RJ contributed +$130" in line for line in states["observed"])
    assert any("State SP contributed +$50" in line for line in states["observed"])

    categories = rule_based("Which product categories contributed most to the change?", out)
    assert any("Category cat2 contributed +$130" in line for line in categories["observed"])
    assert any("Category cat1 contributed +$50" in line for line in categories["observed"])

    # A decline still points to the negative states under the same question.
    decline_out = _two_month_analysis(tmp_path / "decline")
    decline = rule_based("Which states drove the change in GMV?", decline_out)
    assert "largest negative contribution" in decline["answer"]


def test_real_olist_data_if_available():
    """Optional integration check against the real Kaggle Olist CSVs.

    Set OLIST_REAL_DATA_DIR to a folder containing the six canonical Olist
    files (or place them in backend/data/real). Skipped when the dataset is not
    present locally; synthetic tests cover the same invariants. Expected values
    are computed independently from the CSVs with pandas.
    """
    import os

    import pandas as pd

    root = Path(__file__).resolve().parents[2]
    candidate = os.environ.get("OLIST_REAL_DATA_DIR")
    folder = Path(candidate) if candidate else root / "backend" / "data" / "real"
    canonical = {
        "orders": "olist_orders_dataset.csv",
        "items": "olist_order_items_dataset.csv",
        "payments": "olist_order_payments_dataset.csv",
        "customers": "olist_customers_dataset.csv",
        "products": "olist_products_dataset.csv",
        "translation": "product_category_name_translation.csv",
    }
    required = [folder / canonical["orders"], folder / canonical["items"]]
    if not all(path.exists() for path in required):
        pytest.skip("Real Olist CSVs are not present locally (set OLIST_REAL_DATA_DIR).")
    saved = [(name, folder / name) for name in canonical.values() if (folder / name).exists()]
    result = ingest_files(saved, "REAL OLIST DATA")
    assert result["counts"]["orders"] > 0
    assert result["counts"]["items"] > 0
    report = quality(result["import_id"])
    assert report["summary"]["gmv"] > 0
    out = analyze(result["import_id"], None, None, ["delivered"])

    frames = {key: pd.read_csv(folder / name) for key, name in canonical.items() if (folder / name).exists()}
    orders = frames["orders"]
    items = frames["items"]
    for key in ("orders", "items", "payments", "customers", "products"):
        if key in frames:
            assert result["counts"][key] == len(frames[key]), key
    files_by_kind = {row["kind"]: row["rows"] for row in report["files"]}
    for key, frame in frames.items():
        assert files_by_kind[key] == len(frame), key

    # Independent raw-CSV expectations for the delivered filter.
    orders = orders.copy()
    orders["ts"] = pd.to_datetime(orders["order_purchase_timestamp"], errors="coerce")
    orders["month"] = orders["ts"].dt.strftime("%Y-%m")
    valid_orders = orders[orders["ts"].notna() & orders["order_id"].notna()].copy()
    delivered = valid_orders[
        valid_orders["order_status"].fillna("").astype(str).str.strip().str.lower() == "delivered"
    ]
    months_present = sorted(delivered["month"].dropna().unique().tolist())
    min_day = valid_orders["ts"].min().normalize()
    max_day = valid_orders["ts"].max().normalize()

    def month_end(month: str) -> pd.Timestamp:
        year, mon = (int(part) for part in month.split("-"))
        return pd.Timestamp(year, mon, 1) + pd.offsets.MonthEnd(0)

    expected_complete = [
        month
        for month in months_present
        if min_day <= pd.Timestamp(f"{month}-01") and max_day >= month_end(month)
    ]
    # The real dataset starts mid-September 2016, so that month is not complete.
    assert min_day > pd.Timestamp("2016-09-01")
    assert "2016-09" in months_present and "2016-09" not in expected_complete
    assert out["complete_months"] == expected_complete
    assert out["complete_months"][0] == "2016-10"
    sep = next(m for m in out["months"] if m["month"] == "2016-09")
    assert sep["complete"] is False and sep["growth_pct"] is None

    comp = out["comparison"]
    assert comp is not None
    assert (comp["baseline_month"], comp["current_month"]) == tuple(expected_complete[-2:])
    assert comp["reconciles"] is True

    delivered_items = items.merge(delivered, on="order_id", how="inner")
    delivered_items["price"] = pd.to_numeric(delivered_items["price"], errors="coerce")
    delivered_items["freight_value"] = pd.to_numeric(delivered_items["freight_value"], errors="coerce")

    def raw_month(month: str) -> pd.DataFrame:
        return delivered_items[delivered_items["month"] == month]

    base_frame, curr_frame = raw_month(comp["baseline_month"]), raw_month(comp["current_month"])
    base_gmv = round(float(base_frame["price"].sum()), 2)
    curr_gmv = round(float(curr_frame["price"].sum()), 2)
    base_shipping = round(float(base_frame["freight_value"].sum()), 2)
    curr_shipping = round(float(curr_frame["freight_value"].sum()), 2)
    base_orders = int(base_frame["order_id"].nunique())
    curr_orders = int(curr_frame["order_id"].nunique())
    assert comp["baseline_gmv"] == pytest.approx(base_gmv, abs=0.02)
    assert comp["current_gmv"] == pytest.approx(curr_gmv, abs=0.02)
    assert comp["delta_gmv"] == pytest.approx(round(curr_gmv - base_gmv, 2), abs=0.02)
    assert comp["baseline_shipping"] == pytest.approx(base_shipping, abs=0.02)
    assert comp["current_shipping"] == pytest.approx(curr_shipping, abs=0.02)
    assert comp["baseline_orders"] == base_orders
    assert comp["current_orders"] == curr_orders
    assert comp["baseline_aov"] == pytest.approx(round(base_gmv / base_orders, 2), abs=0.02)
    assert comp["current_aov"] == pytest.approx(round(curr_gmv / curr_orders, 2), abs=0.02)

    if "payments" in frames:
        included = set(base_frame["order_id"]).union(set(curr_frame["order_id"]))
        pay_total = float(
            frames["payments"].loc[frames["payments"]["order_id"].isin(included), "payment_value"].sum()
        )
        assert comp["payments_available"] is True
        assert comp["payment_total_on_included_orders"] == pytest.approx(round(pay_total, 2), abs=0.02)

    # Category and state contributions must match raw pandas aggregations and
    # must never contain a literal "nan" bucket.
    if "products" in frames:
        products = frames["products"].drop_duplicates(subset=["product_id"], keep="first").copy()
        if "translation" in frames:
            trans = frames["translation"].drop_duplicates(
                subset=["product_category_name"], keep="first"
            )
            trans_map = dict(
                zip(
                    trans["product_category_name"].fillna("").astype(str).str.strip().str.lower(),
                    trans["product_category_name_english"].fillna("").astype(str).str.strip().str.lower(),
                )
            )
        else:
            trans_map = {}

        def map_category(value: object) -> str:
            if pd.isna(value):
                return "unassigned"
            orig = str(value).strip().lower()
            if not orig:
                return "unassigned"
            return trans_map.get(orig) or orig

        products["category"] = products["product_category_name"].map(map_category)
        cat_map = dict(zip(products["product_id"], products["category"]))

        def raw_categories(frame: pd.DataFrame) -> dict[str, float]:
            cats = frame["product_id"].map(cat_map).fillna("unassigned")
            return frame.groupby(cats.values)["price"].sum().to_dict()

        expected_cats = raw_categories(base_frame)
        expected_cats_curr = raw_categories(curr_frame)
        expected_cat_delta = {
            key: round(expected_cats_curr.get(key, 0.0) - expected_cats.get(key, 0.0), 2)
            for key in set(expected_cats) | set(expected_cats_curr)
        }
        got_cats = {row["key"]: row for row in comp["categories"]}
        assert "nan" not in got_cats and "unassigned" in got_cats
        assert set(got_cats) == set(expected_cat_delta)
        for key, expected_delta in expected_cat_delta.items():
            assert got_cats[key]["baseline"] == pytest.approx(round(expected_cats.get(key, 0.0), 2), abs=0.02)
            assert got_cats[key]["current"] == pytest.approx(round(expected_cats_curr.get(key, 0.0), 2), abs=0.02)
            assert got_cats[key]["delta"] == pytest.approx(expected_delta, abs=0.02)
        assert sum(row["delta"] for row in comp["categories"]) == pytest.approx(comp["delta_gmv"], abs=0.05)

        # Quality counts derived independently from raw products/translation.
        clean_cat = products["product_category_name"].fillna("").astype(str).str.strip()
        issues = {issue["code"]: issue["count"] for issue in report["issues"]}
        assert issues.get("missing_category", 0) == int((clean_cat == "").sum())
        if "translation" in frames:
            trans_keys = set(trans["product_category_name"].fillna("").astype(str).str.strip())
            expected_missing_trans = int(((clean_cat != "") & ~clean_cat.isin(trans_keys)).sum())
            assert issues.get("missing_translation", 0) == expected_missing_trans

        raw_item_cat = items["product_id"].map(dict(zip(products["product_id"], products["product_category_name"])))
        raw_blank = raw_item_cat.isna() | (raw_item_cat.fillna("").astype(str).str.strip() == "")
        assert report["summary"]["unassigned_categories"] == int(raw_blank.sum())
    else:
        assert {row["key"] for row in comp["categories"]} == {"unassigned"}

    if "customers" in frames:
        customers = frames["customers"].drop_duplicates(subset=["customer_id"], keep="first")
        state_map = dict(zip(customers["customer_id"], customers["customer_state"]))
        order_state = valid_orders["customer_id"].map(state_map)

        def raw_states(frame: pd.DataFrame) -> dict[str, float]:
            meta = frame[["order_id", "customer_id"]].drop_duplicates("order_id")
            states = (
                meta["customer_id"]
                .map(state_map)
                .fillna("")
                .astype(str)
                .str.strip()
                .str.upper()
                .replace("", "UNASSIGNED")
            )
            order_state_map = dict(zip(meta["order_id"], states))
            totals = frame.groupby("order_id", as_index=False)["price"].sum()
            totals["state"] = totals["order_id"].map(order_state_map)
            return totals.groupby("state")["price"].sum().to_dict()

        expected_states = raw_states(base_frame)
        expected_states_curr = raw_states(curr_frame)
        expected_state_delta = {
            key: round(expected_states_curr.get(key, 0.0) - expected_states.get(key, 0.0), 2)
            for key in set(expected_states) | set(expected_states_curr)
        }
        got_states = {row["key"]: row for row in comp["regions"]}
        assert set(got_states) == set(expected_state_delta)
        for key, expected_delta in expected_state_delta.items():
            assert got_states[key]["baseline"] == pytest.approx(round(expected_states.get(key, 0.0), 2), abs=0.02)
            assert got_states[key]["current"] == pytest.approx(round(expected_states_curr.get(key, 0.0), 2), abs=0.02)
            assert got_states[key]["delta"] == pytest.approx(expected_delta, abs=0.02)
        assert sum(row["delta"] for row in comp["regions"]) == pytest.approx(comp["delta_gmv"], abs=0.05)
        assert report["summary"]["unassigned_states"] == int((order_state.isna() | (order_state.fillna("").astype(str).str.strip() == "")).sum())
    else:
        assert {row["key"] for row in comp["regions"]} == {"UNASSIGNED"}

    issues = {issue["code"]: issue["count"] for issue in report["issues"]}
    for absent in (
        "duplicate_order",
        "duplicate_item",
        "duplicate_payment",
        "duplicate_customer",
        "duplicate_product",
        "unmatched_item",
        "unmatched_payment",
        "unmatched_customer",
    ):
        assert issues.get(absent, 0) == 0, absent

    markdown = build_markdown_report(out, report)
    assert "Active filters: order status = delivered; category = all; state = all" in markdown
    note = rule_based("Which states drove the change in GMV?", out)
    assert note["mode"] == "rule-based"


# ---------------------------------------------------------------------------
# AI responses and privacy
# ---------------------------------------------------------------------------


def _two_month_analysis(tmp_path: Path) -> dict:
    orders = [(f"a{i}", f"c{i}", "delivered", "2025-01-01 10:00:00") for i in range(1, 5)]
    orders += [(f"b{i}", f"c{i}", "delivered", "2025-02-28 10:00:00") for i in range(1, 3)]
    items = [(f"a{i}", "1", "p1", "100.0", "0") for i in range(1, 5)]
    items += [(f"b{i}", "1", "p1", "90.0", "0") for i in range(1, 3)]
    result = _ingest(tmp_path / "ai", orders=orders, items=items)
    out = analyze(result["import_id"], "2025-01", "2025-02", ["delivered"])
    assert out["comparison"]["delta_gmv"] == -220.0
    assert out["comparison"]["delta_pct"] == -0.55
    return out


def test_rule_based_on_hand_case(tmp_path: Path):
    out = _two_month_analysis(tmp_path)
    note = rule_based("Why?", out)
    assert note["mode"] == "rule-based"
    assert "RULE-BASED" in note["label"]
    assert "Merchandise GMV decreased" in note["answer"]


def test_gemini_is_skipped_when_no_comparison_and_payload_is_aggregate_only(
    tmp_path: Path, monkeypatch
):
    import google.genai as genai

    out = _two_month_analysis(tmp_path)
    from backend.app import gemini_client

    payload = gemini_client._aggregate_facts("Why did revenue drop?", out)
    text = repr(payload)
    for forbidden in ("customer_id", "order_id", "customer_unique_id", "c1", "a1"):
        assert forbidden not in payload
    assert "category_contributions" in payload and "state_contributions" in payload

    no_comp = {**out, "comparison": None, "error": "Comparison month 2025-09 is incomplete."}
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
    monkeypatch.setenv("GEMINI_ALLOW_LIVE", "1")
    monkeypatch.setattr(genai, "Client", lambda **_kwargs: (_ for _ in ()).throw(AssertionError("no call")))
    answer = gemini_client.explain_with_optional_model("Why?", no_comp)
    assert answer["mode"] == "rule-based"
    assert "incomplete" in answer["note"]
    assert "not supported" not in text


# ---------------------------------------------------------------------------
# QA regressions: CSV formula injection and Latin-1 classification
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("prefix", ["=", "+", "-", "@", "\t", "\r", "\n"])
def test_csv_formula_prefixes_are_neutralized(prefix: str):
    value = prefix + "1+1"
    assert _neutralize_csv_formula(value) == "'" + value


def test_csv_formula_neutralization_preserves_numbers_and_safe_text():
    assert _neutralize_csv_formula(-12.5) == -12.5
    assert _neutralize_csv_formula(-1) == -1
    assert _neutralize_csv_formula(0.0) == 0.0
    assert _neutralize_csv_formula("electronics") == "electronics"
    assert _neutralize_csv_formula("a=1") == "a=1"
    assert _neutralize_csv_formula(None) is None


def test_analysis_csv_neutralizes_formula_labels_without_corrupting_numbers(tmp_path: Path):
    client = TestClient(app)
    orders = [
        ("o1", "c1", "delivered", "2025-01-01 10:00:00"),
        ("o2", "c2", "delivered", "2025-01-31 10:00:00"),
        ("o3", "c1", "delivered", "2025-02-01 10:00:00"),
        ("o4", "c2", "delivered", "2025-02-28 10:00:00"),
    ]
    items = [
        ("o1", "1", "p1", "100.0", "0"),
        ("o1", "2", "p2", "50.0", "0"),
        ("o1", "3", "p5", "10.0", "0"),
        ("o2", "1", "p3", "40.0", "0"),
        ("o2", "2", "p4", "30.0", "0"),
        ("o3", "1", "p1", "90.0", "0"),
        ("o3", "2", "p2", "60.0", "0"),
        ("o3", "3", "p5", "10.0", "0"),
        ("o4", "1", "p3", "40.0", "0"),
        ("o4", "2", "p4", "20.0", "0"),
    ]
    customers = [("c1", "=1+1"), ("c2", "@SP")]
    products = [
        ("p1", "=cmd|' /C calc'!A0"),
        ("p2", "+1+1"),
        ("p3", "-2+3"),
        ("p4", "@SUM(A1)"),
        ("p5", "safe_cat"),
    ]
    result = _ingest(
        tmp_path / "formula-export",
        orders=orders,
        items=items,
        customers=customers,
        products=products,
    )
    activate_import(result["import_id"])

    response = client.get(
        "/api/export/analysis.csv",
        params={"baseline_month": "2025-01", "current_month": "2025-02", "statuses": "delivered"},
    )
    assert response.status_code == 200, response.text
    rows = list(csv.reader(io.StringIO(response.text)))
    assert rows[0] == ["slice", "key", "baseline_gmv", "current_gmv", "delta_gmv", "share_of_delta"]
    by_slice = {(row[0], row[1]): row for row in rows[1:]}

    expected_categories = {
        "'=cmd|' /c calc'!a0",
        "'+1+1",
        "'-2+3",
        "'@sum(a1)",
        "safe_cat",
    }
    actual_categories = {row[1] for row in rows[1:] if row[0] == "category"}
    assert actual_categories == expected_categories

    expected_states = {"'=1+1", "'@SP"}
    actual_states = {row[1] for row in rows[1:] if row[0] == "state"}
    assert actual_states == expected_states

    # Negative amounts and negative shares remain numeric, not neutralized text.
    worst = by_slice[("category", "'=cmd|' /c calc'!a0")]
    assert worst[2:] == ["100.0", "90.0", "-10.0", "1.000000"]
    loser = by_slice[("category", "'+1+1")]
    assert loser[2:] == ["50.0", "60.0", "10.0", "-1.000000"]
    safe = by_slice[("category", "safe_cat")]
    assert safe[2:] == ["10.0", "10.0", "0.0", "-0.000000"]
    assert by_slice[("state", "'=1+1")][2:] == ["160.0", "160.0", "0.0", "-0.000000"]
    assert by_slice[("state", "'@SP")][2:] == ["70.0", "60.0", "-10.0", "1.000000"]
    for row in rows[1:]:
        assert not row[2].startswith("'")
        assert not row[3].startswith("'")
        assert not row[4].startswith("'")
        assert not row[5].startswith("'")
        float(row[2]), float(row[3]), float(row[4]), float(row[5])


def _latin1_csv(path: Path, header: list[str], rows: list[tuple]) -> Path:
    with path.open("w", newline="", encoding="latin-1") as fh:
        writer = csv.writer(fh)
        writer.writerow(header)
        writer.writerows(rows)
    return path


def test_latin1_csv_is_decoded_before_header_classification(tmp_path: Path):
    products = _latin1_csv(
        tmp_path / "olist_products_dataset.csv",
        PROD_HEADER,
        [("p1", "eletrônicos"), ("p2", "café")],
    )
    assert b"eletr\xf4nicos" in products.read_bytes()
    with pytest.raises(UnicodeDecodeError):
        products.read_bytes().decode("utf-8")
    assert classify(products) == ("products", [])

    translation = _latin1_csv(
        tmp_path / "product_category_name_translation.csv",
        TRANS_HEADER,
        [("eletrônicos", "electronics"), ("café", "coffee")],
    )
    assert classify(translation) == ("translation", [])

    # UTF-8 and UTF-8 BOM classification remain unchanged.
    utf8 = tmp_path / "utf8_products.csv"
    utf8.write_text("product_id,product_category_name\np1,eletrônicos\n", encoding="utf-8")
    assert classify(utf8) == ("products", [])

    bom = tmp_path / "bom_products.csv"
    bom.write_bytes(
        b"\xef\xbb\xbf"
        + "product_id,product_category_name\np1,eletrônicos\n".encode("utf-8")
    )
    assert classify(bom) == ("products", [])

    # Genuinely invalid files are still rejected and missing columns still reported.
    unknown = _latin1_csv(tmp_path / "notes.csv", ["foo", "bar"], [("café", "1")])
    assert classify(unknown) == (None, [])
    with pytest.raises(ImportValidationError) as exc:
        ingest_files([("notes.csv", unknown)], "latin1-bad")
    assert "not a recognised Olist file" in str(exc.value)

    missing_col = _latin1_csv(
        tmp_path / "missing_col_products.csv",
        ["product_category_name"],
        [("café",)],
    )
    assert classify(missing_col) == ("products", ["product_id"])


def test_latin1_csv_upload_classifies_and_imports_end_to_end(tmp_path: Path):
    client = TestClient(app)
    orders = _latin1_csv(
        tmp_path / "olist_orders_dataset.csv",
        ORDERS_HEADER,
        [
            ("o1", "c1", "delivered", "2025-01-01 10:00:00"),
            ("o2", "c2", "delivered", "2025-01-31 10:00:00"),
            ("o3", "c1", "delivered", "2025-02-01 10:00:00"),
            ("o4", "c2", "delivered", "2025-02-28 10:00:00"),
        ],
    )
    items = _latin1_csv(
        tmp_path / "olist_order_items_dataset.csv",
        ITEMS_HEADER,
        [
            ("o1", "1", "p1", "100.0", "0"),
            ("o1", "2", "p2", "50.0", "0"),
            ("o2", "1", "p1", "40.0", "0"),
            ("o2", "2", "p2", "20.0", "0"),
            ("o3", "1", "p1", "120.0", "0"),
            ("o3", "2", "p2", "60.0", "0"),
            ("o4", "1", "p1", "60.0", "0"),
            ("o4", "2", "p2", "30.0", "0"),
        ],
    )
    products = _latin1_csv(
        tmp_path / "olist_products_dataset.csv",
        PROD_HEADER,
        [("p1", "eletrônicos"), ("p2", "café")],
    )
    translation = _latin1_csv(
        tmp_path / "product_category_name_translation.csv",
        TRANS_HEADER,
        [("eletrônicos", "electronics"), ("café", "coffee")],
    )
    customers = _latin1_csv(
        tmp_path / "olist_customers_dataset.csv",
        ["customer_id", "customer_state", "customer_city"],
        [("c1", "SP", "São Paulo"), ("c2", "RJ", "café")],
    )
    files = [orders, items, products, translation, customers]
    payload = [("files", (p.name, p.read_bytes(), "text/csv")) for p in files]
    response = client.post("/api/import", files=payload)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["label"] == "UPLOADED CSV"
    assert body["files"] == ["customers", "items", "orders", "products", "translation"]
    assert body["unknown_files"] == []
    assert body["counts"]["orders"] == 4
    assert body["counts"]["customers"] == 2
    assert body["counts"]["products"] == 2

    analysis = client.post(
        "/api/analyze",
        json={
            "baseline_month": "2025-01",
            "current_month": "2025-02",
            "statuses": ["delivered"],
        },
    )
    assert analysis.status_code == 200, analysis.text
    comparison = analysis.json()["comparison"]
    assert comparison is not None
    categories = {row["key"]: row for row in comparison["categories"]}
    assert set(categories) == {"electronics", "coffee"}
    assert categories["electronics"]["baseline"] == 140.0
    assert categories["electronics"]["current"] == 180.0
    assert categories["coffee"]["baseline"] == 70.0
    assert categories["coffee"]["current"] == 90.0
    assert comparison["delta_gmv"] == 60.0

# ---------------------------------------------------------------------------
# Early upload request-body limit
# ---------------------------------------------------------------------------


_MIN_ORDERS_CSV = (
    b"order_id,customer_id,order_status,order_purchase_timestamp\n"
    b"o1,c1,delivered,2025-01-31 10:00:00\n"
)
_MIN_ITEMS_CSV = (
    b"order_id,order_item_id,product_id,price,freight_value\n"
    b"o1,1,p1,100.0,0\n"
)


def _configure_upload_request_limit(
    monkeypatch,
    *,
    per_file_bytes: int,
    total_bytes: int,
    max_files: int,
    overhead_bytes: int,
    per_file_overhead: int,
) -> int:
    monkeypatch.setattr(upload_mod, "MAX_UPLOAD_BYTES", per_file_bytes)
    monkeypatch.setattr(upload_mod, "MAX_UPLOAD_TOTAL_BYTES", total_bytes)
    monkeypatch.setattr(upload_mod, "MAX_UPLOAD_FILES", max_files)
    monkeypatch.setattr(upload_mod, "MULTIPART_OVERHEAD_BYTES", overhead_bytes)
    monkeypatch.setattr(upload_mod, "MULTIPART_OVERHEAD_PER_FILE_BYTES", per_file_overhead)
    return upload_mod.upload_request_limit()


def _raw_multipart(
    files: list[tuple[str, bytes]],
    *,
    boundary: str = "testboundary",
    extra_fields: list[tuple[str, bytes]] | None = None,
) -> bytes:
    parts: list[bytes] = []
    for filename, data in files:
        parts.append(
            (
                f'--{boundary}\r\nContent-Disposition: form-data; name="files"; '
                f'filename="{filename}"\r\nContent-Type: text/csv\r\n\r\n'
            ).encode()
            + data
            + b"\r\n"
        )
    for name, data in extra_fields or []:
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'.encode()
            + data
            + b"\r\n"
        )
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts)


def _upload_tree_entries() -> set[str]:
    root = upload_mod.UPLOAD_DIR
    if not root.exists():
        return set()
    return {path.relative_to(root).as_posix() for path in root.rglob("*")}


def _content_type(boundary: str = "testboundary") -> dict[str, str]:
    return {"content-type": f"multipart/form-data; boundary={boundary}"}


def test_upload_request_limit_rejects_oversized_content_length_before_parse(monkeypatch):
    from starlette.formparsers import MultiPartParser

    limit = _configure_upload_request_limit(
        monkeypatch,
        per_file_bytes=10_000,
        total_bytes=512,
        max_files=2,
        overhead_bytes=128,
        per_file_overhead=8,
    )
    assert limit == 656
    client = TestClient(app)
    before_tree = _upload_tree_entries()
    before_imports = list_imports()
    body = _raw_multipart([("olist_orders_dataset.csv", b"x" * 1000)])
    assert len(body) > limit

    async def _must_not_parse(_self):
        raise AssertionError("multipart parser must not run for an oversized Content-Length")

    monkeypatch.setattr(MultiPartParser, "parse", _must_not_parse)
    response = client.post("/api/import", content=body, headers=_content_type())

    assert response.status_code == 413
    assert f"{limit}-byte request limit" in response.json()["detail"]
    assert _upload_tree_entries() == before_tree
    assert list_imports() == before_imports


def test_upload_request_limit_rejects_oversized_chunked_body_without_content_length(monkeypatch):
    limit = _configure_upload_request_limit(
        monkeypatch,
        per_file_bytes=10_000,
        total_bytes=512,
        max_files=2,
        overhead_bytes=128,
        per_file_overhead=8,
    )
    client = TestClient(app)
    before_tree = _upload_tree_entries()
    body = _raw_multipart([("olist_orders_dataset.csv", b"x" * (limit + 400))])

    def _chunks():
        for offset in range(0, len(body), 64):
            yield body[offset : offset + 64]

    response = client.post("/api/import", content=_chunks(), headers=_content_type())

    assert response.status_code == 413
    assert f"{limit}-byte request limit" in response.json()["detail"]
    assert response.request.headers.get("content-length") is None
    assert response.request.headers.get("transfer-encoding") == "chunked"
    assert _upload_tree_entries() == before_tree


def _run_upload_middleware(chunks, *, headers=None):
    import asyncio

    from starlette.responses import JSONResponse

    state = {"offset": 0, "pulled": 0, "sent": []}

    async def receive():
        if state["offset"] >= len(chunks):
            return {"type": "http.request", "body": b"", "more_body": False}
        chunk = chunks[state["offset"]]
        state["offset"] += 1
        state["pulled"] += len(chunk)
        return {"type": "http.request", "body": chunk, "more_body": True}

    async def downstream(scope, receive, send):
        while True:
            message = await receive()
            if message["type"] != "http.request" or not message.get("more_body", False):
                break
        await JSONResponse({"downstream": True})(scope, receive, send)

    async def send(message):
        state["sent"].append(message)

    middleware = upload_mod.UploadBodyLimitMiddleware(downstream, path="/api/import")
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/import",
        "headers": list(headers or []),
    }

    async def run():
        await middleware(scope, receive, send)

    asyncio.run(run())
    return state


def test_upload_body_limit_middleware_stops_reading_chunked_stream(monkeypatch):
    limit = _configure_upload_request_limit(
        monkeypatch,
        per_file_bytes=10_000,
        total_bytes=512,
        max_files=2,
        overhead_bytes=128,
        per_file_overhead=8,
    )
    body = b"x" * (limit + 500)
    chunks = [body[i : i + 64] for i in range(0, len(body), 64)]

    state = _run_upload_middleware(chunks)

    assert state["sent"][0]["status"] == 413
    assert state["pulled"] <= limit + 64
    assert state["pulled"] < len(body)


def test_upload_body_limit_middleware_counts_actual_bytes_beyond_small_content_length(monkeypatch):
    limit = _configure_upload_request_limit(
        monkeypatch,
        per_file_bytes=10_000,
        total_bytes=512,
        max_files=2,
        overhead_bytes=128,
        per_file_overhead=8,
    )
    body = b"x" * (limit + 500)
    chunks = [body[i : i + 64] for i in range(0, len(body), 64)]

    state = _run_upload_middleware(
        chunks,
        headers=[(b"content-length", b"10")],
    )

    assert state["sent"][0]["status"] == 413
    assert state["pulled"] < len(body)


def test_upload_request_limit_accepts_exactly_at_limit(monkeypatch):
    limit = _configure_upload_request_limit(
        monkeypatch,
        per_file_bytes=512,
        total_bytes=400,
        max_files=2,
        overhead_bytes=128,
        per_file_overhead=8,
    )
    assert limit == 544
    files = [
        ("olist_orders_dataset.csv", _MIN_ORDERS_CSV),
        ("olist_order_items_dataset.csv", _MIN_ITEMS_CSV),
    ]
    base = _raw_multipart(files, extra_fields=[("pad", b"")])
    padding = limit - len(base)
    assert padding > 0
    body = _raw_multipart(files, extra_fields=[("pad", b"p" * padding)])
    assert len(body) == limit

    client = TestClient(app)
    response = client.post("/api/import", content=body, headers=_content_type())

    assert response.status_code == 200, response.text
    assert response.json()["counts"]["orders"] == 1


def test_upload_request_limit_allows_normal_valid_upload(monkeypatch):
    limit = _configure_upload_request_limit(
        monkeypatch,
        per_file_bytes=512,
        total_bytes=400,
        max_files=2,
        overhead_bytes=128,
        per_file_overhead=8,
    )
    files = [
        ("olist_orders_dataset.csv", _MIN_ORDERS_CSV),
        ("olist_order_items_dataset.csv", _MIN_ITEMS_CSV),
    ]
    body = _raw_multipart(files)
    assert len(body) < limit

    client = TestClient(app)
    response = client.post("/api/import", content=body, headers=_content_type())

    assert response.status_code == 200, response.text
    catalog = response.json()
    stored = upload_mod.UPLOAD_DIR / catalog["import_id"]
    assert (stored / "olist_orders_dataset.csv").read_bytes() == _MIN_ORDERS_CSV
    assert (stored / "olist_order_items_dataset.csv").read_bytes() == _MIN_ITEMS_CSV


def test_upload_request_limit_does_not_affect_other_routes(monkeypatch):
    limit = _configure_upload_request_limit(
        monkeypatch,
        per_file_bytes=1,
        total_bytes=1,
        max_files=1,
        overhead_bytes=0,
        per_file_overhead=0,
    )
    assert limit == 1

    client = TestClient(app)
    assert client.get("/api/health").status_code == 200
    response = client.post(
        "/api/imports/missing/activate",
        content=b"x" * 100,
        headers={"content-type": "application/json"},
    )
    assert response.status_code == 404
    assert response.status_code != 413


def test_upload_request_limit_preserves_per_file_and_total_limits(monkeypatch):
    client = TestClient(app)

    # Per-file limit: request body is within the early cap, then storage rejects.
    _configure_upload_request_limit(
        monkeypatch,
        per_file_bytes=64,
        total_bytes=2000,
        max_files=2,
        overhead_bytes=128,
        per_file_overhead=8,
    )
    oversized_file = (
        b"order_id,customer_id,order_status,order_purchase_timestamp\n" + b"x" * 200
    )
    response = client.post(
        "/api/import",
        files=[("files", ("olist_orders_dataset.csv", oversized_file, "text/csv"))],
    )
    assert response.status_code == 400, response.text
    assert "exceeds" in response.json()["detail"]

    # Batch-total limit: each file is allowed, but together they exceed the cap.
    _configure_upload_request_limit(
        monkeypatch,
        per_file_bytes=500,
        total_bytes=250,
        max_files=2,
        overhead_bytes=512,
        per_file_overhead=16,
    )
    before_tree = _upload_tree_entries()
    response = client.post(
        "/api/import",
        files=[
            ("files", ("olist_orders_dataset.csv", b"x" * 150, "text/csv")),
            ("files", ("olist_order_items_dataset.csv", b"y" * 150, "text/csv")),
        ],
    )
    assert response.status_code == 400, response.text
    assert "total size limit" in response.json()["detail"]
    assert _upload_tree_entries() == before_tree
