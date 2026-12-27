"""Groq integration for the AI Analyst.

Privacy and cost rules
----------------------
* The API key is read from the ``GROQ_API_KEY`` environment variable on the
  backend and is never shipped to the browser.
* Only aggregate statistics are sent: month totals, order counts, AOV,
  decomposition effects and per-slice GMV. No customer ids, no raw rows.
* A live call happens only when a key is present and the user explicitly
  presses "Ask AI Analyst". No silent fallback to rule-based output.
* Model responses are returned as generated; factuality instructions are in
  the system prompt.
"""

from __future__ import annotations

import json
import os
import re
from typing import Any

from .config import GROQ_API_KEY, GROQ_MODEL

# Keep the single-request completion budget bounded so Groq's free-tier TPM
# accounting cannot be inflated by an open-ended completion request. 1536
# leaves room for the reasoning model's hidden reasoning plus the short answer.
GROQ_MAX_COMPLETION_TOKENS = 1536

_SYSTEM_PROMPT = (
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
    "individual customers or orders. Never include customer ids, "
    "order ids, or raw rows. Never use the words "
    "prove, caused or because to link a slice to the change. "
    "If either baseline_month or current_month is marked "
    "incomplete, the comparison covers partial-month data and "
    "should not be treated as a full-month comparison. "
    "Write the answer as a concise Markdown investigation report "
    "with exactly these level-2 headings, in this order: "
    "## Executive Summary, ## Observed Data, ## Main Contributors, "
    "## Possible Explanations, ## Recommended Investigation, "
    "## Data Limitations. Under each heading use short paragraphs "
    "or bullet points. Keep bullets concise, avoid long paragraphs "
    "and repetition, and state only facts and numbers present in "
    "the supplied JSON. In Data Limitations, mention only "
    "limitations specific to the supplied facts (such as an "
    "incomplete month or missing payments); omit generic "
    "disclaimers. Use standard Markdown markers without escaping "
    "them."
)

_TPM_LIMIT_RE = re.compile(
    r"(?:input\s+|output\s+)?tokens per minute(?:\s*\([A-Z]+\))?:\s*"
    r"Limit\s+([\d,]+),\s*Requested\s+([\d,]+)",
    re.IGNORECASE,
)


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
        "active_filters": {
            "statuses": filters.get("statuses", []),
            "category": filters.get("category", "all"),
            "state": filters.get("state", "all"),
        },
    }


def _groq_error_message(exc: Exception) -> str:
    """Return a clear, sanitized error message for a Groq failure.

    Never includes raw provider response text, organization identifiers,
    credentials, or request payload contents.
    """
    status = getattr(exc, "status_code", None)
    if status is None:
        response = getattr(exc, "response", None)
        status = getattr(response, "status_code", None)

    body = getattr(exc, "body", None)
    parts = [str(exc)]
    if isinstance(body, dict):
        error = body.get("error", body)
        if isinstance(error, dict):
            for key in ("message", "type", "code"):
                value = error.get(key)
                if value is not None:
                    parts.append(str(value))
        elif error is not None:
            parts.append(str(error))
    elif body is not None:
        parts.append(str(body))
    detail = "\n".join(part for part in parts if part)
    lowered = detail.lower()

    tpm_match = _TPM_LIMIT_RE.search(detail)
    rate_limited = (
        tpm_match is not None
        or "rate_limit_exceeded" in lowered
        or "tokens per minute" in lowered
    )
    if status == 413 and rate_limited:
        if tpm_match:
            limit = int(tpm_match.group(1).replace(",", ""))
            requested = int(tpm_match.group(2).replace(",", ""))
            return (
                "Groq rate limit exceeded (HTTP 413): the request exceeds the model's "
                f"tokens per minute (TPM) budget (limit {limit:,}, requested {requested:,}). "
                "Wait about a minute and try again."
            )
        return (
            "Groq rate limit exceeded (HTTP 413): the request exceeds the model's "
            "tokens per minute (TPM) budget. Wait about a minute and try again."
        )
    if status == 413:
        return "Groq rejected the request as too large (HTTP 413)."
    return f"Groq request failed ({type(exc).__name__})."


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
    failure (missing key, network, auth, rate limit, timeout) returns an error
    result with ``mode`` set to ``"error"`` and a user-facing ``error`` message.
    Never silently substitutes rule-based output.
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
                    "content": _SYSTEM_PROMPT,
                },
                {
                    "role": "user",
                    "content": (
                        "Answer from these aggregates only:\n"
                        + json.dumps(
                            _aggregate_facts(question, analysis),
                            separators=(",", ":"),
                        )
                    ),
                },
            ],
            temperature=0.2,
            max_completion_tokens=GROQ_MAX_COMPLETION_TOKENS,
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
        choice = response.choices[0]
        finish_reason = getattr(choice, "finish_reason", None)
        if finish_reason == "length":
            return {
                "mode": "error",
                "label": "AI-GENERATED (Groq)",
                "error": (
                    "Groq response was truncated at the "
                    f"{GROQ_MAX_COMPLETION_TOKENS}-token completion limit."
                ),
                "answer": None,
                "question": question,
                "facts_used": [],
            }
        message = choice.message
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
            "error": _groq_error_message(exc),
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

    return {
        "mode": "groq",
        "label": f"AI-GENERATED (Groq · {model})",
        "answer": text,
        "question": question,
        "facts_used": ["aggregates_only"],
        "error": None,
    }
