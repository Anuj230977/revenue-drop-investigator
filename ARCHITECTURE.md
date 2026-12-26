# Architecture

The browser never calculates GMV. It posts filters to FastAPI. FastAPI reads
DuckDB, calculates with Pandas/NumPy, and returns aggregates. Recharts draws
those aggregates.

## Components

```
React 19 + Recharts (src/routes/index.tsx)
        |  /api/* JSON (proxied by Vite dev server)
        v
FastAPI (backend/app/main.py)
        |-- uploads.py    bounded-chunk upload limits, safe names, byte-preserving store
        |-- importer.py   CSV -> validated tables in DuckDB
        |-- analytics.py  Pandas/NumPy metric engine
        |-- explain.py    deterministic rule-based analyst (no model call)
        |-- groq_client.py  optional Groq AI Analyst call (aggregates only)
        `-- gemini_client.py legacy unused Gemini helper (not wired into the API)
        |
        v
DuckDB  backend/data/analytics.duckdb  (+ preserved raw uploads)
```

## Import flow

1. `POST /api/import` receives the multipart request and copies each uploaded
   file in 1 MB chunks to `backend/data/uploads/<import_id>/<safe-basename>`.
   The extension, file count, per-file limit (`MAX_UPLOAD_MB`) and batch total
   limit (`MAX_UPLOAD_TOTAL_MB`) are checked during that on-disk copy, not
   while the HTTP request body is still being read; an oversized request can
   therefore finish uploading before it is rejected. The copy aborts when a
   limit is crossed and the partial upload folder is removed. The exact
   uploaded bytes are preserved.
2. Each `.csv` is classified by its header columns, not its file name. The six
   Olist revenue files are recognised (orders and items are required; payments,
   customers, products and translation are optional). Known supplementary Olist
   files (reviews, sellers, geolocation, closed deals, marketing qualified
   leads) are accepted, preserved and ignored with an `unsupported_file`
   warning. Any other CSV fails with a 400 error naming the file. A second file
   for an already-seen kind is ignored with a `duplicate_file` warning.
3. Non-UTF-8 (Latin-1) files are transcoded into a temporary UTF-8 copy under
   the OS temp directory; the stored original is untouched. Parsing uses
   DuckDB `read_csv(..., all_varchar=true, normalize_names=true)` inside an
   in-memory staging connection.
4. Staging tables are cleaned deterministically:
   - Orders: valid rows first, then duplicate `order_id` keeps the row with the
     earliest valid purchase timestamp (file order breaks ties), including its
     customer and status. Conflicts are counted.
   - Items: invalid rows (missing order id, non-positive/non-numeric price,
     negative/non-numeric freight) are excluded first; duplicates are removed by
     `(order_id, order_item_id)` or by order/product/price/freight when item id
     is blank.
   - Payments, customers, products and translation are deduplicated with
     conflict counts.
   - Relationships are validated: orphan items are excluded from revenue,
     orphan payments from reconciliation, and missing customer/state or product/
     category roll up as `UNASSIGNED` / `unassigned`.
5. Clean tables are bulk-inserted into the persistent database with
   `import_id` in one transaction; the import is marked active and older
   imports become inactive, so a re-upload never double counts. If anything
   fails, the partial upload directory is removed and no rows are activated.
6. Quality issues, file checksums and row counts are stored for the report.

## Metric engine

`analytics.py` builds one item-level fact frame:

```
items -> orders (inner) -> customers (left) -> products (left)
```

Payments are loaded separately and only summed per order for reconciliation;
they are never part of the fact frame. Monthly aggregates are computed with
Pandas `groupby`, and the symmetric decomposition with NumPy:

```
dR = (N1 - N0) * (A0 + A1) / 2 + (A1 - A0) * (N0 + N1) / 2
```

The identity is exact. The API reports `reconciles` and the frontend shows the
check. Category and state contribution deltas are computed against the same
fact frame, so they add up to the total GMV change.

Month completeness is decided once per dataset: a month is complete when the
dataset covers the whole calendar month — the **global** earliest purchase day
is on or before the month's first day and the **global** latest purchase day
reaches its last calendar day. Filtering never changes completeness. This is
why a dataset starting on 2016-09-04 (real Olist) marks 2016-09 incomplete and
suppresses growth from it. Auto-selection picks the last two complete months;
an explicitly requested month that is incomplete, unknown, empty under the
filters, or equal to the other month returns `comparison: null` with a clear
`error` and never falls back silently. Month-over-month growth is only computed
for consecutive complete months.

Payment reconciliation is computed from the payments table alone. If the
import has no payments rows, the comparison sets `payments_available: false`
and the quality summary reports `payment_gap: null`, so the UI and report show
reconciliation as unavailable rather than `$0` or a negative gap equal to GMV.

Category labels are normalized null-safely: products missing entirely, blank
categories and untranslated categories all map to `unassigned` (never the
literal string `nan`). The Markdown report includes the active status, category
and state filters. The rule-based analyst lists the largest category and state
movers in either direction and only suggests looking for "negative
contributions" when a negative contribution actually exists.

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Liveness, active dataset and row counts |
| `GET /api/dataset` | Active dataset metadata, months, filter options |
| `POST /api/demo/load` | Load the labelled synthetic dataset (serialized by a lock) |
| `POST /api/import` | Multi-file Olist upload (copied to disk in bounded chunks) |
| `GET /api/imports` | Import history |
| `POST /api/imports/{id}/activate` | Switch the active dataset |
| `GET /api/quality` | Quality report with summary and files |
| `POST /api/analyze` | Full revenue analysis |
| `GET /api/categories` | Category contribution view |
| `GET /api/regions` | Regional contribution view |
| `GET /api/months` | Monthly trend and comparison |
| `POST /api/explain` | AI Analyst: Groq when configured and `rule:` is not prefixed; explicit `rule:` requests use the rule-based analyst |
| `GET /api/groq/status` | Safe Groq configuration status (`configured` flag and raw `GROQ_MODEL` override; never the key) |
| `GET /api/export/report.md` | Markdown report (409 without a comparison) |
| `GET /api/export/bundle` | JSON bundle (409 without a comparison) |
| `GET /api/export/analysis.csv` | Category and state contributions (409 without a comparison) |
| `GET /api/export/quality` | Quality issues CSV (always available) |

CORS is restricted to local origins by default (`CORS_ORIGINS` overrides it),
and only `content-type` request headers are allowed. Unexpected server errors
are logged server-side and returned as a safe generic message.

## AI

The active AI Analyst is the optional Groq integration in `groq_client.py`. It
is reached only through `POST /api/explain` for requests whose question does
not start with `rule:`, and the UI sends such a request only when the user
clicks **Ask AI Analyst (Groq)**. There is no automatic call at startup or
while browsing.

- **Configuration and gating:** a key in `GROQ_API_KEY` on the backend enables
  the AI Analyst. `GROQ_MODEL` overrides the model; when unset or empty, the
  backend requests `llama-3.1-8b-instant`. There is no separate live-call
  opt-in flag for Groq. `GET /api/groq/status` returns only whether a key is
  configured and the raw `GROQ_MODEL` override (`null` when unset), never the
  key. The UI disables **Ask AI Analyst (Groq)** when the status reports no
  key; **Generate Rule-Based Analysis** remains available without one.
- **Aggregate-only payload:** the request contains the question text, baseline
  and current month names and incomplete flags, GMV/orders/AOV/shipping totals
  and deltas, volume and ticket effects, reconciliation and payment
  aggregates, per-category and per-state contribution rows
  (baseline/current/delta/share), complete-month trend rows, and active
  filters. It contains no customer ids, order ids or raw dataset rows.
- **Comparison requirement:** `explain_with_groq` does not call Groq when there
  is no valid comparison; it returns an explicit error response instead.
- **Limits and errors:** requests use compact JSON and
  `GROQ_MAX_COMPLETION_TOKENS = 1536`. Missing key, missing SDK, network/auth/
  rate-limit failures, empty responses and responses stopped by the completion
  cap (`finish_reason == "length"`) all return `mode: "error"` with a sanitized
  message that never includes raw provider error bodies or credentials. There
  is no silent fallback to the rule-based answer.
- **No response validator:** the system prompt instructs the model to answer
  only from the supplied aggregates, not invent or infer figures, avoid causal
  claims, separate observed patterns from possible explanations, and flag
  incomplete months. Responses are returned as generated and labelled
  `AI-GENERATED (Groq · <model>)`; there is no post-generation validator for
  amounts, percentages, state codes, date spans or direction, and unsupported
  claims are not rejected or replaced.
- **Rule-based path:** `explain.py` builds a deterministic narrative directly
  from the analysis payload, makes no model or network call, and is labelled
  `RULE-BASED (no model called)`. It lists the top category and state movers in
  either direction.
- **Legacy helper:** `gemini_client.py` remains in the tree for historical
  reference but is not wired into the API or active code path. Its legacy
  config constants and unit tests are unused test-only paths and are not part
  of the current AI Analyst.

## Processes

- API: `127.0.0.1:8000` (loopback only by default; `BACKEND_HOST`/`BACKEND_PORT`)
- Web: `127.0.0.1:8080` in development, proxying `/api` to the API
  (`WEB_HOST`/`WEB_PORT`; safe default is loopback)
- `python run.py` (or `start.bat`) starts both and stops the whole child process
  tree on exit
- Production frontend build (`npm run build`) emits a Vercel/Nitro artifact in
  `.vercel/output/`; `npm run preview:restart` serves it on `127.0.0.1:8081`
  (the `scripts/preview.mjs` helper assumes a Linux `/proc` environment, so on
  Windows use `npm run build` followed by `node scripts/with-app-env.mjs vite preview`).
  The dev server and preview both proxy `/api` to the local API. The FastAPI
  `main.py` static mount only applies if a `dist/` folder exists, which the
  current Nitro preset does not produce; local one-command startup therefore
  runs the Vite dev server, and a deployed frontend would need the Python API
  hosted separately.
