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

from .config import (
    DEFAULT_GROQ_MODEL,
    GROQ_API_KEY,
    GROQ_MAX_COMPLETION_TOKENS,
    GROQ_MODEL,
)

# Completion-token cap and model limits live in config.py so the request,
# response metadata and documentation share one source of truth. 8192 tokens is
# verified supported by both the default model (llama-3.1-8b-instant, max
# output 131,072) and openai/gpt-oss-120b (max output 65,536), and leaves ample
# room in the 131,072-token context window for the prompt and aggregate facts.
__all__ = [
    "GROQ_MAX_COMPLETION_TOKENS",
    "explain_with_groq",
    "is_configured",
]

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

_CONTEXT_LIMIT_RE = re.compile(
    r"context[ _-]?length|context window|maximum context|too many tokens|"
    r"reduce the length of the messages|exceeds the model'?s? maximum",
    re.IGNORECASE,
)

_TRUNCATION_FINISH_REASONS = {"length", "max_tokens", "max_completion_tokens"}


def _coerce_token_count(value: Any) -> int | None:
    """Return a non-negative integer token count, or None for missing/invalid."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int) and value >= 0:
        return value
    return None


def _usage_field(usage: Any, key: str) -> Any:
    if isinstance(usage, dict):
        return usage.get(key)
    return getattr(usage, key, None)


def _extract_usage(response: Any) -> dict[str, int | None] | None:
    """Extract actual Groq usage metadata without inventing missing values.

    Returns ``None`` when the response has no usable usage metadata. Prompt and
    completion tokens are only derived when both are present and Groq omitted
    the total; remaining completion budget is the configured completion cap
    minus actual completion tokens (never remaining context-window capacity).
    """
    usage = getattr(response, "usage", None)
    if usage is None:
        return None
    prompt_tokens = _coerce_token_count(_usage_field(usage, "prompt_tokens"))
    completion_tokens = _coerce_token_count(_usage_field(usage, "completion_tokens"))
    total_tokens = _coerce_token_count(_usage_field(usage, "total_tokens"))
    if prompt_tokens is None and completion_tokens is None and total_tokens is None:
        return None
    if total_tokens is None and prompt_tokens is not None and completion_tokens is not None:
        total_tokens = prompt_tokens + completion_tokens
    remaining_completion_tokens = None
    if completion_tokens is not None:
        remaining_completion_tokens = max(0, GROQ_MAX_COMPLETION_TOKENS - completion_tokens)
    return {
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": total_tokens,
        "remaining_completion_tokens": remaining_completion_tokens,
    }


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
    if "context_length_exceeded" in lowered or (
        status in (400, None) and _CONTEXT_LIMIT_RE.search(detail)
    ):
        suffix = f" (HTTP {status})" if status else ""
        return (
            f"Groq rejected the request because the prompt and analytics context exceed the "
            f"model's context window{suffix}. Reduce the question length or narrow the filters, "
            "then try again."
        )
    if status in (401, 403):
        return (
            f"Groq authentication failed (HTTP {status}). Check GROQ_API_KEY on the backend."
        )
    if status == 413:
        return "Groq rejected the request as too large (HTTP 413)."
    if status == 429:
        return "Groq rate limit exceeded (HTTP 429). Wait about a minute and try again."
    if status == 404:
        return (
            "Groq rejected the request because the configured model is unavailable (HTTP 404). "
            "Check GROQ_MODEL on the backend."
        )
    return f"Groq request failed ({type(exc).__name__})."


def is_configured() -> bool:
    """True when a Groq API key is present in the environment.

    This only reports configuration status, not reachability. A configured key
    does not guarantee the Groq service is reachable or that the model is
    available to the account.
    """
    return bool(os.environ.get("GROQ_API_KEY", GROQ_API_KEY).strip())


def _groq_result(
    question: str,
    *,
    mode: str = "error",
    label: str = "AI-GENERATED (Groq)",
    answer: str | None = None,
    error: str | None = None,
    warning: str | None = None,
    usage: dict[str, int | None] | None = None,
    truncated: bool = False,
    truncation_reason: str | None = None,
    model: str | None = None,
) -> dict:
    return {
        "mode": mode,
        "label": label,
        "answer": answer,
        "question": question,
        "facts_used": ["aggregates_only"] if mode in ("groq", "truncated") else [],
        "error": error,
        "warning": warning,
        "truncated": truncated,
        "truncation_reason": truncation_reason,
        "usage": usage,
        "model": model,
        "max_completion_tokens": GROQ_MAX_COMPLETION_TOKENS,
    }


def explain_with_groq(question: str, analysis: dict) -> dict:
    """Generate an AI explanation using the Groq API.

    Returns a dict with ``mode`` set to ``"groq"`` on success or ``"truncated"``
    when Groq stopped at the completion limit (preserving any partial text plus
    a warning and usage metadata). On any failure (missing key, network, auth,
    context limit, rate limit, timeout) returns an error result with ``mode``
    set to ``"error"`` and a user-facing ``error`` message. Never silently
    substitutes rule-based output or switches models.
    """
    if not analysis.get("comparison"):
        return _groq_result(
            question,
            error="No complete-month comparison is available.",
        )

    api_key = os.environ.get("GROQ_API_KEY", GROQ_API_KEY).strip()
    if not api_key:
        return _groq_result(
            question,
            error="Groq is not configured. Set GROQ_API_KEY in the backend environment.",
        )

    model = GROQ_MODEL or DEFAULT_GROQ_MODEL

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
        usage = _extract_usage(response)
        if not response.choices or len(response.choices) == 0:
            return _groq_result(
                question,
                error="Groq returned no response choices.",
                usage=usage,
                model=model,
            )
        choice = response.choices[0]
        raw_finish_reason = getattr(choice, "finish_reason", None)
        finish_reason = (
            str(raw_finish_reason).strip().lower()
            if raw_finish_reason is not None
            else None
        )
        message = getattr(choice, "message", None)
        content = getattr(message, "content", None)
        text = content.strip() if isinstance(content, str) and content.strip() else None
        completion_detail = ""
        if usage and usage.get("completion_tokens") is not None:
            completion_detail = (
                f" Actual completion tokens: {usage['completion_tokens']:,}."
            )
        if finish_reason in _TRUNCATION_FINISH_REASONS:
            if text:
                warning = (
                    f"Groq response was truncated at the "
                    f"{GROQ_MAX_COMPLETION_TOKENS:,}-token completion limit and may be "
                    f"incomplete.{completion_detail} Treat the partial report below as "
                    "incomplete."
                )
            else:
                warning = (
                    f"Groq response was truncated at the "
                    f"{GROQ_MAX_COMPLETION_TOKENS:,}-token completion limit before any "
                    f"text was returned.{completion_detail} The report is incomplete."
                )
            return _groq_result(
                question,
                mode="truncated",
                label=f"AI-GENERATED (Groq · {model}) · TRUNCATED",
                answer=text,
                warning=warning,
                usage=usage,
                truncated=True,
                truncation_reason=finish_reason,
                model=model,
            )
        if not text:
            return _groq_result(
                question,
                error="Groq returned an empty answer.",
                usage=usage,
                model=model,
            )
    except ImportError:
        return _groq_result(
            question,
            error="Groq SDK is not installed.",
            model=model,
        )
    except Exception as exc:  # network, quota, auth, model, context, timeout errors
        return _groq_result(
            question,
            error=_groq_error_message(exc),
            model=model,
        )

    return _groq_result(
        question,
        mode="groq",
        label=f"AI-GENERATED (Groq · {model})",
        answer=text,
        usage=usage,
        model=model,
    )
