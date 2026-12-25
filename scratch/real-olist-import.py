"""Run the real application importer against the real Olist CSVs in an isolated DATA_DIR.

Read-only against the archive; writes only inside the project scratch directory.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = Path(r"D:\Opencode\ai project\ai powered revenue invest\archive")
DATA = ROOT / "scratch" / "real-olist-data"
DATA.mkdir(parents=True, exist_ok=True)
os.environ["DATA_DIR"] = str(DATA)
os.environ["GEMINI_API_KEY"] = ""
os.environ.pop("GEMINI_ALLOW_LIVE", None)
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "backend"))

from app import analytics, explain, importer  # noqa: E402

SIX = [
    "olist_orders_dataset.csv",
    "olist_order_items_dataset.csv",
    "olist_order_payments_dataset.csv",
    "olist_customers_dataset.csv",
    "olist_products_dataset.csv",
    "product_category_name_translation.csv",
]
NINE = sorted(p.name for p in ARCHIVE.glob("*.csv"))

# Fresh DB for a deterministic run: remove only the single DB file.
db = DATA / "analytics.duckdb"
for suffix in ("", ".wal"):
    f = Path(str(db) + suffix)
    if f.exists():
        f.unlink()

saved6 = [(name, ARCHIVE / name) for name in SIX]
res6 = importer.ingest_files(saved6, "REAL OLIST SIX FILES")
print("=== ingest six files ===")
print(json.dumps({k: v for k, v in res6.items() if k != "file_details"}, indent=2))

saved9 = [(name, ARCHIVE / name) for name in NINE]
res9 = importer.ingest_files(saved9, "REAL OLIST NINE FILES")
print("=== ingest nine files ===")
print(json.dumps({k: v for k, v in res9.items() if k != "file_details"}, indent=2))

out = analytics.analyze(res6["import_id"], None, None, ["delivered"])
print("=== analyze(default months) ===")
print(
    json.dumps(
        {k: v for k, v in out.items() if k not in ("definitions", "filter_options", "months")},
        indent=2,
    )[:4000]
)
print("months tail:", json.dumps(out["months"][-5:], indent=2))
print("complete_months count:", len(out["complete_months"]), out["complete_months"][:3], out["complete_months"][-3:])

out2 = analytics.analyze(res6["import_id"], "2018-07", "2018-08", ["delivered"])
comp = out2["comparison"]
print("=== analyze(2018-07 -> 2018-08) headline ===")
print(
    json.dumps(
        {k: v for k, v in comp.items() if k not in ("categories", "regions")}, indent=2
    )
)
cats = comp["categories"]
regs = comp["regions"]
print("categories:", len(cats), "sum delta:", round(sum(c["delta"] for c in cats), 2))
print("  worst:", cats[:5])
print("  best:", cats[-5:][::-1])
print("regions:", len(regs), "sum delta:", round(sum(r["delta"] for r in regs), 2))
print("  worst:", regs[:5])
print("  best:", regs[-3:][::-1])
print("category keys sample:", [c["key"] for c in cats[:20]])
print("state keys sample:", [r["key"] for r in regs[:10]])

q = importer.quality(res6["import_id"])
print("=== quality summary ===")
print(json.dumps(q["summary"], indent=2))
print("issues:", json.dumps(q["issues"], indent=2))

note = explain.rule_based("Why did revenue drop?", out2)
print("=== rule-based analyst ===")
print(note["answer"])
print("validators:", explain.validate_answer(note["answer"], out2))

# Persist key outputs for inspection.
(DATA / "importer-result.json").write_text(
    json.dumps(
        {"res6": res6, "res9": res9, "out2": out2, "quality": q, "note": note},
        indent=2,
        default=str,
    ),
    encoding="utf-8",
)
