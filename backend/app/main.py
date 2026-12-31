"""FastAPI application for the Revenue Drop Investigator.

All analytics run in Python (DuckDB storage, Pandas/NumPy calculations).
The React app calls these endpoints and never computes GMV itself.
"""

from __future__ import annotations

import csv
import io
import logging
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from .analytics import analyze, category_analysis, region_analysis
from .config import CORS_ORIGINS, DATA_DIR, GROQ_API_KEY, GROQ_MODEL, HOST, PORT, ROOT
from .db import connect, lock
from .explain import rule_based
from .groq_client import (
    GROQ_MAX_COMPLETION_TOKENS,
    explain_with_groq,
    is_configured as groq_is_configured,
)
from .importer import (
    ImportValidationError,
    activate_import,
    active_import_id,
    ingest_files,
    list_imports,
    quality,
    remove_import_uploads,
    save_upload_streams,
)
from .schemas import AnalyzeRequest, ExplainRequest
from .synthetic import write_synthetic
from .uploads import UploadBodyLimitMiddleware

app = FastAPI(
    title="Revenue Drop Investigator",
    version="1.1.0",
    description="Local revenue analytics for Olist-style order data.",
)
log = logging.getLogger(__name__)

app.add_middleware(UploadBodyLimitMiddleware, path="/api/import")
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["content-type"],
)


@app.exception_handler(ImportValidationError)
async def import_error_handler(_request, exc: ImportValidationError):
    return JSONResponse(status_code=400, content={"detail": str(exc)})


def _require_import() -> str:
    import_id = active_import_id()
    if import_id is None:
        raise HTTPException(404, "Load the demo dataset or upload Olist CSVs first.")
    return import_id


@app.get("/api/health")
def health() -> dict[str, Any]:
    import_id = active_import_id()
    counts = None
    if import_id:
        row = connect().execute(
            "SELECT (SELECT count(*) FROM orders WHERE import_id = ?),"
            " (SELECT count(*) FROM items WHERE import_id = ?)",
            [import_id, import_id],
        ).fetchone()
        counts = {"orders": int(row[0]), "items": int(row[1])}
    return {
        "ok": True,
        "service": "revenue-drop-investigator",
        "version": app.version,
        "dataset_loaded": import_id is not None,
        "import_id": import_id,
        "counts": counts,
    }


@app.get("/api/dataset")
def dataset() -> dict[str, Any]:
    import_id = _require_import()
    row = connect().execute(
        "SELECT label, created_at FROM imports WHERE import_id = ?", [import_id]
    ).fetchone()
    analysis = analyze(import_id, None, None, ["delivered"], "all", "all")
    return {
        "import_id": import_id,
        "label": row[0] if row else None,
        "created_at": row[1].isoformat() if row and hasattr(row[1], "isoformat") else None,
        "synthetic": analysis["synthetic"],
        "months": analysis["months"],
        "complete_months": analysis["complete_months"],
        "filter_options": analysis["filter_options"],
        "definitions": analysis["definitions"],
        "error": analysis["error"],
    }


@app.post("/api/demo/load")
def load_demo() -> dict[str, Any]:
    folder = DATA_DIR / "synthetic"
    try:
        # Serialise demo generation + ingest so concurrent first loads (e.g.
        # React StrictMode double effects) cannot write the same files or
        # create two demo imports at once.
        with lock:
            paths = write_synthetic(folder)
            saved = [(p.name, p) for p in paths.values()]
            return ingest_files(saved, "SYNTHETIC DEMO DATA")
    except ImportValidationError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/import")
async def import_csvs(files: list[UploadFile] = File(...)) -> dict[str, Any]:
    if not files:
        raise HTTPException(400, "Select at least one CSV file.")
    try:
        # Stream each upload directly to disk in bounded chunks. The file is
        # never read completely into memory before size/extension validation.
        streams = []
        for upload in files:
            await upload.seek(0)
            streams.append((upload.filename or "upload.csv", upload.file))

        def _store_and_ingest():
            import_id, saved = save_upload_streams(streams)
            try:
                return ingest_files(saved, "UPLOADED CSV", import_id=import_id)
            except Exception:
                # A rejected import leaves no orphaned copies behind.
                remove_import_uploads(import_id)
                raise

        return await run_in_threadpool(_store_and_ingest)
    except ImportValidationError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception:  # pragma: no cover - defensive
        log.exception("Import failed")
        raise HTTPException(500, "Import failed. The CSV files could not be processed.") from None
    finally:
        for upload in files:
            try:
                await upload.close()
            except Exception:
                pass


@app.get("/api/imports")
def imports() -> dict[str, Any]:
    return {"imports": list_imports(), "active_import_id": active_import_id()}


@app.post("/api/imports/{import_id}/activate")
def activate(import_id: str) -> dict[str, Any]:
    try:
        return activate_import(import_id)
    except ImportValidationError as exc:
        raise HTTPException(404, str(exc)) from exc


@app.get("/api/quality")
def get_quality(import_id: str | None = None) -> dict[str, Any]:
    try:
        return quality(import_id)
    except ImportValidationError as exc:
        raise HTTPException(404, str(exc)) from exc


@app.post("/api/analyze")
def post_analyze(body: AnalyzeRequest) -> dict[str, Any]:
    import_id = _require_import()
    return analyze(
        import_id,
        body.baseline_month,
        body.current_month,
        body.statuses,
        body.category,
        body.state,
    )


@app.get("/api/categories")
def get_categories(
    baseline_month: str | None = None,
    current_month: str | None = None,
    statuses: str = "delivered",
    state: str = "all",
) -> dict[str, Any]:
    import_id = _require_import()
    status_list = [s.strip() for s in statuses.split(",") if s.strip()] or ["delivered"]
    return category_analysis(import_id, baseline_month, current_month, status_list, state)


@app.get("/api/regions")
def get_regions(
    baseline_month: str | None = None,
    current_month: str | None = None,
    statuses: str = "delivered",
    category: str = "all",
) -> dict[str, Any]:
    import_id = _require_import()
    status_list = [s.strip() for s in statuses.split(",") if s.strip()] or ["delivered"]
    return region_analysis(import_id, baseline_month, current_month, status_list, category)


@app.get("/api/months")
def get_months(statuses: str = "delivered", category: str = "all", state: str = "all") -> dict[str, Any]:
    import_id = _require_import()
    status_list = [s.strip() for s in statuses.split(",") if s.strip()] or ["delivered"]
    result = analyze(import_id, None, None, status_list, category, state)
    return {
        "import_id": import_id,
        "months": result["months"],
        "complete_months": result["complete_months"],
        "comparison": result["comparison"],
        "error": result["error"],
    }


@app.post("/api/explain")
def post_explain(body: ExplainRequest) -> dict[str, Any]:
    """User-initiated explanation.

    A ``rule:`` request runs the deterministic rule-based analyst; other
    requests go to Groq. There is no silent fallback between the two.
    """
    import_id = _require_import()
    result = analyze(
        import_id, body.baseline_month, body.current_month, body.statuses, body.category, body.state
    )
    if body.question.strip().lower().startswith("rule:"):
        clean_question = body.question.strip()[len("rule:"):].strip()
        return rule_based(clean_question, result)
    return explain_with_groq(body.question, result)


@app.get("/api/groq/status")
def groq_status() -> dict[str, Any]:
    """Report whether Groq is configured (safe status only, no secrets).

    Reads environment variables directly so runtime changes (e.g. test
    monkeypatching) are reflected, avoiding stale module-import-time values.
    Never exposes the API key.
    """
    import os

    api_key = os.environ.get("GROQ_API_KEY", "").strip()
    model = os.environ.get("GROQ_MODEL", "").strip()
    return {
        "configured": bool(api_key),
        "model": model or None,
        "max_completion_tokens": GROQ_MAX_COMPLETION_TOKENS,
    }


# --------------------------------------------------------------------------
# Exports
# --------------------------------------------------------------------------


_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n")


def _neutralize_csv_formula(value: Any) -> Any:
    """Prefix user-controlled text that starts with a spreadsheet formula trigger."""
    if isinstance(value, str) and value.startswith(_CSV_FORMULA_PREFIXES):
        return "'" + value
    return value


def _csv_response(name: str, header: list[str], rows: list[list[Any]]) -> PlainTextResponse:
    buffer = io.StringIO()
    writer = csv.writer(buffer, quoting=csv.QUOTE_MINIMAL)
    writer.writerow(header)
    writer.writerows(rows)
    return PlainTextResponse(
        buffer.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@app.get("/api/export/quality")
def export_quality(import_id: str | None = None) -> PlainTextResponse:
    try:
        report = quality(import_id)
    except ImportValidationError as exc:
        raise HTTPException(404, str(exc)) from exc
    rows = [
        [issue["code"], issue["severity"], issue["count"], issue["detail"]]
        for issue in report["issues"]
    ]
    return _csv_response("quality_report.csv", ["code", "severity", "count", "detail"], rows)


@app.get("/api/export/analysis.csv")
def export_analysis(
    baseline_month: str | None = None,
    current_month: str | None = None,
    statuses: str = "delivered",
    category: str = "all",
    state: str = "all",
) -> PlainTextResponse:
    import_id = _require_import()
    status_list = [s.strip() for s in statuses.split(",") if s.strip()] or ["delivered"]
    result = analyze(import_id, baseline_month, current_month, status_list, category, state)
    comparison = result["comparison"]
    if not comparison:
        raise HTTPException(404, result["error"] or "No comparison available to export.")
    rows: list[list[Any]] = []
    for kind, key in (("category", "categories"), ("state", "regions")):
        for row in comparison[key]:
            share = "" if row["share_of_delta"] is None else f"{row['share_of_delta']:.6f}"
            rows.append([
                kind,
                _neutralize_csv_formula(row["key"]),
                row["baseline"],
                row["current"],
                row["delta"],
                share,
            ])
    return _csv_response(
        "revenue_analysis.csv",
        ["slice", "key", "baseline_gmv", "current_gmv", "delta_gmv", "share_of_delta"],
        rows,
    )


@app.get("/api/export/bundle")
def export_bundle(
    baseline_month: str | None = None,
    current_month: str | None = None,
    statuses: str = "delivered",
    category: str = "all",
    state: str = "all",
) -> dict[str, Any]:
    import_id = _require_import()
    status_list = [s.strip() for s in statuses.split(",") if s.strip()] or ["delivered"]
    from datetime import datetime

    return {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "analysis": analyze(import_id, baseline_month, current_month, status_list, category, state),
        "quality": quality(import_id),
        "imports": list_imports(),
    }


@app.get("/api/export/report.md")
def export_report(
    baseline_month: str | None = None,
    current_month: str | None = None,
    statuses: str = "delivered",
    category: str = "all",
    state: str = "all",
) -> PlainTextResponse:
    import_id = _require_import()
    status_list = [s.strip() for s in statuses.split(",") if s.strip()] or ["delivered"]
    result = analyze(import_id, baseline_month, current_month, status_list, category, state)
    report_quality = quality(import_id)
    text = build_markdown_report(result, report_quality)
    return PlainTextResponse(
        text,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="revenue_report.md"'},
    )


def _money(value: float | None) -> str:
    if value is None:
        return "n/a"
    sign = "-" if value < 0 else ""
    return f"{sign}${abs(value):,.2f}"


def build_markdown_report(analysis: dict[str, Any], report_quality: dict[str, Any]) -> str:
    comparison = analysis.get("comparison")
    label = analysis.get("label") or "UNKNOWN"
    filters = analysis.get("filters") or {}
    status_text = ", ".join(filters.get("statuses") or []) or "delivered"
    lines: list[str] = [
        "# Revenue Drop Investigator report",
        "",
        f"Dataset: **{label}**",
        "",
        "Synthetic demo data. Not real customers." if analysis.get("synthetic") else "Uploaded dataset.",
        "",
        f"Active filters: order status = {status_text}; category = {filters.get('category', 'all')}; "
        f"state = {filters.get('state', 'all')}",
        "",
    ]
    if not comparison:
        lines.append(analysis.get("error") or "No comparison available.")
        return "\n".join(lines) + "\n"

    lines += [
        f"Baseline month: {comparison['baseline_month']}",
        f"Comparison month: {comparison['current_month']}",
        "",
        "## Headline metrics",
        "",
        "| Metric | Baseline | Current | Change |",
        "| --- | ---: | ---: | ---: |",
        f"| Merchandise GMV | {_money(comparison['baseline_gmv'])} | {_money(comparison['current_gmv'])} | {_money(comparison['delta_gmv'])} |",
        f"| Orders | {comparison['baseline_orders']} | {comparison['current_orders']} | {comparison['delta_orders']:+d} |",
        f"| Average order value | {_money(comparison['baseline_aov'])} | {_money(comparison['current_aov'])} | {_money(comparison['delta_aov'])} |",
        f"| Shipping (separate) | {_money(comparison['baseline_shipping'])} | {_money(comparison['current_shipping'])} | {_money(comparison['delta_shipping'])} |",
        "",
        "## Volume / ticket decomposition",
        "",
        "R = N x A. Symmetric split:",
        "",
        "```",
        "dR = (N1 - N0) * (A0 + A1) / 2 + (A1 - A0) * (N0 + N1) / 2",
        "```",
        "",
        f"- Volume effect: {_money(comparison['volume_effect'])}",
        f"- Ticket effect: {_money(comparison['ticket_effect'])}",
        f"- Sum of effects: {_money(round(comparison['volume_effect'] + comparison['ticket_effect'], 2))}",
        f"- Total change: {_money(comparison['delta_gmv'])} (reconciles: {comparison['reconciles']})",
        "",
        "## Category contribution",
        "",
        "| Category | Baseline | Current | Delta | Share of change |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for row in comparison["categories"]:
        share = "n/a" if row["share_of_delta"] is None else f"{row['share_of_delta'] * 100:.1f}%"
        lines.append(
            f"| {row['key']} | {_money(row['baseline'])} | {_money(row['current'])} | {_money(row['delta'])} | {share} |"
        )
    lines += [
        "",
        "## Regional contribution",
        "",
        "| State | Baseline | Current | Delta | Share of change |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for row in comparison["regions"]:
        share = "n/a" if row["share_of_delta"] is None else f"{row['share_of_delta'] * 100:.1f}%"
        lines.append(
            f"| {row['key']} | {_money(row['baseline'])} | {_money(row['current'])} | {_money(row['delta'])} | {share} |"
        )
    lines += ["", "## Payment reconciliation", ""]
    if comparison.get("payments_available", True):
        lines.append(
            f"Payments on included orders: {_money(comparison['payment_total_on_included_orders'])}. "
            "This is a separate reconciliation figure and is not part of GMV."
        )
    else:
        lines.append(
            "No payments file was imported. Payment reconciliation is unavailable; GMV is unaffected."
        )
    lines += [
        "",
        "## Data quality",
        "",
    ]
    if report_quality.get("issues"):
        lines += ["| Code | Severity | Count | Detail |", "| --- | --- | ---: | --- |"]
        for issue in report_quality["issues"]:
            detail = issue["detail"].replace("|", "/")
            lines.append(f"| {issue['code']} | {issue['severity']} | {issue['count']} | {detail} |")
    else:
        lines.append("No quality issues were recorded for this import.")
    lines += ["", "## Metric definitions", ""]
    for key, value in analysis.get("definitions", {}).items():
        lines.append(f"- **{key}**: {value}")
    lines += [
        "",
        "Contributions are accounting decompositions. They show where the change sits, not why it happened.",
    ]
    return "\n".join(lines) + "\n"


# Serve the production frontend build when it exists (python run.py / start.bat).
_DIST = ROOT / "dist"
if _DIST.exists():
    app.mount("/", StaticFiles(directory=str(_DIST), html=True), name="web")


def serve() -> None:
    import uvicorn

    uvicorn.run("backend.app.main:app", host=HOST, port=PORT, reload=False)
