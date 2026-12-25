"""Reproduce the 2-file (orders + items only) scenario from the old screenshots
against the current code, in an isolated DATA_DIR."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = Path(r"D:\Opencode\ai project\ai powered revenue invest\archive")
DATA = ROOT / "scratch" / "real-olist-two-files"
DATA.mkdir(parents=True, exist_ok=True)
os.environ["DATA_DIR"] = str(DATA)
os.environ["GEMINI_API_KEY"] = ""
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "backend"))

from app import analytics, importer, main as api  # noqa: E402

db = DATA / "analytics.duckdb"
for suffix in ("", ".wal"):
    f = Path(str(db) + suffix)
    if f.exists():
        f.unlink()

saved = [
    ("olist_orders_dataset.csv", ARCHIVE / "olist_orders_dataset.csv"),
    ("olist_order_items_dataset.csv", ARCHIVE / "olist_order_items_dataset.csv"),
]
res = importer.ingest_files(saved, "UPLOADED CSV")
print("files:", res["files"], "issues:", [i["code"] for i in res["issues"]])
q = importer.quality(res["import_id"])
print("quality summary:", json.dumps(q["summary"], indent=2))
out = analytics.analyze(res["import_id"], None, None, ["delivered"])
comp = out["comparison"]
print("default comparison:", comp["baseline_month"], "->", comp["current_month"])
print("gmv:", comp["baseline_gmv"], comp["current_gmv"])
print("categories:", comp["categories"])
print("regions:", comp["regions"])
print("payment_total:", comp["payment_total_on_included_orders"])
print("error:", out["error"])
# months / completeness
print("complete_months:", out["complete_months"])
for m in out["months"][:5]:
    print(m)
report = api.build_markdown_report(out, q)
print("=== report (first 60 lines) ===")
print("\n".join(report.splitlines()[:60]))
# shipped status like the old screenshots
shipped = analytics.analyze(res["import_id"], "2018-07", "2018-08", ["shipped"])
sc = shipped["comparison"]
print("shipped 2018-07->08:", {k: sc[k] for k in ["baseline_gmv", "current_gmv", "baseline_orders", "current_orders", "payment_total_on_included_orders"]})
print("shipped categories:", sc["categories"])
print("shipped regions:", sc["regions"])
# status with no data
for st in ["approved", "unavailable", "processing"]:
    r = analytics.analyze(res["import_id"], None, None, [st])
    print(st, "complete_months:", r["complete_months"], "error:", r["error"], "months:", [(m["month"], m["orders"], m["complete"]) for m in r["months"]])
