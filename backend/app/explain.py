"""Rule-based analyst narrative and fact validation.

Every number in the rule-based answer is copied from the analysis payload.
The validators are also applied to any model-generated text: amounts,
percentages, state labels and direction words must agree with the facts,
otherwise the answer is rejected and the rule-based note is shown instead.
"""

from __future__ import annotations

import math
import re
from typing import Any


def money(n: float | None) -> str:
    if n is None:
        return "n/a"
    sign = "−" if n < 0 else ""
    return f"{sign}${abs(n):,.0f}"


def signed(n: float | None) -> str:
    if n is None:
        return "n/a"
    return f"+{money(n)}" if n > 0 else money(n)


def pct(n: float | None) -> str:
    if n is None:
        return "n/a"
    body = f"{abs(n * 100):.1f}%"
    if n > 0:
        return f"+{body}"
    if n < 0:
        return f"−{body}"
    return body


def _share_text(row: dict[str, Any]) -> str:
    share = row.get("share_of_delta")
    if share is None:
        return ""
    return f", equal to {abs(float(share) * 100):.1f}% of the total GMV change"


def rule_based(question: str, analysis: dict[str, Any]) -> dict[str, Any]:
    """Deterministic explanation built only from the analysis payload."""
    comp = analysis.get("comparison")
    if not comp:
        return {
            "mode": "rule-based",
            "label": "RULE-BASED (no model called)",
            "answer": "There are not two complete months to compare, so there is no revenue change to explain.",
            "observed": [],
            "possible_explanations": [],
            "limitations": ["Only complete calendar months can be compared."],
            "facts_used": [],
            "question": question,
        }

    observed: list[str] = []
    direction = "decreased" if comp["delta_gmv"] < 0 else "increased" if comp["delta_gmv"] > 0 else "was unchanged"
    observed.append(
        f"Merchandise GMV {direction} from {money(comp['baseline_gmv'])} in {comp['baseline_month']} "
        f"to {money(comp['current_gmv'])} in {comp['current_month']} ({signed(comp['delta_gmv'])}, {pct(comp['delta_pct'])})."
    )
    observed.append(
        f"Orders went from {comp['baseline_orders']:,} to {comp['current_orders']:,} "
        f"({comp['delta_orders']:+,}). Average order value went from {money(comp['baseline_aov'])} "
        f"to {money(comp['current_aov'])} ({signed(comp['delta_aov'])})."
    )
    observed.append(
        f"Symmetric split of the GMV change: {signed(comp['volume_effect'])} from the change in order count "
        f"and {signed(comp['ticket_effect'])} from the change in average order value. "
        "These parts add up to the GMV change. They do not show why customers ordered differently."
    )

    # Report the largest movers in either direction, not only declines. A
    # comparison can be an increase, and even in a decline the largest positive
    # offset is useful context. Rows arrive with share_of_delta possibly null
    # when the total change is effectively zero.
    def _movers(rows: list[dict[str, Any]], label: str, limit: int = 2) -> None:
        ordered = sorted(
            (row for row in rows if row.get("delta")),
            key=lambda row: abs(float(row["delta"])),
            reverse=True,
        )
        for row in ordered[:limit]:
            observed.append(
                f"{label} {row['key']} contributed {signed(row['delta'])}{_share_text(row)}."
            )

    _movers(comp.get("categories", []), "Category")
    _movers(comp.get("regions", []), "State")

    possible: list[str] = []
    if comp["volume_effect"] < 0:
        possible.append(
            "Fewer orders could reflect lower traffic, conversion, stock availability, or stronger cancellation "
            "behaviour. The data shows the order count, not the reason behind it."
        )
    if comp["ticket_effect"] < 0:
        possible.append(
            "A lower average order value could reflect a shift toward cheaper categories, discounts, or smaller "
            "baskets. The data shows the average, not the cause."
        )
    possible.append(
        "Concentrated category or state contributions are the right places to investigate next: check assortment, "
        "price, stock and delivery performance in those slices."
    )

    lines = observed + [
        "Possible explanations (not proven by this data): " + " ".join(possible),
        "This note is rule-based. No external model was called. Shipping is excluded from GMV. "
        "Payment totals are a separate reconciliation figure. A contribution is an accounting fact, not a cause.",
    ]

    q = question.lower()
    if "region" in q or "state" in q:
        regions = comp.get("regions", [])
        if any(row["delta"] < 0 for row in regions):
            lines.append(
                "Management should start with the states that have the largest negative contribution."
            )
        elif regions:
            lines.append(
                "No state had a negative contribution in this comparison; the state changes are "
                "listed under observed in the data."
            )
        else:
            lines.append("No state breakdown is available for this comparison.")
    elif "order" in q or "aov" in q or "average" in q or "ticket" in q:
        bigger = "fewer orders" if abs(comp["volume_effect"]) >= abs(comp["ticket_effect"]) else "a lower average order value"
        lines.append(f"The larger accounting piece is {bigger}. That is an identity, not a causal finding.")
    elif "categor" in q:
        if comp.get("categories"):
            lines.append(
                "Category ranks are shares of the arithmetic change, not proof of why a category moved."
            )
        else:
            lines.append("No category breakdown is available for this comparison.")

    return {
        "mode": "rule-based",
        "label": "RULE-BASED (no model called)",
        "answer": " ".join(lines),
        "observed": observed,
        "possible_explanations": possible,
        "limitations": [
            "Correlation and contribution are not causation.",
            "Only complete months and delivered orders are compared by default.",
            "No customer-level data was sent to any model.",
        ],
        "facts_used": ["gmv", "orders", "aov", "volume_effect", "ticket_effect", "categories", "regions"],
        "question": question,
    }


# ---------------------------------------------------------------------------
# Fact validation
# ---------------------------------------------------------------------------

_MONEY = re.compile(
    r"(?<![\w.])[-−+]?\s?(?:\$\s?)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)"
)
_PCT = re.compile(r"(?<![\w.,])(\d+(?:\.\d+)?)\s*(?:%|percent\b)", re.IGNORECASE)
_DATE = re.compile(r"\b\d{4}-\d{2}(?:-\d{2})?\b")
_STATE = re.compile(r"\b([A-Z]{2})\b")

_INCREASE = re.compile(r"\b(increased|increases?|rose|risen|grew|grown|climbed|growth)\b", re.IGNORECASE)
_DECREASE = re.compile(
    r"\b(decreased|decreases?|declined|declines?|decline|fell|fallen|dropped|drops?|drop|shrank|shrunk|reduced)\b",
    re.IGNORECASE,
)


def _fact_amounts(comp: dict[str, Any], analysis: dict[str, Any] | None = None) -> list[float]:
    values: list[float] = []
    for key in (
        "baseline_gmv",
        "current_gmv",
        "delta_gmv",
        "baseline_orders",
        "current_orders",
        "delta_orders",
        "baseline_aov",
        "current_aov",
        "delta_aov",
        "volume_effect",
        "ticket_effect",
        "baseline_shipping",
        "current_shipping",
        "delta_shipping",
        "payment_total_on_included_orders",
    ):
        value = comp.get(key)
        if isinstance(value, bool):
            continue
        if not isinstance(value, (int, float)):
            continue
        if key == "payment_total_on_included_orders" and not comp.get(
            "payments_available", False
        ):
            continue
        value_float = float(value)
        if math.isnan(value_float) or math.isinf(value_float):
            continue
        values.append(abs(value_float))
    for bucket in ("categories", "regions"):
        for row in comp.get(bucket, []):
            for key in ("baseline", "current", "delta"):
                value = row.get(key)
                if isinstance(value, bool):
                    continue
                if not isinstance(value, (int, float)):
                    continue
                value_float = float(value)
                if math.isnan(value_float) or math.isinf(value_float):
                    continue
                values.append(abs(value_float))
    # Add monthly trend values for complete months only — matches Groq payload
    if analysis:
        for month in analysis.get("months", []):
            if not month.get("complete"):
                continue
            for key in ("gmv", "orders", "aov"):
                value = month.get(key)
                if isinstance(value, bool):
                    continue
                if not isinstance(value, (int, float)):
                    continue
                value_float = float(value)
                if math.isnan(value_float) or math.isinf(value_float):
                    continue
                values.append(abs(value_float))
    return values


def _fact_percentages(comp: dict[str, Any], analysis: dict[str, Any] | None = None) -> list[float]:
    values: list[float] = []
    if comp.get("delta_pct") is not None:
        value = comp.get("delta_pct")
        if isinstance(value, bool):
            pass
        elif isinstance(value, (int, float)):
            value_float = float(value) * 100
            if not (math.isnan(value_float) or math.isinf(value_float)):
                values.append(abs(value_float))
    for bucket in ("categories", "regions"):
        for row in comp.get(bucket, []):
            share = row.get("share_of_delta")
            if isinstance(share, bool):
                continue
            if share is not None:
                value = float(share) * 100
                if not (math.isnan(value) or math.isinf(value)):
                    values.append(abs(value))
    # NOTE: growth_pct from analysis months is intentionally NOT included.
    # The Groq payload only sends {month, gmv, orders, aov} for complete months
    # — growth_pct is not part of the payload, so it must not authorize claims.
    return values


def _close(
    value: float,
    allowed: list[float],
    *,
    abs_tol: float = 0.6,
    relative: float = 0.0005,
) -> bool:
    for candidate in allowed:
        # Display rounding (money() shows whole dollars, pct() one decimal) can
        # shift a claim slightly. The tolerance stays proportional to the fact.
        tolerance = max(abs_tol, abs(candidate) * relative)
        if abs(abs(value) - candidate) <= tolerance:
            return True
    return False


def numeric_claims_supported(text: str, analysis: dict[str, Any]) -> list[str]:
    """Return claim strings whose amounts or percentages are not in the fact table."""
    comp = analysis.get("comparison") or {}
    amounts = _fact_amounts(comp, analysis)
    percentages = _fact_percentages(comp, analysis)
    bad: list[str] = []
    seen: set[str] = set()

    date_spans = [match.span() for match in _DATE.finditer(text)]
    pct_spans: list[tuple[int, int]] = []
    for match in _PCT.finditer(text):
        pct_spans.append(match.span())
        raw = match.group(1)
        try:
            value = float(raw)
        except ValueError:  # pragma: no cover - regex guarantees a number
            continue
        if value == 0:
            continue
        if not _close(value, percentages, abs_tol=0.06, relative=0.002):
            claim = f"{raw}%"
            if claim not in seen:
                seen.add(claim)
                bad.append(claim)

    def _overlaps(start: int, end: int, spans: list[tuple[int, int]]) -> bool:
        return any(start < s_end and end > s_start for s_start, s_end in spans)

    for match in _MONEY.finditer(text):
        start, end = match.span()
        if _overlaps(start, end, pct_spans) or _overlaps(start, end, date_spans):
            continue
        # Also skip a number directly followed by a percent sign/word even if
        # the percentage regex did not capture it (e.g. "$14.2 percent").
        tail = text[end : end + 12].lower().lstrip()
        if tail.startswith("%") or tail.startswith("percent"):
            continue
        raw = match.group(1).replace(",", "")
        try:
            value = float(raw)
        except ValueError:  # pragma: no cover
            continue
        if value == 0:
            continue
        whole = text[start:end]
        has_currency = "$" in whole
        if 1900 <= value <= 2100 and "." not in raw and not has_currency:
            continue  # year
        if (
            value < 10
            and "." not in raw
            and not has_currency
        ):
            continue  # small plain counts such as "2 effects"
        if not _close(value, amounts):
            claim = match.group(0).strip()
            if claim not in seen:
                seen.add(claim)
                bad.append(claim)
    return bad


def direction_claims_supported(text: str, analysis: dict[str, Any]) -> list[str]:
    """Return direction words that contradict the calculated GMV change."""
    comp = analysis.get("comparison") or {}
    delta = comp.get("delta_gmv")
    if not isinstance(delta, (int, float)) or delta == 0:
        return []
    bad: list[str] = []
    if delta < 0:
        for match in _INCREASE.finditer(text):
            # "growth" alone is often neutral ("growth rate"); flag clear verbs.
            if match.group(1).lower() != "growth":
                bad.append(match.group(1))
    else:
        for match in _DECREASE.finditer(text):
            bad.append(match.group(1))
    return bad


def label_claims_supported(text: str, analysis: dict[str, Any]) -> list[str]:
    """Return two-letter codes that are not states present in the data."""
    comp = analysis.get("comparison") or {}
    known = {str(row["key"]).upper() for row in comp.get("regions", [])}
    if not known:
        return []
    bad: list[str] = []
    for match in _STATE.finditer(text):
        code = match.group(1)
        if code not in known and code not in {"US", "UK", "GMV", "AOV", "API", "AI", "CSV", "JSON"}:
            bad.append(code)
    return bad


def validate_answer(text: str, analysis: dict[str, Any]) -> list[str]:
    """All validation failures for a generated answer."""
    return (
        numeric_claims_supported(text, analysis)
        + direction_claims_supported(text, analysis)
        + label_claims_supported(text, analysis)
    )
