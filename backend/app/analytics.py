"""Analytical engine for the Revenue Drop Investigator.

DuckDB stores the imported Olist tables. Pandas/NumPy perform every metric
calculation that the API returns, so the browser only renders numbers.

Metric definitions (also returned by the API under ``definitions``):

GMV (merchandise)
    Sum of ``price`` over valid line items of orders whose status is selected.
    Freight is never part of GMV.
Shipping
    Sum of ``freight_value`` over the same line items. Reported separately.
Orders (N)
    Distinct ``order_id`` contributing at least one valid item.
AOV (A)
    GMV / Orders for the same period and filters.
Decomposition (R = N x A, symmetric split)
    dR = (N1 - N0) * (A0 + A1) / 2  +  (A1 - A0) * (N0 + N1) / 2
    The identity is exact; the API also reports ``reconciles``.
Complete month
    A calendar month fully covered by the dataset: the earliest purchase day is
    on or before the first day of the month and the latest purchase day reaches
    the last day of that month. Incomplete months are charted but never compared.
Category contribution
    GMV per category in each compared month; deltas sum to dGMV.
Region contribution
    GMV per customer state in each compared month; deltas sum to dGMV.
Payment reconciliation
    Sum of ``payment_value`` for the orders included in the comparison. It is
    computed from the payments table alone and is never joined into item GMV.
    When no payments file was imported, ``payments_available`` is false and the
    zero total must not be read as a reconciliation.
"""

from __future__ import annotations

import calendar
from typing import Any

import numpy as np
import pandas as pd

from .config import DEFAULT_STATUSES, TOLERANCE
from .db import connect, lock

UNASSIGNED = "unassigned"
UNASSIGNED_LABEL = "UNASSIGNED"

DEFINITIONS: dict[str, str] = {
    "gmv": "Merchandise GMV is the sum of line-item prices for orders with the selected status. Freight is excluded.",
    "shipping": "Shipping is the sum of freight_value over the same line items and is reported separately from GMV.",
    "orders": "An order counts once per period when it has at least one valid line item. Repeated item rows and repeated payment rows never multiply it.",
    "aov": "Average order value is GMV divided by the number of orders in the same period and filters.",
    "growth": "Month-over-month growth is (GMV this month / GMV previous month) - 1 for consecutive months present in the data.",
    "decomposition": "For revenue R = N x A the change is split symmetrically: dR = (N1-N0)(A0+A1)/2 + (A1-A0)(N0+N1)/2. Both effects are accounting identities, not causes.",
    "category_contribution": "Category contribution is the change in category GMV between the two compared months. Category deltas add up to the total GMV change.",
    "region_contribution": "Region contribution is the change in GMV per customer state. State deltas add up to the total GMV change. Orders without a state roll up as UNASSIGNED so totals still reconcile.",
    "incomplete_month": "A month is complete when the dataset covers the whole calendar month: the earliest purchase day is on or before the first day and the latest purchase day reaches the last day. Incomplete months appear in the trend but are blocked from comparisons.",
    "payments": "Payment totals are summed per order from the payments file and compared with GMV as a reconciliation check. They are never joined into item-level revenue. If no payments file was imported, payment reconciliation is reported as unavailable instead of zero.",
    "statuses": "Only orders whose status is in the selected status list are counted. Canceled, unavailable and other statuses are excluded by default.",
}


def _clean_label(value: Any) -> str | None:
    """Normalize a dimension label; null/NaN/blank become unassigned later."""
    if value is None:
        return None
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    text = str(value).strip().lower()
    return text or None


def _num(value: Any, digits: int = 2) -> float | None:
    """Round a numpy/pandas scalar to a JSON-safe float."""
    if value is None:
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    if np.isnan(result) or np.isinf(result):
        return None
    return round(result, digits)


def _month_of(ts: pd.Series) -> pd.Series:
    return ts.dt.strftime("%Y-%m")


def _load_frame(import_id: str) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return (fact_items, payments) for one import, cleaned and joined."""
    con = connect()
    orders = con.execute(
        "SELECT order_id, customer_id, status, purchase_ts FROM orders WHERE import_id = ?",
        [import_id],
    ).df()
    items = con.execute(
        "SELECT order_id, order_item_id, product_id, price, freight FROM items WHERE import_id = ?",
        [import_id],
    ).df()
    customers = con.execute(
        "SELECT customer_id, state FROM customers WHERE import_id = ?",
        [import_id],
    ).df()
    products = con.execute(
        "SELECT product_id, category, category_en FROM products WHERE import_id = ?",
        [import_id],
    ).df()
    payments = con.execute(
        "SELECT order_id, payment_value FROM payments WHERE import_id = ?",
        [import_id],
    ).df()

    if orders.empty or items.empty:
        return pd.DataFrame(columns=["order_id", "month", "state", "category", "price", "freight"]), payments

    orders = orders.drop_duplicates(subset=["order_id"], keep="first")
    # Ingest already removes duplicate line items. Mirror the same dedupe keys
    # defensively here so analysis can never double-count if a table is edited.
    items = items.copy()
    items["_row"] = np.arange(len(items))
    blank_mask = items["order_item_id"].fillna("").astype(str).str.strip() == ""
    non_blank = items[~blank_mask].drop_duplicates(
        subset=["order_id", "order_item_id"], keep="first"
    )
    blank = items[blank_mask].drop_duplicates(
        subset=["order_id", "product_id", "price", "freight"], keep="first"
    )
    items = pd.concat([non_blank, blank], ignore_index=True)
    items["price"] = pd.to_numeric(items["price"], errors="coerce")
    items["freight"] = pd.to_numeric(items["freight"], errors="coerce").fillna(0.0)
    items = items[
        (items["price"] > 0)
        & np.isfinite(items["price"])
        & (items["freight"] >= 0)
        & np.isfinite(items["freight"])
        & items["order_id"].notna()
    ]

    customers = customers.drop_duplicates(subset=["customer_id"], keep="first")
    products = products.drop_duplicates(subset=["product_id"], keep="first")
    payments = payments.copy()

    orders["purchase_ts"] = pd.to_datetime(orders["purchase_ts"], errors="coerce")
    orders["status"] = orders["status"].fillna("").astype(str).str.strip().str.lower()
    orders = orders[orders["order_id"].notna() & orders["purchase_ts"].notna()]

    fact = items.merge(orders, on="order_id", how="inner")
    fact = fact.merge(customers, on="customer_id", how="left")
    fact = fact.merge(products, on="product_id", how="left")

    fact["state"] = (
        fact["state"].fillna("").astype(str).str.strip().str.upper().replace("", UNASSIGNED_LABEL)
    )
    # A left join against an empty products table fills the category columns
    # with NaN. Treat null/NaN/blank labels as missing so they roll up under
    # "unassigned" instead of the literal string "nan".
    category_en = fact["category_en"].map(_clean_label)
    category_orig = fact["category"].map(_clean_label)
    fact["category"] = [
        en if en else (orig if orig else UNASSIGNED)
        for en, orig in zip(category_en.tolist(), category_orig.tolist())
    ]
    fact["month"] = _month_of(fact["purchase_ts"])
    fact["day"] = fact["purchase_ts"].dt.day
    return fact, payments


def _month_end(month: str) -> pd.Timestamp:
    year, _, mon = month.partition("-")
    return pd.Timestamp(int(year), int(mon), calendar.monthrange(int(year), int(mon))[1])


def _previous_month(month: str) -> str:
    year, _, mon = month.partition("-")
    y, m = int(year), int(mon)
    if m == 1:
        y, m = y - 1, 12
    else:
        m -= 1
    return f"{y:04d}-{m:02d}"


def _is_complete(
    month: str,
    min_purchase_ts: pd.Timestamp | None,
    max_purchase_ts: pd.Timestamp | None,
) -> bool:
    """A month is complete when the dataset covers the whole calendar month.

    The earliest purchase day must be on or before the first day of the month
    and the latest purchase day must reach the last day. Both bounds are taken
    from the dataset as a whole, not from the filtered rows, so filtering to
    one state or status can never make a partial month look complete.
    """
    if (
        min_purchase_ts is None
        or max_purchase_ts is None
        or pd.isna(min_purchase_ts)
        or pd.isna(max_purchase_ts)
    ):
        return False
    try:
        month_start = pd.Timestamp(f"{month}-01")
        return bool(
            min_purchase_ts.normalize() <= month_start
            and max_purchase_ts.normalize() >= _month_end(month)
        )
    except (ValueError, TypeError):
        return False


def _month_table(
    fact: pd.DataFrame,
    min_purchase_ts: pd.Timestamp | None,
    max_purchase_ts: pd.Timestamp | None,
) -> pd.DataFrame:
    """Monthly GMV, shipping, orders, AOV, consecutive growth and completeness."""
    if fact.empty:
        return pd.DataFrame(
            columns=["month", "gmv", "shipping", "orders", "aov", "growth_pct", "complete"]
        )
    grouped = (
        fact.groupby("month", sort=True)
        .agg(
            gmv=("price", "sum"),
            shipping=("freight", "sum"),
            orders=("order_id", "nunique"),
        )
        .reset_index()
    )
    grouped["aov"] = np.where(grouped["orders"] > 0, grouped["gmv"] / grouped["orders"], 0.0)
    grouped["complete"] = [
        _is_complete(str(month), min_purchase_ts, max_purchase_ts)
        for month in grouped["month"].tolist()
    ]
    growth: list[float] = []
    previous_month: str | None = None
    previous_gmv: float | None = None
    previous_complete = False
    for row in grouped.itertuples(index=False):
        month = str(row.month)
        value = np.nan
        if (
            previous_month is not None
            and month == _next_month(previous_month)
            and previous_complete
            and bool(row.complete)
            and previous_gmv is not None
            and previous_gmv > 0
        ):
            value = float(row.gmv) / previous_gmv - 1.0
        growth.append(value)
        previous_month = month
        previous_gmv = float(row.gmv)
        previous_complete = bool(row.complete)
    grouped["growth_pct"] = growth
    return grouped


def _next_month(month: str) -> str:
    year, _, mon = month.partition("-")
    y, m = int(year), int(mon)
    if m == 12:
        y, m = y + 1, 1
    else:
        m += 1
    return f"{y:04d}-{m:02d}"


def _days_in_month(month: str) -> int:
    year, _, mon = month.partition("-")
    try:
        return calendar.monthrange(int(year), int(mon))[1]
    except (ValueError, TypeError):
        return 31


def _slice(fact: pd.DataFrame, column: str, baseline: str, current: str) -> list[dict[str, Any]]:
    """GMV per slice key for both months, sorted by delta (worst first)."""
    if fact.empty:
        return []
    part = fact[fact["month"].isin([baseline, current])]
    pivot = (
        part.pivot_table(index=column, columns="month", values="price", aggfunc="sum", fill_value=0.0)
        .reindex(columns=[baseline, current], fill_value=0.0)
        .reset_index()
    )
    pivot.columns = ["key", "baseline", "current"]
    pivot["delta"] = pivot["current"] - pivot["baseline"]
    pivot = pivot.sort_values("delta", kind="mergesort")
    total = float(pivot["delta"].sum())
    rows: list[dict[str, Any]] = []
    for row in pivot.itertuples(index=False):
        delta = float(row.delta)
        rows.append(
            {
                "key": str(row.key),
                "baseline": round(float(row.baseline), 2),
                "current": round(float(row.current), 2),
                "delta": round(delta, 2),
                "share_of_delta": round(delta / total, 6) if abs(total) >= 0.005 else None,
            }
        )
    return rows


def _comparison(
    fact: pd.DataFrame,
    baseline: str,
    current: str,
    payments: pd.DataFrame,
    min_purchase_ts: pd.Timestamp | None = None,
    max_purchase_ts: pd.Timestamp | None = None,
) -> dict[str, Any] | None:
    part = fact[fact["month"].isin([baseline, current])]
    left = part[part["month"] == baseline]
    right = part[part["month"] == current]

    def totals(frame: pd.DataFrame) -> tuple[float, float, int]:
        if frame.empty:
            return 0.0, 0.0, 0
        return (
            float(frame["price"].sum()),
            float(frame["freight"].sum()),
            int(frame["order_id"].nunique()),
        )

    gmv0, ship0, n0 = totals(left)
    gmv1, ship1, n1 = totals(right)
    a0 = gmv0 / n0 if n0 else 0.0
    a1 = gmv1 / n1 if n1 else 0.0
    delta_gmv = gmv1 - gmv0
    volume = (n1 - n0) * (a0 + a1) / 2.0
    ticket = (a1 - a0) * (n0 + n1) / 2.0
    reconciles = abs(volume + ticket - delta_gmv) <= TOLERANCE

    included_orders = set(part["order_id"].unique())
    payment_total = 0.0
    if not payments.empty and included_orders:
        pay = payments[payments["order_id"].isin(included_orders)]
        payment_total = float(pd.to_numeric(pay["payment_value"], errors="coerce").fillna(0.0).sum())

    categories = _slice(fact, "category", baseline, current)
    regions = _slice(fact, "state", baseline, current)

    return {
        "baseline_month": baseline,
        "current_month": current,
        "baseline_incomplete": not _is_complete(baseline, min_purchase_ts, max_purchase_ts),
        "current_incomplete": not _is_complete(current, min_purchase_ts, max_purchase_ts),
        "baseline_gmv": round(gmv0, 2),
        "current_gmv": round(gmv1, 2),
        "delta_gmv": round(delta_gmv, 2),
        "delta_pct": round(delta_gmv / gmv0, 6) if gmv0 else None,
        "baseline_orders": n0,
        "current_orders": n1,
        "delta_orders": n1 - n0,
        "baseline_aov": round(a0, 2),
        "current_aov": round(a1, 2),
        "delta_aov": round(a1 - a0, 2),
        "baseline_shipping": round(ship0, 2),
        "current_shipping": round(ship1, 2),
        "delta_shipping": round(ship1 - ship0, 2),
        "volume_effect": round(volume, 2),
        "ticket_effect": round(ticket, 2),
        "reconciles": bool(reconciles),
        "payments_available": bool(not payments.empty),
        "payment_total_on_included_orders": (
            round(payment_total, 2) if not payments.empty else None
        ),
        "categories": categories,
        "regions": regions,
    }


def analyze(
    import_id: str,
    baseline: str | None,
    current: str | None,
    statuses: list[str],
    category: str = "all",
    state: str = "all",
) -> dict[str, Any]:
    """Run the full revenue analysis for one import and return JSON-ready data."""
    with lock:
        fact_all, payments = _load_frame(import_id)
        label_row = connect().execute(
            "SELECT label FROM imports WHERE import_id = ?", [import_id]
        ).fetchone()

    label = label_row[0] if label_row else None
    statuses = [s.strip().lower() for s in (statuses or DEFAULT_STATUSES) if s and s.strip()]
    if not statuses:
        statuses = list(DEFAULT_STATUSES)
    min_purchase_ts = (
        fact_all["purchase_ts"].min() if not fact_all.empty else pd.NaT
    )
    max_purchase_ts = (
        fact_all["purchase_ts"].max() if not fact_all.empty else pd.NaT
    )
    global_months = (
        sorted(fact_all["month"].dropna().astype(str).unique().tolist())
        if not fact_all.empty
        else []
    )
    global_complete = {
        m: _is_complete(m, min_purchase_ts, max_purchase_ts) for m in global_months
    }

    filter_options = {
        "categories": sorted(fact_all["category"].unique().tolist()) if not fact_all.empty else [],
        "states": sorted(fact_all["state"].unique().tolist()) if not fact_all.empty else [],
        "statuses": sorted(fact_all["status"].dropna().astype(str).str.lower().unique().tolist())
        if not fact_all.empty
        else [],
    }

    fact = fact_all
    if not fact.empty:
        fact = fact[fact["status"].astype(str).str.lower().isin(statuses)]
        if category and category != "all":
            fact = fact[fact["category"] == category.strip().lower()]
        if state and state != "all":
            fact = fact[fact["state"] == state.strip().upper()]

    months_frame = _month_table(fact, min_purchase_ts, max_purchase_ts)
    months = [
        {
            "month": str(row.month),
            "gmv": round(float(row.gmv), 2),
            "shipping": round(float(row.shipping), 2),
            "orders": int(row.orders),
            "aov": round(float(row.aov), 2),
            # Growth is suppressed for incomplete months and for gaps in the
            # monthly series (only consecutive months are compared).
            "growth_pct": _num(row.growth_pct, 6) if row.complete else None,
            "complete": bool(row.complete),
        }
        for row in months_frame.itertuples(index=False)
    ]
    complete_months = [m["month"] for m in months if m["complete"]]

    requested_base = (baseline or "").strip() or None
    requested_curr = (current or "").strip() or None
    problems: list[str] = []

    def _validate_requested(value: str | None, role: str) -> None:
        if not value or value in complete_months:
            return
        if value not in global_complete:
            problems.append(f"{role} month {value} is not present in this dataset.")
        elif not global_complete[value]:
            problems.append(
                f"{role} month {value} is incomplete (the dataset does not cover "
                "the whole month) and cannot be compared."
            )
        else:
            problems.append(
                f"{role} month {value} has no data for the current filters."
            )

    _validate_requested(requested_base, "Baseline")
    _validate_requested(requested_curr, "Comparison")

    base: str | None = requested_base
    curr: str | None = requested_curr
    error: str | None = None
    if problems:
        base, curr = None, None
        error = " ".join(problems)
    elif base and curr and base == curr:
        base, curr = None, None
        error = "Baseline and comparison months must be different."
    elif base is None and curr is None:
        if len(complete_months) >= 2:
            base, curr = complete_months[-2], complete_months[-1]
        elif len(complete_months) == 1:
            curr = None
            error = "Only one complete month is available, so there is no period comparison yet."
        else:
            error = (
                "No complete calendar month is available yet. "
                "Upload a file with a full month of orders."
            )
    elif base is None:
        candidates = [m for m in complete_months if m != curr]
        if candidates:
            base = candidates[-1]
        else:
            curr = None
            error = "Only one complete month is available, so there is no period comparison yet."
    elif curr is None:
        candidates = [m for m in complete_months if m != base]
        if candidates:
            curr = candidates[-1]
        else:
            curr = None
            error = "Only one complete month is available, so there is no period comparison yet."

    comparison = (
        _comparison(fact, base, curr, payments, min_purchase_ts, max_purchase_ts)
        if base and curr
        else None
    )

    def _incomplete_flag(value: str | None) -> bool:
        return bool(value and value in global_complete and not global_complete[value])

    return {
        "import_id": import_id,
        "label": label,
        "synthetic": bool(label and "SYNTHETIC" in label.upper()),
        "statuses": statuses,
        "filters": {"category": category or "all", "state": state or "all", "statuses": statuses},
        "definitions": DEFINITIONS,
        "filter_options": filter_options,
        "months": months,
        "complete_months": complete_months,
        "comparison": comparison,
        "baseline_incomplete": _incomplete_flag(requested_base),
        "current_incomplete": _incomplete_flag(requested_curr),
        "row_count": int(len(fact)),
        "error": error,
    }


def category_analysis(import_id: str, baseline: str | None, current: str | None,
                      statuses: list[str], state: str = "all") -> dict[str, Any]:
    """Category view built from the same engine (no duplicate metric code)."""
    result = analyze(import_id, baseline, current, statuses, "all", state)
    comparison = result["comparison"]
    return {
        "import_id": import_id,
        "label": result["label"],
        "months": result["complete_months"],
        "baseline_month": comparison["baseline_month"] if comparison else None,
        "current_month": comparison["current_month"] if comparison else None,
        "categories": comparison["categories"] if comparison else [],
        "delta_gmv": comparison["delta_gmv"] if comparison else None,
        "error": result["error"],
    }


def region_analysis(import_id: str, baseline: str | None, current: str | None,
                    statuses: list[str], category: str = "all") -> dict[str, Any]:
    """Regional view built from the same engine (no duplicate metric code)."""
    result = analyze(import_id, baseline, current, statuses, category, "all")
    comparison = result["comparison"]
    return {
        "import_id": import_id,
        "label": result["label"],
        "months": result["complete_months"],
        "baseline_month": comparison["baseline_month"] if comparison else None,
        "current_month": comparison["current_month"] if comparison else None,
        "regions": comparison["regions"] if comparison else [],
        "delta_gmv": comparison["delta_gmv"] if comparison else None,
        "error": result["error"],
    }
