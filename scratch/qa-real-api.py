"""HTTP QA against the running local API/web server using the isolated
real-Olist DATA_DIR (scratch/real-olist-data).

Requires the server started with DATA_DIR=scratch/real-olist-data. The script
activates the canonical six-file import (123185f783dd), checks every endpoint
against expectations derived independently from the raw CSVs (scratch/raw-audit
+ backend/tests/test_hardening.py), then leaves the six-file import active.
"""

from __future__ import annotations

import json
import sys

import httpx

API = "http://127.0.0.1:8000"
WEB = "http://127.0.0.1:8080"
SIX_IMPORT = "123185f783dd"
client = httpx.Client(base_url=API, timeout=120.0)
checks: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    checks.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f" :: {detail}" if detail else ""), flush=True)


def analyze(**body):
    payload = {
        "baseline_month": None,
        "current_month": None,
        "statuses": ["delivered"],
        "category": "all",
        "state": "all",
    }
    payload.update(body)
    return client.post("/api/analyze", json=payload)


# ---- imports / activation ----
imports = client.get("/api/imports").json()
by_id = {row["import_id"]: row for row in imports["imports"]}
check("six-file import exists in isolated DB", SIX_IMPORT in by_id, str(list(by_id)))
activate = client.post(f"/api/imports/{SIX_IMPORT}/activate")
check("activate six-file import 200", activate.status_code == 200, activate.text[:120])
health = client.get("/api/health").json()
check("health shows six-file active", health.get("import_id") == SIX_IMPORT, json.dumps(health))
check(
    "counts equal raw rows",
    health.get("counts") == {"orders": 99441, "items": 112650},
    json.dumps(health.get("counts")),
)

dataset = client.get("/api/dataset").json()
check("dataset label", dataset.get("label") == "REAL OLIST SIX FILES", dataset.get("label", ""))
check("dataset not flagged synthetic", dataset.get("synthetic") is False, str(dataset.get("synthetic")))
quality = client.get("/api/quality")
q = quality.json()
files = {row["kind"]: row for row in q.get("files", [])}
check("quality lists six files", len(files) == 6 and set(files) == {"orders", "items", "payments", "customers", "products", "translation"}, str(sorted(files)))
check(
    "file rows equal raw CSV rows",
    {k: v["rows"] for k, v in files.items()}
    == {"orders": 99441, "items": 112650, "payments": 103886, "customers": 99441, "products": 32951, "translation": 71},
    json.dumps({k: v["rows"] for k, v in files.items()}),
)

# ---- quality summary ----
s = q["summary"]
issues = {row["code"]: row["count"] for row in q["issues"]}
check("quality 200", quality.status_code == 200)
check("quality payments_available true", s.get("payments_available") is True, str(s.get("payments_available")))
check("quality issues only missing_category 610 + missing_translation 13", issues == {"missing_category": 610, "missing_translation": 13}, json.dumps(issues))
check("quality unassigned categories 1603 items", s.get("unassigned_categories") == 1603, str(s.get("unassigned_categories")))
check("quality unassigned states 0", s.get("unassigned_states") == 0, str(s.get("unassigned_states")))
check("quality payment gap numeric", isinstance(s.get("payment_gap"), (int, float)), str(s.get("payment_gap")))

# ---- default analysis (auto-selected last two complete months) ----
resp = analyze()
out = resp.json()
comp = out.get("comparison")
check("analyze default 200 + comparison", resp.status_code == 200 and comp is not None, str(out.get("error")))
check("default comparison 2018-07 -> 2018-08", (comp["baseline_month"], comp["current_month"]) == ("2018-07", "2018-08"))
check("complete months start at 2016-10 (partial 2016-09 excluded)", out["complete_months"][0] == "2016-10" and "2016-09" not in out["complete_months"], str(out["complete_months"][:3]))
months = {m["month"]: m for m in out["months"]}
check("2016-09 incomplete, no growth", months["2016-09"]["complete"] is False and months["2016-09"]["growth_pct"] is None)
check("2016-10 complete, first month has no growth", months["2016-10"]["complete"] is True and months["2016-10"]["growth_pct"] is None)
check("2016-09 GMV 134.97 / 1 order", months["2016-09"]["gmv"] == 134.97 and months["2016-09"]["orders"] == 1, str(months["2016-09"]))
# No delivered orders exist after August 2018 (Sep/Oct 2018 rows are other
# statuses), so the delivered trend legitimately ends at 2018-08.
check("delivered trend ends at 2018-08", out["months"][-1]["month"] == "2018-08", out["months"][-1]["month"])

check("baseline GMV 867953.46", comp["baseline_gmv"] == 867953.46, str(comp["baseline_gmv"]))
check("current GMV 838576.64", comp["current_gmv"] == 838576.64, str(comp["current_gmv"]))
check("delta GMV -29376.82", comp["delta_gmv"] == -29376.82, str(comp["delta_gmv"]))
check("delta pct -3.38%", abs(comp["delta_pct"] - (-29376.82 / 867953.46)) < 1e-6, str(comp["delta_pct"]))
check("orders 6159 -> 6351", (comp["baseline_orders"], comp["current_orders"]) == (6159, 6351), str((comp["baseline_orders"], comp["current_orders"])))
check("AOV 140.92 -> 132.04", comp["baseline_aov"] == 140.92 and comp["current_aov"] == 132.04, str((comp["baseline_aov"], comp["current_aov"])))
check("shipping 159853.82 -> 146915.00", comp["baseline_shipping"] == 159853.82 and comp["current_shipping"] == 146915.0, str((comp["baseline_shipping"], comp["current_shipping"])))
check("decomposition reconciles", comp["reconciles"] is True, f"vol={comp['volume_effect']} ticket={comp['ticket_effect']}")
check("payments_available true", comp.get("payments_available") is True, str(comp.get("payments_available")))
check("payments on included orders 2013318.14", comp["payment_total_on_included_orders"] == 2013318.14, str(comp["payment_total_on_included_orders"]))

cats = comp["categories"]
regs = comp["regions"]
cat_by = {row["key"]: row for row in cats}
reg_by = {row["key"]: row for row in regs}
check("69 categories, no literal nan key", len(cats) == 69 and "nan" not in cat_by and "unassigned" in cat_by, f"n={len(cats)} keys_has_nan={'nan' in cat_by}")
check("unassigned category delta -2412.95", cat_by["unassigned"]["delta"] == -2412.95 and cat_by["unassigned"]["baseline"] == 4612.0, str(cat_by["unassigned"]))
check("category delta sum matches", abs(sum(r["delta"] for r in cats) - comp["delta_gmv"]) < 0.05, f"{sum(r['delta'] for r in cats):.2f}")
check("worst category watches_gifts -25397.73", min(cats, key=lambda r: r["delta"])["key"] == "watches_gifts" and cat_by["watches_gifts"]["delta"] == -25397.73, str(min(cats, key=lambda r: r["delta"])))
check("best category health_beauty +15866.79", max(cats, key=lambda r: r["delta"])["key"] == "health_beauty" and cat_by["health_beauty"]["delta"] == 15866.79, str(max(cats, key=lambda r: r["delta"])))
check("27 states", len(regs) == 27, str(len(regs)))
check("state delta sum matches", abs(sum(r["delta"] for r in regs) - comp["delta_gmv"]) < 0.05, f"{sum(r['delta'] for r in regs):.2f}")
check("worst state BA -20755.16", min(regs, key=lambda r: r["delta"])["key"] == "BA" and reg_by["BA"]["delta"] == -20755.16, str(min(regs, key=lambda r: r["delta"])))
check("best state SP +66086.46", max(regs, key=lambda r: r["delta"])["key"] == "SP" and reg_by["SP"]["delta"] == 66086.46, str(max(regs, key=lambda r: r["delta"])))

# ---- strict explicit month handling ----
early = analyze(baseline_month="2016-09", current_month="2016-10").json()
check("explicit partial 2016-09 rejected without fallback", early["comparison"] is None and "2016-09" in (early["error"] or "") and "does not cover" in (early["error"] or ""), early.get("error") or "")
check("partial-month flags", early.get("baseline_incomplete") is True and early.get("current_incomplete") is False, str((early.get("baseline_incomplete"), early.get("current_incomplete"))))
unknown = analyze(current_month="2099-01").json()
check("unknown month rejected", unknown["comparison"] is None and "not present" in (unknown["error"] or ""), unknown.get("error") or "")
same = analyze(baseline_month="2018-07", current_month="2018-07").json()
check("same months rejected", same["comparison"] is None and "different" in (same["error"] or ""), same.get("error") or "")
empty = analyze(category="does_not_exist").json()
check("empty filter slice gives clear error, not silent fallback", empty["comparison"] is None and (empty.get("error") or ""), empty.get("error") or "")
# 2016-11 has no orders at all, but 2016-10 and 2016-12 are both complete
# months, so comparing across the gap is valid (growth is a different matter).
nov = analyze(baseline_month="2016-10", current_month="2016-12", statuses=["delivered"]).json()
nc = nov.get("comparison")
check("comparison across empty 2016-11 gap is allowed", nc is not None and (nc["baseline_month"], nc["current_month"]) == ("2016-10", "2016-12") and nc["baseline_gmv"] == 40325.11 and nc["current_gmv"] == 10.9, str(nov.get("error") or (nc or {})))

# explicit valid pair
explicit = analyze(baseline_month="2018-06", current_month="2018-07").json()
ec = explicit["comparison"]
check("explicit valid 2018-06 -> 2018-07", ec is not None and (ec["baseline_month"], ec["current_month"]) == ("2018-06", "2018-07") and ec["baseline_gmv"] == 856077.86 and ec["current_gmv"] == 867953.46, str((ec or {}).get("baseline_gmv")))

# ---- filters with auto months (the frontend sends null months in auto mode) ----
sp = analyze(state="SP").json()
sc = sp["comparison"]
check("state SP auto comparison present", sc is not None and (sc["baseline_month"], sc["current_month"]) == ("2018-07", "2018-08"), str(sp.get("error")))
check("state SP slice keeps totals reconciled", sc is not None and abs(sum(r["delta"] for r in sc["regions"]) - sc["delta_gmv"]) < 0.05 and sc["baseline_gmv"] == 321647.25 and sc["current_gmv"] == 387733.71, str((sc or {}).get("baseline_gmv")))
hb = analyze(category="health_beauty").json()
hc = hb["comparison"]
check("category health_beauty auto comparison present", hc is not None and hc["baseline_gmv"] == 103524.22 and hc["current_gmv"] == 119391.01, str((hc or {}).get("baseline_gmv")))
check("category filter covers only that category", hc is not None and {r["key"] for r in hc["categories"]} == {"health_beauty"}, str(sorted({r["key"] for r in hc["categories"]})) if hc else "")
combo = analyze(state="SP", category="health_beauty").json()
check("state+category combo has comparison", combo["comparison"] is not None, str(combo.get("error")))

# status variations: shipped like the old screenshots; a status with no data
shipped = analyze(baseline_month="2018-07", current_month="2018-08", statuses=["shipped"])
sh = shipped.json()["comparison"]
check("shipped 2018-07 -> 2018-08", sh is not None and (sh["baseline_gmv"], sh["current_gmv"], sh["baseline_orders"], sh["current_orders"]) == (6698.58, 7576.66, 60, 47), str((sh or {}).get("baseline_gmv")))
shipped_auto = analyze(statuses=["shipped"]).json()["comparison"]
check("shipped auto months are complete months (not 2018-09/10)", shipped_auto is not None and shipped_auto["current_month"] <= "2018-08", str((shipped_auto or {}).get("baseline_month")))
# Only 6 of the 609 unavailable orders have items, all in 2016-10, so the
# unavailable trend really has just one complete month.
unavail = analyze(statuses=["unavailable"]).json()
check("status unavailable: only one complete month, clear error", unavail["comparison"] is None and "Only one complete month" in (unavail.get("error") or ""), unavail.get("error") or "")
# Both approved orders (2017-02 and 2017-04) have items and live in complete
# months, so auto-selection legitimately picks them.
approved = analyze(statuses=["approved"]).json()
ac = approved.get("comparison")
check("status approved: auto comparison 2017-02 -> 2017-04", ac is not None and (ac["baseline_month"], ac["current_month"]) == ("2017-02", "2017-04") and ac["baseline_gmv"] == 39.7 and ac["current_gmv"] == 169.9, str(approved.get("error") or (ac or {})))

# ---- endpoints ----
for endpoint in ("/api/dataset", "/api/months", "/api/quality", "/api/imports"):
    r = client.get(endpoint)
    check(f"GET {endpoint} 200", r.status_code == 200, r.text[:80])
cats_ep = client.get("/api/categories", params={"state": "all", "statuses": "delivered"})
regs_ep = client.get("/api/regions", params={"category": "all", "statuses": "delivered"})
check("GET /api/categories 200", cats_ep.status_code == 200 and "categories" in cats_ep.json(), cats_ep.text[:80])
check("GET /api/regions 200", regs_ep.status_code == 200 and "regions" in regs_ep.json(), regs_ep.text[:80])

# ---- exports (default comparison active from the last analyze call) ----
analyze()
report = client.get("/api/export/report.md")
check("report.md 200", report.status_code == 200, report.text[:80])
check("report has active filters", "Active filters: order status = delivered; category = all; state = all" in report.text)
check("report has baseline/current 2018-07/2018-08", "Baseline month: 2018-07" in report.text and "Comparison month: 2018-08" in report.text)
check("report reconciles + payment table", "reconciles: True" in report.text and "Payments on included orders: $2,013,318.14" in report.text)
check("report mentions both benchmark movers", "watches_gifts" in report.text and "health_beauty" in report.text and "BA" in report.text and "SP" in report.text)
bundle = client.get("/api/export/bundle")
check("bundle 200 + reconciles + payments_available", bundle.status_code == 200 and bundle.json()["analysis"]["comparison"]["reconciles"] is True and bundle.json()["analysis"]["comparison"]["payments_available"] is True)
contrib = client.get("/api/export/analysis.csv")
check("analysis.csv 200 + real categories", contrib.status_code == 200 and "category,watches_gifts" in contrib.text and "category,health_beauty" in contrib.text and "nan" not in contrib.text.split("\n")[0:2], contrib.text[:120].replace("\n", " | "))
qcsv = client.get("/api/export/quality")
check("quality CSV 200", qcsv.status_code == 200 and "code,severity,count,detail" in qcsv.text)

# ---- explain (rule-based offline) ----
for question in (
    "Why did revenue drop compared with the previous month?",
    "Which product categories contributed most to the decline?",
    "Which states drove the change in GMV?",
    "Was the change driven by fewer orders or a lower average order value?",
):
    ex = client.post(
        "/api/explain",
        json={"question": question, "statuses": ["delivered"], "category": "all", "state": "all"},
    )
    body = ex.json()
    ans = " ".join([body.get("answer", ""), *body.get("observed", []), *body.get("limitations", [])])
    check(f"explain 200 rule-based: {question[:38]}", ex.status_code == 200 and body.get("mode") == "rule-based", body.get("label", ""))
    if "categories" in question:
        check("category answer names top-2 movers both directions", "Watches Gifts" in body["answer"] or "watches_gifts" in body["answer"] or "watches_gifts" in ans or "Watches Gifts" in ans, body["answer"][:300])
        check("category answer names health_beauty as positive mover", "health_beauty" in ans or "Health Beauty" in ans, body["answer"][:300])
    if "states" in question:
        check("state answer names BA negative and SP positive", ("BA" in ans and "SP" in ans), body["answer"][:300])
        check("state answer has a real negative state", "largest negative contribution" in body["answer"], body["answer"][:300])
    if "orders" in question:
        check("orders/aov answer quotes order counts", "6,159" in ans and "6,351" in ans, body["answer"][:300])
no_comp = client.post(
    "/api/explain",
    json={"question": "Why?", "baseline_month": "2016-09", "current_month": "2016-10", "statuses": ["delivered"]},
).json()
check("explain without comparison skips model", no_comp["mode"] == "rule-based" and "2016-09" in (no_comp.get("note") or ""), no_comp.get("note", ""))

# restore default state
analyze()

# ---- CORS + web proxy ----
origin_ok = client.get("/api/health", headers={"Origin": "http://127.0.0.1:8080"})
origin_bad = client.get("/api/health", headers={"Origin": "https://evil.example"})
check("CORS allows localhost origin", origin_ok.headers.get("access-control-allow-origin") == "http://127.0.0.1:8080")
check("CORS blocks foreign origin", origin_bad.headers.get("access-control-allow-origin") is None)
web = httpx.get(WEB + "/", timeout=30)
check("dev web 200", web.status_code == 200 and "Revenue Drop Investigator" in web.text)
proxy = httpx.get(WEB + "/api/health", timeout=30)
check("dev web proxies /api/health to real import", proxy.status_code == 200 and proxy.json().get("import_id") == SIX_IMPORT, proxy.text[:120])

failed = [c for c in checks if not c[1]]
print(f"\nSUMMARY: {len(checks) - len(failed)} passed, {len(failed)} failed")
if failed:
    for name, _, detail in failed:
        print("  FAILED:", name, detail)
    sys.exit(1)
