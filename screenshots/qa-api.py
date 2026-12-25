"""End-to-end HTTP QA for the running local API (default http://127.0.0.1:8000)."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import sys
from pathlib import Path

import httpx

API = "http://127.0.0.1:8000"
WEB = "http://127.0.0.1:8080"
ROOT = Path(__file__).resolve().parents[1]
SYN = ROOT / "backend" / "data" / "synthetic"
client = httpx.Client(base_url=API, timeout=60.0)
checks: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    checks.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f" :: {detail}" if detail else ""))


def csv_bytes(header: list[str], rows: list[list[str]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(header)
    writer.writerows(rows)
    return buf.getvalue().encode()


# ---- health, demo, analysis ----
health = client.get("/api/health")
check("health 200", health.status_code == 200, health.text[:120])
if not health.json().get("dataset_loaded"):
    demo = client.post("/api/demo/load")
    check("demo load 200", demo.status_code == 200, demo.text[:120])
else:
    demo = client.post("/api/demo/load")
    check("demo reload 200", demo.status_code == 200, demo.text[:120])
demo_body = demo.json()
check("demo label synthetic", demo_body.get("label") == "SYNTHETIC DEMO DATA")

analysis = client.post(
    "/api/analyze",
    json={
        "baseline_month": None,
        "current_month": None,
        "statuses": ["delivered"],
        "category": "all",
        "state": "all",
    },
)
out = analysis.json()
comp = out["comparison"]
check("analyze 200 + comparison", analysis.status_code == 200 and comp is not None)
check("default months 2025-04 -> 2025-05", comp["baseline_month"] == "2025-04" and comp["current_month"] == "2025-05")
check("complete months exclude 2025-06", "2025-06" not in out["complete_months"] and out["months"][-1]["month"] == "2025-06")
june = out["months"][-1]
check("June incomplete and growth suppressed", june["complete"] is False and june["growth_pct"] is None)
check("decomposition reconciles", comp["reconciles"] is True, f"vol+ticket={comp['volume_effect'] + comp['ticket_effect']} delta={comp['delta_gmv']}")
check(
    "category deltas reconcile to delta GMV",
    abs(sum(r["delta"] for r in comp["categories"]) - comp["delta_gmv"]) < 0.05,
    f"sum={sum(r['delta'] for r in comp['categories']):.2f}",
)
check(
    "region deltas reconcile to delta GMV",
    abs(sum(r["delta"] for r in comp["regions"]) - comp["delta_gmv"]) < 0.05,
    f"sum={sum(r['delta'] for r in comp['regions']):.2f}",
)
check("shipping separate from GMV", comp["current_shipping"] > 0 and comp["current_gmv"] == round(81089.8, 2), f"gmv={comp['current_gmv']} ship={comp['current_shipping']}")

# strict month handling through the API
strict = client.post(
    "/api/analyze",
    json={"baseline_month": "2025-04", "current_month": "2025-06", "statuses": ["delivered"]},
).json()
check("explicit incomplete month rejected, no fallback", strict["comparison"] is None and "2025-06" in (strict["error"] or ""), strict["error"] or "")
check("incomplete flags set", strict["current_incomplete"] is True and strict["baseline_incomplete"] is False)
unknown = client.post("/api/analyze", json={"current_month": "2099-01", "statuses": ["delivered"]}).json()
check("unknown month rejected", unknown["comparison"] is None and "not present" in (unknown["error"] or ""))
same = client.post("/api/analyze", json={"baseline_month": "2025-04", "current_month": "2025-04", "statuses": ["delivered"]}).json()
check("same months rejected", same["comparison"] is None and "different" in (same["error"] or ""))

# filters / slices / months endpoints
for endpoint in ("/api/dataset", "/api/months", "/api/quality", "/api/imports"):
    r = client.get(endpoint)
    check(f"GET {endpoint} 200", r.status_code == 200, r.text[:100])
cats = client.get("/api/categories", params={"state": "all", "statuses": "delivered"})
regs = client.get("/api/regions", params={"category": "all", "statuses": "delivered"})
check("GET /api/categories 200", cats.status_code == 200 and "categories" in cats.json())
check("GET /api/regions 200", regs.status_code == 200 and "regions" in regs.json())

# ---- exports ----
report = client.get("/api/export/report.md")
check("report.md 200 + content", report.status_code == 200 and "Baseline month: 2025-04" in report.text and "reconciles: True" in report.text)
bundle = client.get("/api/export/bundle")
check("bundle 200 JSON", bundle.status_code == 200 and bundle.json()["analysis"]["comparison"]["reconciles"] is True)
contrib = client.get("/api/export/analysis.csv")
check("analysis.csv 200", contrib.status_code == 200 and "category,electronics" in contrib.text)
qcsv = client.get("/api/export/quality")
check("quality CSV 200", qcsv.status_code == 200 and "code,severity,count,detail" in qcsv.text)

# ---- explain ----
explain = client.post(
    "/api/explain",
    json={"question": "Why did revenue drop?", "baseline_month": "2025-04", "current_month": "2025-05", "statuses": ["delivered"]},
)
body = explain.json()
check("explain 200 rule-based offline", explain.status_code == 200 and body["mode"] == "rule-based" and "no model called" in body["label"].lower(), body.get("label", ""))
check("explain answer quotes correct GMV delta", "$56,474" in body["answer"] or "$56,474" in " ".join(body.get("observed", [])))
no_comp = client.post(
    "/api/explain",
    json={"question": "Why?", "baseline_month": "2025-04", "current_month": "2025-06", "statuses": ["delivered"]},
).json()
check("explain without comparison skips model", no_comp["mode"] == "rule-based" and "incomplete" in (no_comp.get("note") or ""), no_comp.get("note", ""))

# ---- upload validation and security ----
orders = (SYN / "olist_orders_dataset.csv").read_bytes()
items = (SYN / "olist_order_items_dataset.csv").read_bytes()
bad_ext = client.post("/api/import", files=[("files", ("payload.exe", b"MZ test", "application/octet-stream"))])
check("upload rejects non-CSV extension", bad_ext.status_code == 400 and ".csv" in bad_ext.json().get("detail", ""), bad_ext.text[:100])
unknown_csv = client.post(
    "/api/import",
    files=[
        ("files", ("olist_orders_dataset.csv", orders, "text/csv")),
        ("files", ("olist_order_items_dataset.csv", items, "text/csv")),
        ("files", ("mystery.csv", b"foo,bar\n1,2\n", "text/csv")),
    ],
)
check("upload rejects unknown CSV clearly", unknown_csv.status_code == 400 and "mystery.csv" in unknown_csv.json().get("detail", ""), unknown_csv.text[:180])
missing_items = client.post("/api/import", files=[("files", ("olist_orders_dataset.csv", orders, "text/csv"))])
check("upload requires items file", missing_items.status_code == 400 and "order_items" in missing_items.json().get("detail", ""), missing_items.text[:140])
missing_field = client.post("/api/import")
check("missing multipart field is 422 array", missing_field.status_code == 422 and isinstance(missing_field.json().get("detail"), list))

# supplementary file is preserved and warned, traversal name stays inside uploads
uploads_before = {p.name for p in (ROOT / "backend" / "data" / "uploads").iterdir()} if (ROOT / "backend" / "data" / "uploads").exists() else set()
reviews = b"review_id,order_id,review_score\nr1,o1,5\n"
payload = [
    ("files", ("../../olist_orders_dataset.csv", orders, "text/csv")),
    ("files", ("sub/olist_order_items_dataset.csv", items, "text/csv")),
    ("files", ("olist_order_reviews_dataset.csv", reviews, "text/csv")),
]
uploaded = client.post("/api/import", files=payload)
upload_body = uploaded.json()
uploaded_ok = (
    uploaded.status_code == 200
    and uploaded.status_code == 200
    and "olist_order_reviews_dataset.csv" in upload_body.get("unknown_files", [])
    and "unsupported_file" in {i["code"] for i in upload_body.get("issues", [])}
)
check("upload with supplementary file succeeds", uploaded_ok, uploaded.text[:160])
if uploaded.status_code == 200:
    import_id = upload_body["import_id"]
    stored = ROOT / "backend" / "data" / "uploads" / import_id
    check("traversal filename reduced to base name inside upload dir", (stored / "olist_orders_dataset.csv").exists() and not (ROOT / "backend" / "data" / "olist_orders_dataset.csv").exists())
    check("original bytes preserved exactly", (stored / "olist_orders_dataset.csv").read_bytes() == orders and (stored / "olist_order_reviews_dataset.csv").read_bytes() == reviews)
    check("checksum matches original", any(f["sha256"] == hashlib.sha256(orders).hexdigest() for f in upload_body.get("file_details", [])))
    check("upload is active", upload_body.get("active") is True)
    # switch back to synthetic demo for later UI checks
    demo2 = client.post("/api/demo/load")
    check("restore demo after upload", demo2.status_code == 200 and demo2.json()["label"] == "SYNTHETIC DEMO DATA")

# failed import leaves no new upload directory
uploads_before = {p.name for p in (ROOT / "backend" / "data" / "uploads").iterdir()} if (ROOT / "backend" / "data" / "uploads").exists() else set()
broken = client.post(
    "/api/import",
    files=[
        ("files", ("olist_orders_dataset.csv", csv_bytes(["order_id", "customer_id", "order_status", "order_purchase_timestamp"], [["o1", "c1", "delivered", "2025-01-15 10:00:00"]]), "text/csv")),
    ],
)
uploads_after = {p.name for p in (ROOT / "backend" / "data" / "uploads").iterdir()}
check("failed import cleans up upload directory", broken.status_code == 400 and uploads_after == uploads_before)

# no internal exception leakage
half = client.post(
    "/api/import",
    files=[
        ("files", ("olist_orders_dataset.csv", csv_bytes(["order_id", "customer_id", "order_status", "order_purchase_timestamp"], [["o1", "c1", "delivered", "2025-01-15 10:00:00"]]), "text/csv")),
        ("files", ("olist_order_items_dataset.csv", b"order_id,order_item_id,product_id,price,freight_value\no1,1,p1,abc,0\n", "text/csv")),
    ],
)
check("malformed numeric rows are handled without 500", half.status_code in (200, 400), half.text[:120])
# Leave the synthetic demo active for the browser QA and for a clean hand-off.
restore = client.post("/api/demo/load")
check("demo restored after malformed upload", restore.status_code == 200 and restore.json().get("label") == "SYNTHETIC DEMO DATA", restore.text[:100])

# CORS restricted
origin_ok = client.get("/api/health", headers={"Origin": "http://127.0.0.1:8080"})
origin_bad = client.get("/api/health", headers={"Origin": "https://evil.example"})
check("CORS allows localhost origin", origin_ok.headers.get("access-control-allow-origin") == "http://127.0.0.1:8080")
check("CORS blocks foreign origin", origin_bad.headers.get("access-control-allow-origin") is None)

# ---- web dev server proxy ----
web = httpx.get(WEB + "/", timeout=30)
check("dev web 200", web.status_code == 200 and "Revenue Drop Investigator" in web.text)
proxy_health = httpx.get(WEB + "/api/health", timeout=30)
check("dev web proxies /api/health", proxy_health.status_code == 200 and proxy_health.json().get("ok") is True)

failed = [c for c in checks if not c[1]]
print(f"\nSUMMARY: {len(checks) - len(failed)} passed, {len(failed)} failed")
if failed:
    for name, _, detail in failed:
        print("  FAILED:", name, detail)
    sys.exit(1)
