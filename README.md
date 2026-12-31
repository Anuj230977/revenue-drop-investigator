# Revenue Drop Investigator

Revenue Drop Investigator is an e-commerce revenue investigation tool developed and tested using the Brazilian Olist E-Commerce dataset. It supports Olist-compatible CSV files that follow the expected file structure, column names and relationships.

A local Python API (FastAPI, DuckDB, Pandas/NumPy) computes every metric; the React 19 + Recharts frontend only renders API results. The question it answers: merchandise GMV moved between two complete months, how much of the change came from order volume, how much from average order value, and which categories and states carry the change?

## Supported data scope

- **Reference dataset:** the Brazilian Olist E-Commerce dataset (Kaggle). The repository does not include the real Olist files; the app runs on a clearly labelled deterministic synthetic Olist-shaped demo dataset until you upload CSVs.
- **Compatibility:** Olist-compatible CSV files that follow the expected file structure, required column names and relationships may work. This is not a universal CSV importer: arbitrary company CSVs are not universally supported, there is no custom column mapping, and no support is claimed for arbitrary retail, POS, CRM or ERP exports.
- **Classification:** revenue files are identified by their header columns, not by their file name. A file is assigned to the kind with the highest share of that kind's required columns, provided at least half of the required columns are present. A file is assigned to that kind even if some required columns are missing, so the error can name the missing columns. The first matching kind in the internal order (`orders`, `items`, `payments`, `customers`, `products`, `translation`) wins a tie.
- **Required inputs:** both the `orders` and `items` files are required. Each of the other four files is optional.
- **Size in practice:** the importer was developed and tested against the Olist schema and the synthetic dataset; it has not been tested against arbitrary large or unusual company exports.

### Files and columns

| Kind | Canonical Olist file name | Required file? | Validated required columns | Role |
| --- | --- | --- | --- | --- |
| orders | `olist_orders_dataset.csv` | Yes | `order_id`, `customer_id`, `order_status`, `order_purchase_timestamp` | Order id, customer id, status, purchase timestamp |
| items | `olist_order_items_dataset.csv` | Yes | `order_id`, `order_item_id`, `product_id`, `price`, `freight_value` | Item price, freight, product id |
| payments | `olist_order_payments_dataset.csv` | No | `order_id`, `payment_sequential`, `payment_type`, `payment_value` | Reconciliation only; never joined into item revenue |
| customers | `olist_customers_dataset.csv` | No | `customer_id`, `customer_state` | Customer state for regional attribution |
| products | `olist_products_dataset.csv` | No | `product_id`, `product_category_name` | Product category |
| translation | `product_category_name_translation.csv` | No | `product_category_name`, `product_category_name_english` | English category labels |

Only the required columns above are validated and projected into the cleaned tables. Additional columns are tolerated and left only in the preserved raw upload. The standard Olist optional columns in that category are:

- orders: `order_approved_at`, `order_delivered_carrier_date`, `order_delivered_customer_date`, `order_estimated_delivery_date`
- items: `seller_id`, `shipping_limit_date`
- customers: `customer_unique_id`, `customer_zip_code_prefix`, `customer_city`
- products: `product_name_lenght`, `product_description_lenght`, `product_photos_qty`, `product_weight_g`, `product_length_cm`, `product_height_cm`, `product_width_cm`
- payments and translation: no optional columns are listed in the importer

Optional files behave as follows:

- With no `customers` file (or a customer/state missing from it), every affected order rolls up under `UNASSIGNED`; totals still reconcile.
- With no `products` file (or a product/category missing from it), every affected item rolls up under `unassigned`; totals still reconcile.
- With no `translation` file, the original category name is used. With a translation file, the English name is used when present, otherwise the original category name is kept.
- With no `payments` file, payment reconciliation is reported as unavailable (`payments_available: false`, `payment_gap: null` in the quality summary) and the UI shows `n/a`, not zero or a negative gap. The same unavailable state also results when a payments file is present but yields zero stored payment rows (for example a header-only file, or rows that are all invalid or unmatched). In that case `missing_payments` is not recorded because the file is only treated as missing when it was not supplied; the supplied file's own warnings (such as `empty_file`, `invalid_payment` or `unmatched_payment`) describe what happened instead.
- A file with a header but no data rows is accepted with an `empty_file` warning; it contributes no rows. This applies to any kind, including the required orders or items files: the import can succeed with empty stored tables and therefore no complete months to compare.

### Unsupported and supplementary Olist files

These canonical supplementary Olist files are not used for revenue metrics:

- `olist_order_reviews_dataset.csv`
- `olist_sellers_dataset.csv`
- `olist_geolocation_dataset.csv`
- `olist_closed_deals_dataset.csv`
- `olist_marketing_qualified_leads_dataset.csv`
- `olist_mql_dataset.csv`

They are accepted, stored verbatim and ignored with an `unsupported_file` warning. Header heuristics also recognize review files (`review_id` with `review_score`, or `review_id` with `order_id`), seller files (`seller_id`) and geolocation files (`geolocation_zip_code_prefix`, or `geolocation_lat` plus `geolocation_lng`). Any other basename starting with `olist_` and ending with `.csv` that is not one of the six canonical revenue filenames is also treated as an unrecognised supplementary Olist file and ignored with a warning. Supplementary files are not added to the quality report's ingested-file list and do not affect metrics.

A second file of the same revenue kind is ignored with a `duplicate_file` warning; the first one seen is used. Supplementary files are not deduplicated by kind; each recognised one is listed individually and ignored with its warning.

Any other `.csv` is rejected with a `/api/import` error naming the file and listing the expected canonical files. If a file is classified into a kind (at least half of that kind's required columns present) but lacks some required columns, the error names the missing columns. If either `orders` or `items` is absent after classification, the import is rejected with a message naming `olist_orders_dataset.csv` and `olist_order_items_dataset.csv`. A rejected batch is not partially applied and the existing active dataset is left unchanged.

### Relationships and cleaning rules

- The analysis fact frame is `items INNER JOIN orders ON order_id`, then `LEFT JOIN customers ON customer_id`, then `LEFT JOIN products ON product_id`. An item whose order is missing from the valid orders set is excluded (`unmatched_item`). Item prices are summed as merchandise GMV; freight is summed separately as shipping.
- Payments are stored separately and summed for the orders included in a comparison. They are never joined to item rows, so multi-row payments cannot multiply GMV. Payments whose order is missing from the valid orders set are ignored for reconciliation (`unmatched_payment`).
- Orders: invalid rows (blank `order_id` or unparseable purchase timestamp) are excluded. Duplicate `order_id` rows keep the row with the earliest valid purchase timestamp, then file order; differences in customer or status are counted as `conflicting_order`.
- Items: invalid rows are excluded first (`order_id` blank, price missing/non-numeric/non-finite or `<= 0`, freight negative/non-numeric/non-finite when present). Rows with missing freight keep their price and count as zero shipping (`missing_freight`). Remaining duplicates keep the first valid row by `(order_id, order_item_id)`, or by `(order_id, product_id, price, coalesce(freight, -1))` when `order_item_id` is blank. An invalid duplicate therefore never hides a valid row; disagreements on nonblank item ids are counted as `conflicting_item`.
- Payments: missing order id or non-numeric/negative values are ignored (`invalid_payment`). Valid rows are deduplicated by `(order_id, payment_sequential)`, or `(order_id, payment_type, payment_value)` when the sequence is blank; conflicts are counted.
- Customers: rows without `customer_id` are excluded. Remaining rows keep the first row per `customer_id`; blank states are kept and later rolled up as `UNASSIGNED`. Missing customers are warned with `unmatched_customer`.
- Products and translation: product rows without `product_id` are excluded; translation rows are kept only when both category and English names are nonblank (incomplete translation rows are dropped silently). Duplicates keep the first row and conflicts are counted. Products with no category are kept and rolled up as `unassigned` (`missing_category`); products missing from the products file are warned with `unmatched_product`. A supplied translation file that lacks a product's category produces `missing_translation`, and the original category is kept.
- Missing customer/state or product/category labels never become the literal text `nan`.

Every recorded warning or exclusion is counted in the quality report with a code, severity, count and explanation. Excluded rows remain in the preserved original CSV files.

### Encodings, upload limits and failure behavior

- Files must have a `.csv` extension (case-insensitive). They are parsed as comma-separated CSV with a header row. PDF, Excel, JSON and other formats are not accepted.
- UTF-8 is used directly and UTF-8 with BOM works. A file that is not valid UTF-8 is decoded as Latin-1 into a temporary UTF-8 copy in the OS temp directory for parsing; the stored original is untouched and the temporary copy is deleted after use. Other encodings are not guaranteed.
- The raw request body for `POST /api/import` is capped before multipart parsing by `UploadBodyLimitMiddleware` at `MAX_UPLOAD_TOTAL_BYTES + 16 KiB + (MAX_UPLOAD_FILES x 1 KiB)` (default 300 MB + 36 KiB). Content-Length is used as an early hint and actual received bytes are counted too, so chunked or misdeclared requests are rejected with HTTP 413 without buffering the body. The middleware applies only to `POST /api/import`.
- Accepted streams are stored under `DATA_DIR/uploads/<import_id>/` (default `backend/data/uploads/`) in 1 MiB chunks. The default limits are per file `MAX_UPLOAD_MB=50` MB, batch total `MAX_UPLOAD_TOTAL_MB=300` MB (6 x per-file), and at most `MAX_UPLOAD_FILES=20` files. The per-file and total limits are checked during the copy and abort as soon as a limit is crossed; a storage validation failure returns HTTP 400.
- Stored names are reduced to a safe base name (path prefix removed, forbidden/control characters replaced with `_`, leading/trailing dots and spaces trimmed, Windows reserved names prefixed with `_`, collisions suffixed), so a name such as `..\..\x.csv` cannot escape the upload directory. The exact uploaded bytes are preserved.
- Zero-byte or whitespace-only files and files containing NUL bytes are rejected; a CSV with a nonblank header row but no data rows is accepted with an `empty_file` warning. `accept=".csv,text/csv"` in the browser is only a picker hint; the server validates the `.csv` extension and content.
- Any upload-storage or API import failure cleans up any upload folder created for that import; a database persistence failure rolls back the transaction and removes the folder. The previous active dataset remains active.
- A successful import becomes the active dataset. Older imports remain stored as inactive history and can be activated again from Data quality.

## What it does

The page has eight tabs, in this order: **Overview**, **Dashboard**, **Revenue**, **Categories**, **Regions**, **AI analyst**, **Data quality**, **Exports**. Global filters above the tabs select baseline month, comparison month, category, state and order status.

| Area | Behaviour |
| --- | --- |
| Import | Recognises Olist-compatible revenue CSVs by header columns, validates required schemas, stores uploads locally in bounded chunks, removes duplicate rows, validates relationships, records SHA-256 checksums for used files and preserves original bytes. |
| Storage | Local DuckDB file (default `backend/data/analytics.duckdb`, under `DATA_DIR`), tagged per import so activating or re-uploading a dataset never double counts. |
| Overview | Four KPIs (merchandise GMV, change, orders, AOV), a monthly GMV/shipping line chart and a monthly table with growth and complete/incomplete coverage. |
| Dashboard | Five KPIs (merchandise GMV, GMV change, total orders, AOV and separate shipping), four monthly trend charts (GMV, orders, AOV, shipping) and two current-month contribution bar charts (top 10 categories and top 10 states by current GMV). All values come from the analysis API. |
| Revenue | Volume/ticket KPIs, the symmetric decomposition chart and reconciliation check, orders/AOV/shipping/payments figures, and a monthly GMV trend chart marking incomplete months. |
| Categories | Category count, largest negative and positive category contributions, a contribution bar chart and a baseline/current/delta/share table. |
| Regions | State count, largest negative state contribution, a contribution bar chart and a baseline/current/delta/share table using customer state (`UNASSIGNED` when missing). |
| AI analyst | An optional Groq-backed Markdown report and an independent deterministic rule-based analyst. Both require two complete months and are only called when you click their button. |
| Data quality | Stored-row and payment-gap KPIs, CSV upload and synthetic demo restore controls, quality issue table, file checksums, import history with activation, and metric definitions. |
| Exports | Downloads generated by the API from the same calculations: Markdown report, JSON bundle, contributions CSV and quality CSV. |

### Filters, months and comparisons

- The default order status is `delivered`. The UI selects one status; the API accepts a comma-separated list. Other statuses are excluded unless selected.
- A month is complete when the dataset as a whole covers the whole calendar month: the earliest purchase day is on or before the first day of that month and the latest purchase day reaches the last calendar day. Completeness is global, not recomputed from filtered rows, so filtering to one state or status cannot make a partial month look complete. A dataset starting mid-month never marks that first month complete.
- With no month selection, the API compares the last two complete months for the current filters. If only one month is selected, the API fills the other from the latest different complete month. Changing a filter while months are on auto asks the API to auto-select again instead of reusing stale months.
- Incomplete months remain in the trend table and charts and are labelled `Incomplete`; growth is suppressed for them. Month-over-month growth is computed only for consecutive complete months with a positive previous GMV.
- An explicitly requested month that is unknown, incomplete, has no data under the current filters, or equals the other month is rejected with `comparison: null` and a clear `error`. The app never silently substitutes another month.
- Incomplete months and missing payments are not hidden: the Monthly table marks coverage, the Revenue and Data quality views show payment reconciliation as `n/a` when unavailable, and the Markdown report contains explicit notices.
- On first load the page asks `/api/health`; if no dataset is active it loads the synthetic demo automatically. **Restore demo data** loads a fresh synthetic import. Uploading a dataset or restoring the demo resets filters to delivered/all categories/all states/auto months.

### Dashboard details

The Dashboard is the second tab and does not make a separate request: it renders the current `/api/analyze` response and therefore follows the same global filters. With a comparison it shows five KPIs and two current-month contribution bar charts; the charts show up to the 10 largest API rows by current GMV (alphabetical key on ties) and state how many rows are shown out of the API rows. Without a comparison it shows the API error/no-comparison panel and still renders the monthly trend charts if the API returned monthly rows. A `Refreshing dashboard...` status appears while a filter refresh is loading.

**Dashboard motion and visual presentation.** The Dashboard uses scroll-triggered reveal animations (CSS-driven, `prefers-reduced-motion` respected) so content fades and slides into view as the user scrolls. Visitors with `prefers-reduced-motion: reduce` see all content immediately without animation. The **Accounting Bridge** section animates the symmetric decomposition step-by-step (volume effect → ticket effect → reconciliation check) and only starts when the section scrolls into view. A sticky **section navigation rail** on the right highlights the current Dashboard section (Accounting bridge, Revenue performance, Monthly orders, Monthly AOV, Monthly shipping) and allows direct jumps; on mobile it collapses into the top of the section.

**Global filters panel.** The global filters (baseline month, comparison month, category, state, status) are collapsible — click the chevron to show or hide the panel. The collapsed state persists in `localStorage` so the preference survives reloads. The panel also includes a **Reset** button that restores the default filters (delivered/all/all/auto months).

### Exports

All exports are downloaded from API endpoints, not generated in the browser.

| Export | Endpoint | Contents | Without a comparison |
| --- | --- | --- | --- |
| Markdown report | `GET /api/export/report.md` | Dataset label, synthetic notice, active filters, headline metrics, symmetric decomposition, category and state contribution tables, payment reconciliation or missing-payments notice, quality issues, metric definitions and a closing causal caveat | Returns HTTP 200 with the dataset/filter header and the API's error/no-comparison message and no metric tables |
| JSON bundle | `GET /api/export/bundle` | `generated_at`, full `analysis` payload, `quality` report and import history | Returns HTTP 200 with `analysis.comparison: null` and `analysis.error` |
| Contributions CSV | `GET /api/export/analysis.csv` | Header `slice,key,baseline_gmv,current_gmv,delta_gmv,share_of_delta`; one row per category and state | Returns HTTP 404 with the analysis error |
| Quality CSV | `GET /api/export/quality` | Header `code,severity,count,detail`; one row per recorded issue | Always available; with no dataset it returns the header only |

The Exports tab disables the report, bundle and contributions links in the UI when there is no comparison, while the quality CSV link always stays active. The API behaviour above is what direct endpoint calls return. The contributions CSV neutralizes user-controlled category/state text labels that begin with a spreadsheet formula prefix (`=`, `+`, `-`, `@`, tab, CR, LF) by prefixing an apostrophe; numeric fields are not changed. The quality CSV is written directly from stored issue fields and is not passed through that neutralizer. When `payments_available` is false, the Markdown report prints the fixed notice "No payments file was imported" even if the cause was a present payments file with zero valid rows.

## Quick start

Prerequisites: Python 3.10+ (tested with 3.12.4) and Node.js 22.12+ (required by the installed TanStack Start/Vite versions; tested with Node 24.4.1). Install Python packages into a project-local `.venv`.

### Windows PowerShell

```powershell
# From the project root
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm install

# Optional: copy the template to configure Groq or local limits.
Copy-Item .env.example .env

.\start.bat
# or: .\.venv\Scripts\python.exe run.py
```

`start.bat` and `run.py` use `.venv\Scripts\python.exe` when the project-local virtual environment exists. They start:

- API: `http://127.0.0.1:8000` (Swagger docs at `http://127.0.0.1:8000/docs`)
- Web app: `http://127.0.0.1:8080`

Both bind to loopback (`127.0.0.1`) by default. The browser opens automatically unless `--no-browser` is passed. Press `Ctrl+C` in the terminal to stop both child processes. Alternatives: `.\start.bat --api-only` for the API only, or `.\start.bat --no-browser` to skip opening a browser.

### Configuration and environment files

- All settings have local defaults. No `.env` file is required for local use.
- `.env` files are gitignored; `.env.example` is the template and contains an empty `GROQ_API_KEY` plus a fake placeholder only in a comment. Never commit a real key.
- `run.py` (used by `start.bat` and `startup.sh`) loads the project-root `.env` and passes those values to both child processes; real environment variables always win. Changes require a restart. **Port overrides (`BACKEND_PORT`, `WEB_PORT`) should be set in the shell before launching:** `run.py` computes its listener ports at import before loading the root `.env`, so values only in `.env` can leave `run.py` waiting on default ports while a child process uses the `.env` values.
- When the API is started directly with `uvicorn`, `backend/app/config.py` loads `backend/.env` at import (again without overriding real environment variables). A standalone `npm run dev` does not load the project-root `.env` itself. `run.py` starts the API on `127.0.0.1` using its import-time `BACKEND_PORT`; `vite.config.ts` reads `WEB_HOST`, `WEB_PORT` and `BACKEND_PORT` (defaulting to loopback). `BACKEND_HOST` is read by `config.py`/`serve()`, not by `run.py`, which passes `127.0.0.1` explicitly.
- The backend reads `GROQ_API_KEY` and `GROQ_MODEL` (see below). `GROQ_API_KEY` is checked from the environment on status/explain calls; `GROQ_MODEL` is read when `config.py` is imported. `GEMINI_API_KEY` and `GEMINI_MODEL` exist only for the legacy unused Gemini helper and are not needed.

### macOS / Linux

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
npm install
./startup.sh          # or: python3 run.py
```

`startup.sh` uses `.venv/bin/python` (or `.venv/Scripts/python.exe`) when present. Both servers bind to `127.0.0.1` by default.

On first run the page loads a clearly labelled **synthetic demo dataset** (`SYNTHETIC DEMO DATA`, shown with a "Synthetic demo data - not real customers" badge). It is not real customer data.

## Using your own data

Open **Data quality -> Upload CSVs** and select the files together. Include `olist_orders_dataset.csv` and `olist_order_items_dataset.csv` at minimum; add payments, customers, products and the category translation if available. The importer classifies files by columns, so names are not strictly required to match the canonical names, but canonical Olist schema files are the tested input.

Upload rules, classification, optional columns, relationships, encodings and limits are documented under [Supported data scope](#supported-data-scope). In short:

- `.csv` only; 50 MB per file, 300 MB total and 20 files by default; the raw upload request is bounded before parsing and returns HTTP 413 when oversized.
- Originals are preserved under `DATA_DIR/uploads/<import_id>/`; files are stored under safe base names and are never executed.
- Missing or incompatible required columns, unknown CSV files, missing orders/items, zero-byte/whitespace-only or NUL-containing files, and size/count violations reject the batch (cleaning up any upload folder already created); the current dataset stays active. A header-only CSV is not rejected: it imports zero rows with an `empty_file` warning.
- Duplicate rows and orphan rows are excluded or counted rather than double-counted.

## Optional Groq AI Analyst

The optional Groq AI Analyst is disabled when no backend key is configured. It is never called automatically: a request is sent only when you click **Ask AI Analyst (Groq)** or call `POST /api/explain` without a `rule:` prefix.

1. Copy `.env.example` to project-root `.env` (or use `backend/.env`/exported environment variables when starting `uvicorn` directly).
2. Set `GROQ_API_KEY` to your own key in the backend environment. Keep it on the backend: never put it in frontend code, commit it, or expose it to the browser.
3. Optionally set `GROQ_MODEL`; when unset or empty the backend requests `llama-3.1-8b-instant`. `explain_with_groq` uses the model value loaded when `config.py` is imported, while `GET /api/groq/status` reads `GROQ_MODEL` from the current process environment; restart after changing the model so the status and the actual request agree.
4. Restart with `.\start.bat` (or `run.py`). `GET /api/groq/status` returns only `configured`, the trimmed `GROQ_MODEL` override (`null` when unset or empty) and `max_completion_tokens`, never the key. A key is checked on each status/explain call, but `.env` files are only loaded when the process starts.

**Verified model limits and completion cap.** Per the official Groq model documentation (checked 2026-12-31), `llama-3.1-8b-instant` has a 131,072-token context window and 131,072-token maximum output, and `openai/gpt-oss-120b` has a 131,072-token context window and 65,536-token maximum output. The centralized completion cap `config.GROQ_MAX_COMPLETION_TOKENS` is **8,192 tokens** (previously 1,536), well below the smaller verified output limit and leaving ample room in the context window for the system prompt and aggregate facts. These limits are recorded in `config.GROQ_VERIFIED_MODEL_LIMITS`; a `GROQ_MODEL` override outside the verified list is not verified by this project and must support an 8,192-token completion cap.

The AI analyst tab has two independent actions:

- **Ask AI Analyst (Groq)** - enabled only when a valid comparison exists and the backend reports a Groq key. It sends the aggregate-only payload plus the question you typed (or selected preset) to Groq. On success the answer is labelled `AI-GENERATED (Groq · <model>)`, rendered as Markdown, and accompanied by the actual Groq token usage for that request: input/prompt tokens, output/completion tokens, total tokens, the configured max completion tokens and the remaining completion budget. Missing usage metadata is shown as `Not reported` rather than guessed. A truncated reply is labelled and flagged as incomplete while preserving any partial report.
- **Generate Rule-Based Analysis** - always available when a comparison exists, regardless of key. It sends the same question with a `rule:` prefix, runs the deterministic analyst in `backend/app/explain.py`, makes no model or network call, and is labelled `RULE-BASED (no model called)`.

### What is sent and how the answer is produced

- The Groq request contains only aggregate statistics and the question text: baseline/current month names and incomplete flags; GMV, order counts, AOV, shipping totals and deltas; volume and ticket effects; reconciliation flag and payment total for included orders; per-category and per-state baseline/current/delta GMV and shares; complete-month trend rows (month, GMV, orders, AOV); and active status/category/state filters. It contains no customer ids, order ids or raw dataset rows from the dataset. The typed question is free text sent to Groq, so do not type customer or order identifiers into it.
- If there is no valid comparison, the model is not called; `explain_with_groq` returns an explicit error response instead. The UI also disables both analyst buttons in that state.
- The system prompt asks for a concise Markdown investigation report with exactly these level-2 sections, in this order:
  1. `## Executive Summary`
  2. `## Observed Data`
  3. `## Main Contributors`
  4. `## Possible Explanations`
  5. `## Recommended Investigation`
  6. `## Data Limitations`
- The prompt instructs the model to use only supplied JSON facts, state numbers only as written, not calculate or infer missing numbers, separate observed patterns from possible explanations, talk about hypotheses rather than proven causes, avoid customer/order details, flag incomplete months, mention only limitations specific to the supplied facts and use standard unescaped Markdown markers. Requests use compact JSON, temperature `0.2` and a completion cap of 8192 tokens (`config.GROQ_MAX_COMPLETION_TOKENS`).
- **Actual usage vs. local estimate.** The backend reads Groq's `usage` metadata (`prompt_tokens`, `completion_tokens`, `total_tokens`) and returns it as actual usage; it never invents missing counts. `remaining_completion_tokens` is `max(0, configured cap − actual completion_tokens)` and is **remaining completion budget, not remaining context-window capacity**. If Groq omits `total_tokens`, it is derived only when both actual prompt and completion counts are present. While typing, the UI shows a lightweight local estimate (~characters ÷ 4) for the typed question only, clearly labelled approximate; it makes no API call, does not block typing/submission, and does not include the system instructions or aggregated analytics context that are also sent to Groq.
- **Truncation and explicit errors.** A response with a length finish reason (`length`, `max_tokens` or `max_completion_tokens`) returns `mode: "truncated"`, a `TRUNCATED` label, `truncated: true`, a human-readable `warning` (including actual completion tokens when reported), `usage` metadata when available and any partial `answer` text. The UI marks the report as partial/incomplete rather than complete. Missing key, missing Groq SDK, network/auth/context-window/rate-limit failures (including HTTP 413 TPM limits, HTTP 401/403 authentication, HTTP 429 rate limits, HTTP 404 unavailable model and context-length rejections), no choices, empty responses and no-comparison requests return `mode: "error"` with a sanitized message and `answer: null` under the label `AI-GENERATED (Groq)`. Provider error bodies and credentials are not passed through, and there is no silent fallback or model switch. Clicking **Generate Rule-Based Analysis** is a separate explicit request.
- **There is no post-generation validator.** Success responses are returned exactly as generated and labelled `AI-GENERATED (Groq · <model>)`. There is no numerical, percentage, state-code, direction or factual validation, no claim rejection/replacement and no automatic correction. Treat the report as a labelled draft and check its figures against the computed tables, KPIs and exports.
- **Rule-based path:** `backend/app/explain.py` builds a deterministic narrative from the analysis payload only, makes no model or network call, and lists the top two category and top two state movers by absolute contribution in either direction (including positive offsets in a decline). It states observations, possible explanations and limitations, and answers state/order/category follow-up prompts. It is labelled `RULE-BASED (no model called)`.
- **Markdown rendering:** the frontend uses a small dependency-free parser/renderer (`src/lib/revenue/markdown.ts`, `src/components/markdown-report.tsx`). It normalizes CRLF and backslash-escaped Markdown markers and renders headings, paragraphs, bullet/numbered lists, bold, emphasis and inline code as React elements (never raw HTML). It intentionally supports only this report subset; Markdown tables, links, images, code fences and raw HTML are not rendered as such.

## Privacy and data lifecycle

- **Local processing.** The app has no accounts or sign-in layer. The browser calls the local FastAPI service (through the Vite `/api` proxy in development), and FastAPI/DuckDB/Pandas compute the results on the local instance. Rule-based answers stay local. Only a user-clicked Groq request sends data off the machine; its structured payload is aggregate-only and contains no customer ids, order ids or raw rows, while the free-text question is sent as whatever the user typed (so do not enter identifiers there). The Groq key is read on the backend only.
- **What is stored in the current local implementation.** Under `DATA_DIR` (default `backend/data`) the app creates:
  - `analytics.duckdb`: cleaned orders/items/payments/customers/products tables tagged by `import_id`, import history/activation state, recorded quality issues, and file metadata/SHA-256 checksums for ingested revenue files.
  - `uploads/<import_id>/`: exact uploaded bytes, including supplementary files accepted with a warning, preserved for audit.
  - `synthetic/`: CSV files generated for the synthetic demo dataset.
  Older imports are not overwritten or removed when a new upload or demo is loaded; they remain in DuckDB and their upload folders remain on disk, and can be reactivated.
- **Temporary handling and failure cleanup.** Non-UTF-8 files are transcoded into a temporary UTF-8 copy in the OS temp directory for parsing; that copy is deleted after parsing (best effort). DuckDB staging uses an in-memory connection that is closed after ingest. A failed upload/storage validation or persistence transaction removes that import's upload folder and rolls back database changes, leaving the previous active dataset intact. Transcoded temp copies are not the same thing as the preserved originals.
- **No automatic retention limit or erasure.** There is no TTL, scheduled cleanup, retention job, or delete-import endpoint. Successful uploads, old imports and preserved originals remain until the local `DATA_DIR` is removed by the operator (with the app stopped; deleting it also removes import history, uploaded originals and the synthetic files). The code does not promise immediate erasure of successfully uploaded data, browser/OS temp files outside its control, logs, or data sent to Groq. No encryption at rest, access control or backup is provided by the app.
- **Intended use versus hosting.** The intended deployment is disposable dataset analysis on a local instance: treat `DATA_DIR` as disposable working data for one investigation and clear it when finished. No external or managed database server is required, but the current implementation does persist data in the local file-based DuckDB store and upload folder described above. Hosted/multi-user behavior, ephemeral storage, managed retention or hosted erasure have not been implemented or verified in this project; the production frontend build does not include the Python API, which would need separate hosting and its own storage/retention controls.

## Tests

```powershell
$env:PYTHONPATH = (Get-Location).Path
.\.venv\Scripts\python.exe -m pytest backend/tests -q
npm test
npm run typecheck
npm run build
```

Results observed after the Dashboard, Markdown-report and Groq changes and before the documentation-only edits:

- **pytest** - `106 passed, 1 skipped, 1 warning` (the warning is a Starlette `BlockingPortal`/anyio deprecation). The skipped test is the optional real-Olist integration test: it looks for the real CSVs in `OLIST_REAL_DATA_DIR` or `backend/data/real` and skips when they are absent. The suite covers synthetic and hand-built datasets, independent pandas recomputation of GMV/orders/shipping, the hand-computed decomposition, category/region reconciliation, global completeness and strict explicit-month errors, consecutive growth, duplicate/invalid rows, relationship and NULL handling, two-file imports, missing payments, report filters, streaming upload limits and middleware, path traversal, empty/binary payloads and cleanup, supplementary vs unknown files, original-byte preservation, Latin-1 decoding, CORS, export availability, CSV formula neutralization, aggregate-only Groq payload privacy, six-section Markdown prompt, completion-token configuration and verified model limits, actual/missing usage metadata, truncation partial-output handling, sanitized auth/context/rate-limit errors, no silent fallback and rule-based mover reporting. The legacy unused `gemini_client.py` helper still has a few legacy unit tests; it is not wired into the API.
- **npm test** - the `with-app-env` wrapper test runs 4 tests and the Node test runner runs 103 app tests across API helpers, analyst usage/estimate/truncation helpers, Markdown parsing, Dashboard slice ordering and the existing platform gate/identity/path/app-data helpers: 107 passed, 0 failed.
- **npm run typecheck** and **npm run build** - verified passing on this source; `npm run build` emits the Vercel/Nitro frontend artifact under `.vercel/output/`, not a bundled Python API.
- **Browser QA** - verified on the dev stack and the built output at desktop, tablet and mobile sizes using mocked Groq responses (actual usage, missing metadata, truncated partial report and explicit error); live Groq API success was not required for those UI checks.
- `npm run lint` was not part of the final verification and has pre-existing issues in untouched platform helper files; it is not a gate for this app.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `ModuleNotFoundError: duckdb` | Install into the project venv: `.\.venv\Scripts\python.exe -m pip install -r requirements.txt`. `start.bat` uses `.venv` automatically when it exists. |
| `npm run dev` says port 8080 is in use | Stop the other process, or export `WEB_PORT` in the shell before launching (for example `$env:WEB_PORT=8090` in PowerShell). |
| API port 8000 in use | Export `BACKEND_PORT` in the shell before launching, not only in `.env`; `run.py` reads its listener port at import before loading `.env`, while the Vite proxy reads the child environment. |
| API shows `dataset_loaded: false` | Click **Restore demo data** (Data quality) or upload CSVs. |
| Upload returns `not a recognised Olist file` | Check the header row and required columns; files are matched by columns such as `order_id`, `price`, `payment_value`. Reviews/sellers/geolocation are ignored; other unknown CSVs are rejected. |
| Upload says a file looks like an Olist file but is missing columns | Add the missing columns listed in the error, or export an Olist-compatible CSV with the required schema. There is no column-mapping UI. |
| Upload returns HTTP 413 or a size/count error | The raw request exceeded the request-body cap (HTTP 413) or a per-file/batch/count limit failed during storage (HTTP 400). Raise `MAX_UPLOAD_MB`, `MAX_UPLOAD_TOTAL_MB` or `MAX_UPLOAD_FILES` in the backend environment within your own risk tolerance and restart. |
| Upload says `contains binary data` or `is empty` | The upload is zero-byte/whitespace-only or contains NUL bytes. A CSV needs at least a nonblank header row; a header-only CSV is accepted with an `empty_file` warning. Re-export the file as CSV. |
| `database is locked` | Another process is using `backend/data/analytics.duckdb`; close it. DuckDB allows one writer at a time. |
| **Ask AI Analyst (Groq)** is disabled or says Groq is not configured | Set `GROQ_API_KEY` in the backend environment (project-root `.env` with `run.py`/`start.bat`, or `backend/.env`/exported env for direct `uvicorn`) and restart. **Generate Rule-Based Analysis** still works without a key. |
| Groq request fails (auth, context limit, rate limit, timeout, empty answer) | Read the explicit error shown under the answer; check the key/model, narrow filters or shorten the question for a context-window error, or wait and retry after a rate limit. Failures never fall back silently; click **Generate Rule-Based Analysis** if you want the deterministic answer. |
| Groq response is marked truncated | The reply hit the 8,192-token completion cap and is marked partial/incomplete; actual completion tokens are shown when Groq reports them. Treat the report as incomplete and check computed tables or regenerate with a narrower question. |
| PowerShell blocks the venv activation script | You do not need activation if you call `.\.venv\Scripts\python.exe` directly. |
| Charts or comparison tabs are empty after upload | The dataset needs at least two complete calendar months for a comparison; read the message shown above the tabs. The Dashboard still shows monthly trends when available, and the Data quality tab remains usable. |
| Data is no longer needed | Stop the app and remove the local `DATA_DIR` (default `backend/data`) to remove the DuckDB store, preserved uploads and generated synthetic files. There is no in-app delete button. |

## Project layout

```
backend/app/
  analytics.py     metric engine (Pandas/NumPy), months, decomposition, slices
  uploads.py       request-body limit middleware, bounded-chunk storage, safe names
  importer.py      CSV classification, validation, dedupe, relationships, quality, history
  db.py            DuckDB connection handling (one connection per thread) and schema
  main.py          FastAPI endpoints, export generation, CORS and error handling
  schemas.py       Pydantic request models
  explain.py       deterministic rule-based analyst (no model call)
  groq_client.py   optional Groq AI Analyst integration (aggregates only)
  gemini_client.py legacy unused Gemini helper (not wired into the API)
  synthetic.py     deterministic synthetic demo dataset
  config.py        env-driven settings and limits
backend/tests/     pytest suite (synthetic, hand-built, hardening tests)
src/routes/        React application (TanStack Router + Recharts + tabs)
src/components/    MarkdownReport renderer
src/lib/revenue/   API client, types, formatting, dashboard helpers, Markdown parser
src/lib/revenue/*.test.ts  frontend API/Markdown/Dashboard tests
run.py             one-command startup (API + Vite, loopback by default)
start.bat          Windows launcher (uses .venv when present)
startup.sh         macOS/Linux/Git Bash launcher
```

## Limitations and security notes

- The importer is Olist-specific. It does not provide universal CSV support, custom column mapping, arbitrary retail/POS/CRM/ERP adapters or a schema editor.
- The analysis is aggregate accounting, not causal inference: volume/ticket effects and category/state contributions show where the arithmetic moved, not why. The AI report is not post-validated and may contain unsupported statements despite prompt instructions.
- Payments are a separate reconciliation total; no payment-type or installment analysis is implemented.
- The implementation uses local file storage and a single embedded DuckDB store; there is no multi-user access control, background job queue, automatic retention or hosted API deployment.
- Both local services default to loopback (`127.0.0.1`). CORS allows only the configured local origins by default (`CORS_ORIGINS` overrides it), and only `GET`/`POST` methods with the `content-type` header. Uploaded files are parsed as text CSV, never executed. Unexpected exceptions in `POST /api/import` are logged server-side and returned as the generic message "Import failed. The CSV files could not be processed."; there is no separate custom global 500 handler for the other routes.
- Secrets live only in gitignored `.env` files or the process environment; the Groq key is read only on the server and `.env.example` contains no real key.
- Category/state labels in the contributions CSV that begin with spreadsheet formula prefixes are neutralized; exports never include raw customer-level rows. The quality CSV is not formula-neutralized.
