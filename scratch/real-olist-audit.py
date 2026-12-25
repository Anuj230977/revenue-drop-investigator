"""Independent raw-CSV audit of the real Olist dataset (read-only).

Computes row counts, nulls, duplicates, relationships, monthly GMV/orders/AOV,
category and state contributions, payment reconciliation and month completeness
directly with pandas, without using the application's importer.

Usage:
    python scratch/real-olist-audit.py [DATA_DIR]
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ARCHIVE = Path(r"D:\Opencode\ai project\ai powered revenue invest\archive")

FILES = {
    "orders": "olist_orders_dataset.csv",
    "items": "olist_order_items_dataset.csv",
    "payments": "olist_order_payments_dataset.csv",
    "customers": "olist_customers_dataset.csv",
    "products": "olist_products_dataset.csv",
    "translation": "product_category_name_translation.csv",
}


def read(name: str) -> pd.DataFrame:
    return pd.read_csv(ARCHIVE / FILES[name], encoding="utf-8", dtype=str, keep_default_na=False)


def main() -> None:
    out: dict = {}
    raw = {k: read(k) for k in FILES}

    # ---- raw inventory ----
    out["raw_rows"] = {k: int(len(v)) for k, v in raw.items()}
    out["raw_cols"] = {k: list(v.columns) for k, v in raw.items()}
    out["empty_strings"] = {
        k: {c: int((v[c].str.strip() == "").sum()) for c in v.columns if (v[c].str.strip() == "").any()}
        for k, v in raw.items()
    }
    out["exact_duplicate_rows"] = {k: int(v.duplicated().sum()) for k, v in raw.items()}

    orders = raw["orders"].copy()
    orders["purchase_ts"] = pd.to_datetime(orders["order_purchase_timestamp"], errors="coerce")
    orders["status"] = orders["order_status"].str.strip().str.lower()
    out["orders_bad_ts"] = int(orders["purchase_ts"].isna().sum())
    out["orders_empty_id"] = int((orders["order_id"].str.strip() == "").sum())
    out["order_id_dup_rows"] = int(orders["order_id"].duplicated().sum())
    out["orders_date_min"] = str(orders["purchase_ts"].min())
    out["orders_date_max"] = str(orders["purchase_ts"].max())
    out["status_counts"] = orders["status"].value_counts().to_dict()

    items = raw["items"].copy()
    items["price_num"] = pd.to_numeric(items["price"], errors="coerce")
    items["freight_num"] = pd.to_numeric(items["freight_value"], errors="coerce")
    out["items_bad_price"] = int(items["price_num"].isna().sum())
    out["items_nonpositive_price"] = int((items["price_num"] <= 0).sum())
    out["items_bad_freight"] = int(items["freight_num"].isna().sum())
    out["items_negative_freight"] = int((items["freight_num"] < 0).sum())
    out["items_empty_order"] = int((items["order_id"].str.strip() == "").sum())
    out["items_empty_product"] = int((items["product_id"].str.strip() == "").sum())
    out["items_empty_item_id"] = int((items["order_item_id"].str.strip() == "").sum())
    out["items_key_dups"] = int(items.duplicated(subset=["order_id", "order_item_id"]).sum())

    payments = raw["payments"].copy()
    payments["value_num"] = pd.to_numeric(payments["payment_value"], errors="coerce")
    out["payments_bad_value"] = int(payments["value_num"].isna().sum())
    out["payments_key_dups"] = int(payments.duplicated(subset=["order_id", "payment_sequential"]).sum())
    out["payment_types"] = payments["payment_type"].value_counts().to_dict()

    customers = raw["customers"].copy()
    customers["state"] = customers["customer_state"].str.strip().str.upper()
    out["customers_id_dups"] = int(customers["customer_id"].duplicated().sum())
    out["customers_empty_id"] = int((customers["customer_id"].str.strip() == "").sum())
    out["customers_empty_state"] = int((customers["state"] == "").sum())

    products = raw["products"].copy()
    out["products_id_dups"] = int(products["product_id"].duplicated().sum())
    out["products_empty_id"] = int((products["product_id"].str.strip() == "").sum())
    out["products_empty_category"] = int((products["product_category_name"].str.strip() == "").sum())

    trans = raw["translation"].copy()
    out["translation_cat_dups"] = int(trans["product_category_name"].duplicated().sum())
    out["translation_empty"] = int(
        ((trans["product_category_name"].str.strip() == "") | (trans["product_category_name_english"].str.strip() == "")).sum()
    )

    # ---- relationships ----
    valid_orders = orders[(orders["order_id"].str.strip() != "") & orders["purchase_ts"].notna()]
    order_ids = set(valid_orders["order_id"].str.strip())
    item_order_ids = set(items["order_id"].str.strip())
    out["item_orders_not_in_valid_orders"] = int(len(item_order_ids - order_ids))
    out["item_rows_orphan"] = int((~items["order_id"].str.strip().isin(order_ids)).sum())
    out["valid_orders_without_items"] = int(len(order_ids - item_order_ids))
    out["payment_orders_not_in_valid_orders"] = int(len(set(payments["order_id"].str.strip()) - order_ids))
    out["payment_rows_orphan"] = int((~payments["order_id"].str.strip().isin(order_ids)).sum())
    out["valid_orders_without_payments"] = int(len(order_ids - set(payments["order_id"].str.strip())))
    out["orders_customer_not_in_customers"] = int(
        (~valid_orders["customer_id"].str.strip().isin(set(customers["customer_id"].str.strip()))).sum()
    )
    out["item_products_not_in_products"] = int(
        len(set(items["product_id"].str.strip()) - set(products["product_id"].str.strip()))
    )
    out["item_rows_unknown_product"] = int(
        (~items["product_id"].str.strip().isin(set(products["product_id"].str.strip()))).sum()
    )
    product_cats = set(products["product_category_name"].str.strip()) - {""}
    trans_cats = set(trans["product_category_name"].str.strip())
    out["categories_without_translation"] = sorted(product_cats - trans_cats)
    out["translation_categories_unused"] = sorted(trans_cats - product_cats)

    # ---- canonical metric pipeline (equivalent definitions) ----
    # Dedupe orders: earliest purchase_ts then file order
    orders["_row"] = np.arange(len(orders))
    vo = orders[(orders["order_id"].str.strip() != "") & orders["purchase_ts"].notna()].copy()
    vo["order_id"] = vo["order_id"].str.strip()
    vo["customer_id"] = vo["customer_id"].str.strip()
    od = vo.sort_values(["purchase_ts", "_row"]).drop_duplicates("order_id", keep="first")
    od["month"] = od["purchase_ts"].dt.strftime("%Y-%m")

    it = items.copy()
    it["order_id"] = it["order_id"].str.strip()
    it["order_item_id"] = it["order_item_id"].str.strip()
    it["product_id"] = it["product_id"].str.strip()
    it = it[(it["order_id"] != "") & it["price_num"].notna() & (it["price_num"] > 0)]
    it = it[~it["order_id"].isin(set())]
    it["_row"] = np.arange(len(it))
    it["_rn"] = np.where(
        it["order_item_id"] == "",
        it.groupby(["order_id", "product_id", "price_num", "freight_num"], dropna=False).cumcount() + 1,
        it.groupby(["order_id", "order_item_id"]).cumcount() + 1,
    )
    it = it[it["_rn"] == 1]
    it = it[it["order_id"].isin(order_ids)]

    joined = it.merge(
        od[["order_id", "status", "month", "customer_id"]], on="order_id", how="left"
    )
    delivered = joined[joined["status"] == "delivered"].copy()

    monthly = (
        delivered.groupby("month")
        .agg(gmv=("price_num", "sum"), shipping=("freight_num", "sum"), orders=("order_id", "nunique"))
        .reset_index()
    )
    monthly["aov"] = monthly["gmv"] / monthly["orders"]
    out["months"] = [
        {
            "month": r.month,
            "gmv": round(float(r.gmv), 2),
            "shipping": round(float(r.shipping), 2),
            "orders": int(r.orders),
            "aov": round(float(r.aov), 2),
        }
        for r in monthly.itertuples()
    ]

    # completeness: last day of month vs global max purchase date (all statuses, valid orders)
    global_max = vo["purchase_ts"].max()
    comp = []
    for _, r in monthly.iterrows():
        period = pd.Period(r["month"], freq="M")
        observed = od[od["month"] == r["month"]]["purchase_ts"].max()
        comp.append(
            {
                "month": r["month"],
                "observed_last_day": str(observed),
                "month_end": str(period.end_time.normalize()),
                "complete": bool(observed.normalize() >= period.end_time.normalize()),
                "global_max_purchase": str(global_max),
            }
        )
    out["completeness"] = comp

    # Context: full monthly metrics for all statuses / delivered-only counts to
    # compare against the old screenshot numbers.
    all_orders = joined.copy()
    all_monthly = (
        all_orders.groupby("month")
        .agg(gmv=("price_num", "sum"), orders=("order_id", "nunique"))
        .reset_index()
    )
    out["all_status_monthly"] = {
        r.month: {"gmv": round(float(r.gmv), 2), "orders": int(r.orders)}
        for r in all_monthly.itertuples()
        if r.month >= "2018-01"
    }

    # Category + state contributions for every consecutive complete pair of months.
    prod = products.copy()
    prod["product_id"] = prod["product_id"].str.strip()
    prod["category"] = prod["product_category_name"].str.strip().replace("", np.nan)
    prod = prod.drop_duplicates("product_id", keep="first")
    tr = trans.copy()
    tr["product_category_name"] = tr["product_category_name"].str.strip()
    tr["product_category_name_english"] = tr["product_category_name_english"].str.strip()
    tr = tr[(tr["product_category_name"] != "") & (tr["product_category_name_english"] != "")]
    tr = tr.drop_duplicates("product_category_name", keep="first")
    prod = prod.merge(
        tr, left_on="category", right_on="product_category_name", how="left"
    )
    prod["key"] = prod["product_category_name_english"].fillna(prod["category"]).fillna("unassigned")

    cust = customers.copy()
    cust["customer_id"] = cust["customer_id"].str.strip()
    cust["state"] = cust["state"].replace("", np.nan)
    cust = cust.drop_duplicates("customer_id", keep="first")

    d2 = delivered.merge(prod[["product_id", "key"]], on="product_id", how="left")
    d2["key"] = d2["key"].fillna("unassigned")
    d2 = d2.merge(cust[["customer_id", "state"]], on="customer_id", how="left")
    d2["state"] = d2["state"].fillna("UNASSIGNED")

    complete_months = [c["month"] for c in comp if c["complete"]]
    pairs = []
    for i in range(1, len(comp)):
        if comp[i - 1]["complete"] and comp[i]["complete"]:
            pairs.append((comp[i - 1]["month"], comp[i]["month"]))
    out["complete_months"] = complete_months
    out["complete_pairs"] = pairs

    pair_details = {}
    for b, c in pairs:
        db = d2[d2["month"] == b].groupby("key")["price_num"].sum()
        dc = d2[d2["month"] == c].groupby("key")["price_num"].sum()
        cats = pd.concat([db.rename("b"), dc.rename("c")], axis=1).fillna(0.0)
        cats["delta"] = cats["c"] - cats["b"]
        cats = cats.sort_values("delta")
        sb = d2[d2["month"] == b].groupby("state")["price_num"].sum()
        sc = d2[d2["month"] == c].groupby("state")["price_num"].sum()
        states = pd.concat([sb.rename("b"), sc.rename("c")], axis=1).fillna(0.0)
        states["delta"] = states["c"] - states["b"]
        states = states.sort_values("delta")

        # payments on included orders (delivered, deduped orders, valid items)
        incl_orders = set(d2[d2["month"].isin([b, c])]["order_id"])
        p = payments.copy()
        p["order_id"] = p["order_id"].str.strip()
        p["payment_sequential"] = p["payment_sequential"].str.strip()
        p["_row"] = np.arange(len(p))
        p = p[p["value_num"].notna() & (p["value_num"] >= 0)]
        p["_rn"] = np.where(
            p["payment_sequential"] == "",
            p.groupby(["order_id", "payment_type", "value_num"], dropna=False).cumcount() + 1,
            p.groupby(["order_id", "payment_sequential"]).cumcount() + 1,
        )
        p = p[p["_rn"] == 1]
        pp = p[p["order_id"].isin(incl_orders)].merge(
            od[["order_id", "month"]], on="order_id", how="left"
        )
        pay_month = pp.groupby("month")["value_num"].sum().to_dict()

        pair_details[f"{b}->{c}"] = {
            "baseline_gmv": round(float(cats["b"].sum()), 2),
            "current_gmv": round(float(cats["c"].sum()), 2),
            "delta": round(float(cats["delta"].sum()), 2),
            "n_categories": int(len(cats)),
            "top_negative_categories": [
                {"key": str(k), "b": round(float(r.b), 2), "c": round(float(r.c), 2), "delta": round(float(r.delta), 2)}
                for k, r in list(cats.head(5).iterrows())
            ],
            "top_positive_categories": [
                {"key": str(k), "b": round(float(r.b), 2), "c": round(float(r.c), 2), "delta": round(float(r.delta), 2)}
                for k, r in list(cats.tail(5).iloc[::-1].iterrows())
            ],
            "n_states": int(len(states)),
            "top_negative_states": [
                {"key": str(k), "b": round(float(r.b), 2), "c": round(float(r.c), 2), "delta": round(float(r.delta), 2)}
                for k, r in list(states.head(5).iterrows())
            ],
            "top_positive_states": [
                {"key": str(k), "b": round(float(r.b), 2), "c": round(float(r.c), 2), "delta": round(float(r.delta), 2)}
                for k, r in list(states.tail(3).iloc[::-1].iterrows())
            ],
            "payments_on_included_orders": round(
                float(pay_month.get(b, 0.0) + pay_month.get(c, 0.0)), 2
            ),
            "payments_baseline": round(float(pay_month.get(b, 0.0)), 2),
            "payments_current": round(float(pay_month.get(c, 0.0)), 2),
            "unassigned_category_gmv_b": round(float(cats["b"].get("unassigned", 0.0)), 2),
            "unassigned_state_gmv_b": round(float(states["b"].get("UNASSIGNED", 0.0)), 2),
        }
    out["pairs"] = pair_details

    # Single-month summary (delivered) for August 2018 paid orders reconciliation.
    target_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    if target_dir is not None:
        (target_dir / "raw-audit.json").parent.mkdir(parents=True, exist_ok=True)
        (target_dir / "raw-audit.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
