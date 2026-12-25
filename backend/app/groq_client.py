"""Groq integration for the AI Analyst.

Privacy and cost rules
----------------------
* The API key is read from the ``GROQ_API_KEY`` environment variable on the
  backend and is never shipped to the browser.
* Only aggregate statistics are sent: month totals, order counts, AOV,
  decomposition effects and per-slice GMV. No customer ids, no raw rows.
* A live call happens only when a key is present and the user explicitly
  presses "Ask AI Analyst". No silent fallback to rule-based output.
* Model text is validated against the calculated facts. Unsupported amounts,
  percentages, state codes or directions cause a rejection and an error is
  returned instead of a fabricated answer.
"""

from __future__ import annotations

import json
import os
from typing import Any

from .config import GROQ_API_KEY, GROQ_MODEL
from .explain import rule_based, validate_answer


def _get_groq_client():
    """Lazy factory for the Groq SDK client.

    The import is intentionally lazy so a missing Groq SDK does not prevent
    backend startup or module import. Returns the Groq class (not an
    instance), so callers can construct with their own API key.
    """
    from groq import Groq

    return Groq


def _aggregate_facts(question: str, analysis: dict) -> dict:
    """Aggregate-only payload: no customer-level or row-level data."""
    comp = analysis.get("comparison") or {}
    filters = analysis.get("filters") or {}
    months = analysis.get("months") or []
    complete_months = analysis.get("complete_months") or []
    return {
        "question": question,
        "baseline_month": comp.get("baseline_month"),
        "current_month": comp.get("current_month"),
        "baseline_incomplete": comp.get("baseline_incomplete"),
        "current_incomplete": comp.get("current_incomplete"),
        "baseline_gmv": comp.get("baseline_gmv"),
        "current_gmv": comp.get("current_gmv"),
        "delta_gmv": comp.get("delta_gmv"),
        "delta_pct": comp.get("delta_pct"),
        "baseline_orders": comp.get("baseline_orders"),
        "current_orders": comp.get("current_orders"),
        "delta_orders": comp.get("delta_orders"),
        "baseline_aov": comp.get("baseline_aov"),
        "current_aov": comp.get("current_aov"),
        "delta_aov": comp.get("delta_aov"),
        "baseline_shipping": comp.get("baseline_shipping"),
        "current_shipping": comp.get("current_shipping"),
        "delta_shipping": comp.get("delta_shipping"),
        "volume_effect": comp.get("volume_effect"),
        "ticket_effect": comp.get("ticket_effect"),
        "reconciles": comp.get("reconciles"),
        "payments_available": comp.get("payments_available"),
        "payment_total_on_included_orders": comp.get(
            "payment_total_on_included_orders"
        ),
        "category_contributions": [
            {
                "category": row["key"],
                "baseline_gmv": row["baseline"],
                "current_gmv": row["current"],
                "delta_gmv": row["delta"],
                "share_of_change": row["share_of_delta"],
            }
            for row in comp.get("categories", [])
        ],
        "state_contributions": [
            {
                "state": row["key"],
                "baseline_gmv": row["baseline"],
                "current_gmv": row["current"],
                "delta_gmv": row["delta"],
                "share_of_change": row["share_of_delta"],
            }
            for row in comp.get("regions", [])
        ],
        "months": [
            {
                "month": m.get("month"),
                "gmv": m.get("gmv"),
                "orders": m.get("orders"),
                "aov": m.get("aov"),
            }
            for m in months
            if m.get("complete")
        ],
        "complete_months": complete_months,
        "active_filters": {
            "statuses": filters.get("statuses", []),
            "category": filters.get("category", "all"),
            "state": filters.get("state", "all"),
        },
        "rules": [
            "Use only the numbers in this payload.",
            "Do not invent amounts, percentages, categories or states.",
            "Do not calculate, estimate, round, or infer any numerical value that is not "
            "explicitly present in the supplied JSON facts. State only numerical values "
            "that appear exactly as written in the facts.",
            "If a numerical detail is not available, describe the finding qualitatively "
            "instead of inventing a number.",
            "Do not claim that a contribution caused the change.",
            "Separate observed patterns from possible explanations.",
            "Do not mention individual customers or orders.",
            "Never use the words prove, caused or because to link a slice to the change.",
            "If either baseline_month or current_month is marked incomplete, the "
            "comparison covers partial-month data and should not be treated as a "
            "full-month comparison.",
        ],
    }


def is_configured() -> bool:
    """True when a Groq API key is present in the environment.

    This only reports configuration status, not reachability. A configured key
    does not guarantee the Groq service is reachable or that the model is
    available to the account.
    """
    return bool(os.environ.get("GROQ_API_KEY", GROQ_API_KEY).strip())


def explain_with_groq(question: str, analysis: dict) -> dict:
    """Generate an AI explanation using the Groq API.

    Returns a dict with ``mode`` always set to ``"groq"`` on success. On any
    failure (missing key, network, auth, rate limit, timeout, validation
    rejection) returns an error result with ``mode`` set to ``"error"`` and a
    user-facing ``error`` message. Never silently substitutes rule-based
    output.
    """
    if not analysis.get("comparison"):
        return {
            "mode": "error",
            "label": "AI-GENERATED (Groq)",
            "error": "No complete-month comparison is available.",
            "answer": None,
            "question": question,
            "facts_used": [],
        }

    api_key = os.environ.get("GROQ_API_KEY", GROQ_API_KEY).strip()
    if not api_key:
        return {
            "mode": "error",
            "label": "AI-GENERATED (Groq)",
            "error": "Groq is not configured. Set GROQ_API_KEY in the backend environment.",
            "answer": None,
            "question": question,
            "facts_used": [],
        }

    model = GROQ_MODEL or "llama-3.1-8b-instant"

    try:
        Groq = _get_groq_client()
        client = Groq(api_key=api_key)
        response = client.chat.completions.create(
            model=model,
            messages=[
                {
                    "role": "system",
                    "content": (
                        "You are an analytical assistant. Answer ONLY from the "
                        "aggregated facts below. Do not invent amounts, "
                        "percentages, categories or states. Do not calculate, "
                        "estimate, round, or infer any numerical value that is not "
                        "explicitly present in the supplied JSON facts. State only "
                        "numerical values that appear exactly as written in the "
                        "facts. If a numerical detail is not available, describe the "
                        "finding qualitatively instead of inventing a number. Do not "
                        "claim that a contribution caused the change. Separate "
                        "observed patterns from possible explanations. Do not mention "
                        "individual customers or orders. Never use the words "
                        "prove, caused or because to link a slice to the change."
                    ),
                },
                {
                    "role": "user",
                    "content": (
                        "Answer from these aggregates only:\n"
                        + json.dumps(_aggregate_facts(question, analysis), indent=2)
                    ),
                },
            ],
            temperature=0.2,
        )
        if not response.choices or len(response.choices) == 0:
            return {
                "mode": "error",
                "label": "AI-GENERATED (Groq)",
                "error": "Groq returned no response choices.",
                "answer": None,
                "question": question,
                "facts_used": [],
            }
        message = response.choices[0].message
        content = getattr(message, "content", None)
        if not content or not content.strip():
            return {
                "mode": "error",
                "label": "AI-GENERATED (Groq)",
                "error": "Groq returned an empty answer.",
                "answer": None,
                "question": question,
                "facts_used": [],
            }
        text = content.strip()
    except ImportError:
        return {
            "mode": "error",
            "label": "AI-GENERATED (Groq)",
            "error": "Groq SDK is not installed.",
            "answer": None,
            "question": question,
            "facts_used": [],
        }
    except Exception as exc:  # network, quota, auth, model, timeout errors
        return {
            "mode": "error",
            "label": "AI-GENERATED (Groq)",
            "error": f"Groq request failed ({type(exc).__name__}).",
            "answer": None,
            "question": question,
            "facts_used": [],
        }

    if not text:
        return {
            "mode": "error",
            "label": "AI-GENERATED (Groq)",
            "error": "Groq returned an empty answer.",
            "answer": None,
            "question": question,
            "facts_used": [],
        }

    rejected = validate_answer(text, analysis)
    if rejected:
        return {
            "mode": "error",
            "label": "AI-GENERATED (Groq)",
            "error": (
                "The model returned claims that are not supported by the calculated facts "
                f"({', '.join(rejected[:5])})."
            ),
            "answer": None,
            "question": question,
            "facts_used": [],
        }

    return {
        "mode": "groq",
        "label": f"AI-GENERATED (Groq · {model})",
        "answer": text,
        "question": question,
        "facts_used": ["aggregates_only"],
        "error": None,
    }
