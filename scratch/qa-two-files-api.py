"""Focused QA for the 2-file (orders + items) import from the old screenshots.

Runs against the live server (DATA_DIR=scratch/real-olist-data). Uploads the
two real CSVs (read-only from the archive), verifies the fixed behaviors:
unassigned (never nan) categories/regions, payments reconciliation marked
unavailable instead of $0 / a huge negative gap, report with active filters.
Re-activates the six-file import afterwards.
"""

from __future__ import annotations

import sys
from pathlib import Path

import httpx

API = "http://127.0.0.1:8000"
SIX_IMPORT = "123185f783dd"
ARCHIVE = Path(r"D:\Opencode\ai project\ai powered revenue invest\archive")
client = httpx.Client(base_url=API, timeout=300.0)
checks: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    checks.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f" :: {detail}" if detail else ""), flush=True)


orders = (ARCHIVE / "olist_orders_dataset.csv").read_bytes()
items = (ARCHIVE / "olist_order_items_dataset.csv").read_bytes()
res = client.post(
    "/api/import",
    files=[
        ("files", ("olist_orders_dataset.csv", orders, "text/csv")),
        ("files", ("olist_order_items_dataset.csv", items, "text/csv")),
    ],
)
body = res.json()
check("two-file import accepted", res.status_code == 200, res.text[:160])
codes = {i["code"] for i in body.get("issues", [])}
check("import flags missing_payments/customers/products", {"missing_payments", "missing_customers", "missing_products"} <= codes, str(sorted(codes)))
check("import active and two files only", body.get("active") is True and set(body.get("files", [])) == {"orders", "items"}, str(body.get("files")))

q = client.get("/api/quality").json()
s = q["summary"]
check("quality payments_available false", s.get("payments_available") is False, str(s.get("payments_available")))
check("quality payment_gap null (not a bogus negative)", s.get("payment_gap") is None, str(s.get("payment_gap")))
check("quality unassigned_categories = all items", s.get("unassigned_categories") == 112650, str(s.get("unassigned_categories")))
check("quality unassigned_states = all orders", s.get("unassigned_states") == 99441, str(s.get("unassigned_states")))

out = client.post(
    "/api/analyze",
    json={"baseline_month": None, "current_month": None, "statuses": ["delivered"], "category": "all", "state": "all"},
    timeout=120,
).json()
comp = out.get("comparison")
check("auto comparison 2018-07 -> 2018-08", comp is not None and (comp["baseline_month"], comp["current_month"]) == ("2018-07", "2018-08"), str(out.get("error")))
check("comparison payments_available false", comp.get("payments_available") is False, str(comp.get("payments_available")))
check("payment total reported as 0 with unavailable flag", comp.get("payment_total_on_included_orders") == 0.0, str(comp.get("payment_total_on_included_orders")))
cat_keys = {r["key"] for r in comp["categories"]}
reg_keys = {r["key"] for r in comp["regions"]}
check("categories roll up to unassigned only, no nan", cat_keys == {"unassigned"}, str(sorted(cat_keys)))
check("regions roll up to UNASSIGNED only", reg_keys == {"UNASSIGNED"}, str(sorted(reg_keys)))
check("GMV still exact (867953.46 -> 838576.64)", comp["baseline_gmv"] == 867953.46 and comp["current_gmv"] == 838576.64, str((comp["baseline_gmv"], comp["current_gmv"])))

report = client.get("/api/export/report.md").text
check("report has active filters line", "Active filters: order status = delivered; category = all; state = all" in report)
check("report says no payments file was imported", "No payments file was imported" in report)
check("report never shows Payments on included orders: $0.00", "Payments on included orders: $0.00" not in report)
check("report has no | nan | category row", "| nan |" not in report and "| unassigned |" in report)

# shipped status like the old screenshots
sh = client.post(
    "/api/analyze",
    json={"baseline_month": "2018-07", "current_month": "2018-08", "statuses": ["shipped"], "category": "all", "state": "all"},
    timeout=120,
).json()["comparison"]
check("shipped 2018-07 -> 2018-08 matches old screenshot numbers", sh is not None and (sh["baseline_gmv"], sh["current_gmv"], sh["baseline_orders"], sh["current_orders"]) == (6698.58, 7576.66, 60, 47), str(sh))

# restore the six-file import for the UI pass
back = client.post(f"/api/imports/{SIX_IMPORT}/activate")
check("six-file import re-activated", back.status_code == 200 and back.json().get("active_import_id") == SIX_IMPORT, back.text[:120])

failed = [c for c in checks if not c[1]]
print(f"\nSUMMARY: {len(checks) - len(failed)} passed, {len(failed)} failed")
if failed:
    for name, _, detail in failed:
        print("  FAILED:", name, detail)
    sys.exit(1)
