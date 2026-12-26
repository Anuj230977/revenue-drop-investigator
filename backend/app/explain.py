"""Rule-based analyst narrative.

Every number in the rule-based answer is copied from the analysis payload.
"""

from __future__ import annotations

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
