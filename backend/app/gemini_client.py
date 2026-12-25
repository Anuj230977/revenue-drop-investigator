"""Optional Gemini integration (google-genai).

Privacy and cost rules
----------------------
* The API key is read from the ``GEMINI_API_KEY`` environment variable on the
  backend and is never shipped to the browser.
* Only aggregate statistics are sent: month totals, order counts, AOV,
  decomposition effects and per-slice GMV. No customer ids, no raw rows.
* A live call happens only when a key is present, the user pressed Ask, and
  ``GEMINI_ALLOW_LIVE=1`` is set. Otherwise the labelled rule-based analyst
  answers, so development and tests never spend quota.
* Model text is validated against the calculated facts. Unsupported amounts,
  percentages, state codes or directions cause a rejection and the rule-based
  note is returned instead.
"""

from __future__ import annotations

import os

from .config import GEMINI_API_KEY, GEMINI_MODEL
from .explain import rule_based, validate_answer


def _aggregate_facts(question: str, analysis: dict) -> dict:
    """Aggregate-only payload: no customer-level or row-level data."""
    comp = analysis.get("comparison") or {}
    return {
        "question": question,
        "baseline_month": comp.get("baseline_month"),
        "current_month": comp.get("current_month"),
        "baseline_gmv": comp.get("baseline_gmv"),
        "current_gmv": comp.get("current_gmv"),
        "delta_gmv": comp.get("delta_gmv"),
        "delta_pct": comp.get("delta_pct"),
        "baseline_orders": comp.get("baseline_orders"),
        "current_orders": comp.get("current_orders"),
        "baseline_aov": comp.get("baseline_aov"),
        "current_aov": comp.get("current_aov"),
        "volume_effect": comp.get("volume_effect"),
        "ticket_effect": comp.get("ticket_effect"),
        "category_contributions": [
            {"category": row["key"], "delta_gmv": row["delta"], "share_of_change": row["share_of_delta"]}
            for row in comp.get("categories", [])
        ],
        "state_contributions": [
            {"state": row["key"], "delta_gmv": row["delta"], "share_of_change": row["share_of_delta"]}
            for row in comp.get("regions", [])
        ],
        "rules": [
            "Use only the numbers in this payload.",
            "Do not invent amounts, percentages, categories or states.",
            "Do not claim that a contribution caused the change.",
            "Separate observed patterns from possible explanations.",
            "Do not mention individual customers or orders.",
            "Never use the words prove, caused or because to link a slice to the change.",
        ],
    }


def explain_with_optional_model(question: str, analysis: dict) -> dict:
    if not analysis.get("comparison"):
        result = rule_based(question, analysis)
        result["note"] = analysis.get("error") or "No complete-month comparison is available."
        return result
    api_key = os.environ.get("GEMINI_API_KEY", GEMINI_API_KEY).strip()
    if not api_key:
        result = rule_based(question, analysis)
        result["note"] = "No Gemini key configured. Showing the rule-based analyst."
        return result

    if os.environ.get("GEMINI_ALLOW_LIVE") != "1":
        result = rule_based(question, analysis)
        result["note"] = (
            "A Gemini key is present, but live calls are off. "
            "Set GEMINI_ALLOW_LIVE=1 to enable them; the rule-based analyst answered instead."
        )
        return result

    try:
        from google import genai

        client = genai.Client(api_key=api_key)
        response = client.models.generate_content(
            model=GEMINI_MODEL,
            contents="Answer from these aggregates only:\n" + repr(_aggregate_facts(question, analysis)),
        )
        text = (getattr(response, "text", "") or "").strip()
    except Exception as exc:  # network, quota, auth, model errors
        result = rule_based(question, analysis)
        result["note"] = f"Gemini call failed ({type(exc).__name__}). Showing the rule-based analyst."
        return result

    if not text:
        result = rule_based(question, analysis)
        result["note"] = "Gemini returned an empty answer. Showing the rule-based analyst."
        return result

    rejected = validate_answer(text, analysis)
    if rejected:
        result = rule_based(question, analysis)
        result["rejected_claims"] = rejected
        result["note"] = (
            "The model returned claims that are not supported by the calculated facts "
            f"({', '.join(rejected[:5])}). Showing the rule-based analyst instead."
        )
        return result

    return {
        "mode": "gemini",
        "model": GEMINI_MODEL,
        "label": f"GEMINI ({GEMINI_MODEL})",
        "answer": text,
        "question": question,
        "facts_used": ["aggregates_only"],
    }
