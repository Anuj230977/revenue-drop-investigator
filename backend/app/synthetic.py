"""Deterministic synthetic Olist-shaped dataset used by the demo button.

The story: steady growth from January 2024 to April 2025, a sharp May 2025
decline concentrated in electronics and furniture in SP and RJ, and a partial
June 2025 that must never enter a month comparison.

The module also publishes the expected April/May totals so tests can assert
against values derived from the generator rather than from the analytics code.
"""

from __future__ import annotations

import calendar
import csv
from pathlib import Path

import numpy as np

CATEGORIES = [
    "electronics",
    "furniture",
    "beauty",
    "books",
    "sports",
    "fashion",
    "toys",
]
STATES = ["SP", "RJ", "MG", "RS", "PR", "BA", "SC", "PE"]
CAT_WEIGHTS = np.array([0.24, 0.18, 0.14, 0.12, 0.12, 0.11, 0.09])
STATE_WEIGHTS = np.array([0.34, 0.16, 0.12, 0.10, 0.09, 0.08, 0.06, 0.05])
PRICE_RANGE = {
    "electronics": (180, 920),
    "furniture": (90, 640),
    "beauty": (18, 120),
    "books": (15, 80),
    "sports": (35, 280),
    "fashion": (40, 260),
    "toys": (20, 140),
}
SEED = 202605


def _pick(rng: np.random.RandomState, values: list[str], weights: np.ndarray) -> str:
    return values[int(rng.choice(len(values), p=weights))]


def build_rows() -> tuple[list[dict], dict]:
    """Return (item rows, duplicate row reference). One dict per line item."""
    rng = np.random.RandomState(SEED)
    rows: list[dict] = []
    seq = 10000

    months: list[tuple[int, int, int, bool]] = []
    for year in (2024, 2025):
        last = 6 if year == 2025 else 12
        for month in range(1, last + 1):
            full = calendar.monthrange(year, month)[1]
            days = 9 if (year == 2025 and month == 6) else full
            months.append((year, month, days, year == 2025 and month == 5))

    for year, month, days, shock in months:
        trend = (year - 2024) * 12 + (month - 1)
        base = 300 + trend * 7
        count = int(round(base * (0.74 if shock else 1.0) * (days / 28.0)))
        for _ in range(count):
            category = _pick(rng, CATEGORIES, CAT_WEIGHTS)
            state = _pick(rng, STATES, STATE_WEIGHTS)
            # The planted decline: electronics/furniture orders disappear in SP/RJ.
            if shock and category in {"electronics", "furniture"} and state in {"SP", "RJ"}:
                if rng.rand() < 0.55:
                    continue
            day = int(rng.randint(1, days + 1))
            order_id = f"ORD-{seq}"
            seq += 1
            customer_id = f"CUST-{seq}"
            status = "canceled" if rng.rand() < 0.04 else "delivered"
            items = 1 + (1 if rng.rand() < 0.22 else 0) + (1 if rng.rand() < 0.06 else 0)
            for item in range(1, items + 1):
                item_category = category if item == 1 else _pick(rng, CATEGORIES, CAT_WEIGHTS)
                low, high = PRICE_RANGE[item_category]
                price = float(np.round(rng.uniform(low, high), 2))
                if shock and item_category in {"electronics", "furniture"}:
                    price = float(np.round(price * 0.93, 2))
                freight = float(np.round(rng.uniform(5, 45), 2))
                rows.append(
                    {
                        "order_id": order_id,
                        "customer_id": customer_id,
                        "status": status,
                        "date": f"{year:04d}-{month:02d}-{day:02d} 10:00:00",
                        "state": state,
                        "product_id": f"PROD-{item_category[:3].upper()}",
                        "category": item_category,
                        "price": price,
                        "freight": freight,
                    }
                )

    # ---- planted data-quality problems (kept small and explicit) ----
    # Plant the quality problems inside the April 2025 comparison month so the
    # quality panel and the contribution tables both show their effect.
    delivered = [r for r in rows if r["status"] == "delivered" and r["date"].startswith("2025-04")]
    sample = delivered[40:80]
    for row in sample[0:8]:
        row["date"] = ""  # missing date
    for row in sample[8:12]:
        row["date"] = "not-a-date"  # invalid date
    for row in sample[12:16]:
        row["state"] = ""  # missing state
    for row in sample[16:20]:
        row["category"] = ""  # missing category
        row["product_id"] = "PROD-NO-CAT"
    zero = dict(sample[20])
    zero["price"] = 0  # invalid item
    rows.append(zero)

    duplicate = dict(delivered[3])
    rows.append(duplicate)  # duplicate order row + duplicate item row

    orphan = dict(delivered[10])
    orphan["order_id"] = "ORD-ORPHAN"
    rows.append(orphan)  # item with no order row

    rows.append(
        {
            "order_id": "ORD-ORPHAN-PAY",
            "customer_id": "CUST-ORPHAN-PAY",
            "status": "delivered",
            "date": "2025-04-12 10:00:00",
            "state": "SP",
            "product_id": "PROD-ELE",
            "category": "electronics",
            "price": 100.0,
            "freight": 10.0,
        }
    )
    return rows, duplicate


def write_synthetic(folder: Path) -> dict[str, Path]:
    """Write the six Olist-shaped CSV files and return their paths."""
    folder.mkdir(parents=True, exist_ok=True)
    rows, duplicate = build_rows()

    orders_path = folder / "olist_orders_dataset.csv"
    items_path = folder / "olist_order_items_dataset.csv"
    payments_path = folder / "olist_order_payments_dataset.csv"
    customers_path = folder / "olist_customers_dataset.csv"
    products_path = folder / "olist_products_dataset.csv"
    translation_path = folder / "product_category_name_translation.csv"

    def order_key(row: dict) -> tuple:
        return (row["order_id"], row["customer_id"], row["status"], row["date"])

    written_orders: set[tuple] = set()
    with orders_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["order_id", "customer_id", "order_status", "order_purchase_timestamp"])
        for row in rows:
            key = order_key(row)
            if key in written_orders:
                continue
            written_orders.add(key)
            writer.writerow(list(key))
        # The planted duplicate order row is written a second time on purpose.
        writer.writerow(list(order_key(duplicate)))

    with items_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["order_id", "order_item_id", "product_id", "seller_id", "price", "freight_value"])
        item_ids: dict[tuple, int] = {}
        counters: dict[str, int] = {}
        for row in rows:
            key = (row["order_id"], row["product_id"], row["price"], row["freight"])
            if key in item_ids:
                # Exact duplicate item row reuses the original item id.
                item_id = item_ids[key]
            else:
                item_id = counters.get(row["order_id"], 0) + 1
                counters[row["order_id"]] = item_id
                item_ids[key] = item_id
            writer.writerow([row["order_id"], item_id, row["product_id"], "SELLER-1", row["price"], row["freight"]])

    # Payments use unique items so the duplicate cannot inflate the file.
    unique_items: dict[tuple, dict] = {}
    for row in rows:
        unique_items.setdefault((row["order_id"], row["product_id"], row["price"], row["freight"]), row)

    with payments_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["order_id", "payment_sequential", "payment_type", "payment_value"])
        totals: dict[str, float] = {}
        for row in unique_items.values():
            totals[row["order_id"]] = totals.get(row["order_id"], 0.0) + row["price"] + row["freight"]
        for order_id, total in totals.items():
            writer.writerow([order_id, 1, "credit_card", round(total / 2, 2)])
            writer.writerow([order_id, 2, "voucher", round(total / 2, 2)])
        # A payment for an order that is not in the orders file.
        writer.writerow(["ORD-NO-SUCH-ORDER", 1, "credit_card", 250.0])

    with customers_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["customer_id", "customer_unique_id", "customer_zip_code_prefix", "customer_city", "customer_state"])
        seen: set[str] = set()
        for row in rows:
            if row["customer_id"] in seen:
                continue
            seen.add(row["customer_id"])
            writer.writerow([row["customer_id"], row["customer_id"], "01000", "city", row["state"]])

    with products_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["product_id", "product_category_name"])
        writer.writerow(["PROD-ELE", "electronics"])
        writer.writerow(["PROD-FUR", "furniture"])
        writer.writerow(["PROD-BEA", "beauty"])
        writer.writerow(["PROD-BOO", "books"])
        writer.writerow(["PROD-SPO", "sports"])
        writer.writerow(["PROD-FAS", "fashion"])
        writer.writerow(["PROD-TOY", "toys"])
        writer.writerow(["PROD-NO-CAT", ""])  # product with no category

    with translation_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["product_category_name", "product_category_name_english"])
        for name in CATEGORIES:
            writer.writerow([name, name])

    return {
        "orders": orders_path,
        "items": items_path,
        "payments": payments_path,
        "customers": customers_path,
        "products": products_path,
        "translation": translation_path,
    }


def _expected() -> tuple[float, int, float, int]:
    """April/May delivered totals computed directly from the generated rows."""
    rows, _duplicate = build_rows()
    seen: set[tuple] = set()
    orders_by_month: dict[str, dict[str, float]] = {"2025-04": {}, "2025-05": {}}
    for row in rows:
        key = tuple(sorted(row.items()))
        if key in seen:
            continue
        seen.add(key)
        if row["status"] != "delivered" or row["price"] <= 0:
            continue
        month = row["date"][:7]
        if month not in orders_by_month:
            continue
        bucket = orders_by_month[month]
        bucket[row["order_id"]] = bucket.get(row["order_id"], 0.0) + row["price"]
    april = orders_by_month["2025-04"]
    may = orders_by_month["2025-05"]
    return round(sum(april.values()), 2), len(april), round(sum(may.values()), 2), len(may)


APRIL_GMV, APRIL_N, MAY_GMV, MAY_N = _expected()
