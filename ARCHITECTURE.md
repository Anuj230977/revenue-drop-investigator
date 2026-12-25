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
        |-- uploads.py    streaming upload limits, safe names, byte-preserving store
        |-- importer.py   CSV -> validated tables in DuckDB
        |-- analytics.py  Pandas/NumPy metric engine
        |-- explain.py    rule-based analyst + fact validators
        `-- gemini_client.py  optional google-genai call (aggregates only)
        |
        v
DuckDB  backend/data/analytics.duckdb  (+ preserved raw uploads)
```

## Import flow

1. `POST /api/import` streams each uploaded file in 1 MB chunks to
   `backend/data/uploads/<import_id>/<safe-basename>`. The extension, file
   count, per-file limit (`MAX_UPLOAD_MB`) and batch total limit
   (`MAX_UPLOAD_TOTAL_MB`) are checked while streaming; a file is never read
   completely into memory first. The exact uploaded bytes are preserved.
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
| `POST /api/import` | Multi-file Olist upload (streamed) |
| `GET /api/imports` | Import history |
| `POST /api/imports/{id}/activate` | Switch the active dataset |
| `GET /api/quality` | Quality report with summary and files |
| `POST /api/analyze` | Full revenue analysis |
| `GET /api/categories` | Category contribution view |
| `GET /api/regions` | Regional contribution view |
| `GET /api/months` | Monthly trend and comparison |
| `POST /api/explain` | AI analyst (rule-based unless live Gemini enabled) |
| `GET /api/export/report.md` | Markdown report (409 without a comparison) |
| `GET /api/export/bundle` | JSON bundle (409 without a comparison) |
| `GET /api/export/analysis.csv` | Category and state contributions (409 without a comparison) |
| `GET /api/export/quality` | Quality issues CSV (always available) |

CORS is restricted to local origins by default (`CORS_ORIGINS` overrides it),
and only `content-type` request headers are allowed. Unexpected server errors
are logged server-side and returned as a safe generic message.

## AI

`gemini_client.py` sends only month totals, order counts, AOV, decomposition
effects and per-slice GMV. It never sends customer ids, order ids or raw rows,
and it does not call Gemini at all when there is no valid comparison. A live
call requires `GEMINI_API_KEY` plus `GEMINI_ALLOW_LIVE=1`, so development and
tests never spend quota. Returned text is validated against the fact table:
unsupported amounts (including comma/space/decimal variants), wrong
percentages, unknown state codes, date/year spans and contradicted directions
cause rejection, and the labelled rule-based answer is returned instead.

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
