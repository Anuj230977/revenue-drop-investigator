# Requirements

## 1. Purpose and supported scope

Revenue Drop Investigator is an e-commerce revenue investigation tool developed and tested using the Brazilian Olist E-Commerce dataset. It supports Olist-compatible CSV files that follow the expected file structure, column names and relationships.

- **Reference dataset:** the Brazilian Olist E-Commerce dataset. The repository does not contain the real Olist CSVs; until CSVs are uploaded, the app runs on a clearly labelled deterministic synthetic Olist-shaped demo dataset.
- **Compatibility:** Olist-compatible CSV files that follow the expected file structure and required column names may work. This is not a universal CSV importer: arbitrary company CSVs are not universally supported, custom column mapping is not implemented, and no support is claimed for arbitrary retail, POS, CRM or ERP exports.
- **Intended deployment:** disposable dataset analysis on a local instance with a local Python API. Hosted or multi-user deployment is not implemented or verified.
- **Out of scope:** authentication/accounts, per-user data, external/managed database administration, automatic retention, causal inference, payment-type or installment analysis, and arbitrary export-format adapters (PDF, Excel, JSON inputs).

## 2. Runtime and local setup

- Python 3.10+ (tested with 3.12.4) using project-local `.venv` and packages pinned in `requirements.txt`.
- Node.js 22.12+ (required by the installed TanStack Start/Vite versions; tested with 24.4.1) and packages from `package.json`/`package-lock.json`.
- One-command local launch:
  - Windows: `start.bat` or `.\.venv\Scripts\python.exe run.py`. `start.bat` and `run.py` use the project `.venv` when present.
  - macOS/Linux/Git Bash: `./startup.sh` or `python3 run.py`. `startup.sh` uses `.venv/bin/python`, then `.venv/Scripts/python.exe`, then `python3`.
- Defaults: API at `http://127.0.0.1:8000`, web UI at `http://127.0.0.1:8080` with Vite proxying `/api` to `http://127.0.0.1:${BACKEND_PORT || 8000}`. `run.py` uses `--api-only` to skip the web server and `--no-browser` to skip opening a browser.
- Environment loading:
  - `run.py` loads project-root `.env` (existing environment variables win) and starts uvicorn with host `127.0.0.1` and its import-time `BACKEND_PORT` (default 8000), then starts `npm run dev` if `node_modules` exists. Because `run.py` computes `API_PORT`/`WEB_PORT` at module import before loading the root `.env`, non-default ports must be exported in the shell (or inherited) before launch; a port set only in root `.env` can be picked up by a child process while `run.py` waits on the default port.
  - `backend/app/config.py` loads `backend/.env` at import for direct uvicorn/backend use and reads backend settings/limits (`DATA_DIR`, upload limits, `BACKEND_HOST`/`BACKEND_PORT`, `CORS_ORIGINS`, `GROQ_MODEL`, `GEMINI_API_KEY`/`GEMINI_MODEL` legacy constants).
  - `vite.config.ts` reads `WEB_HOST` (default `127.0.0.1`), `WEB_PORT` (default 8080) and `BACKEND_PORT` (default 8000). `run.py` does not read `BACKEND_HOST`; its readiness check targets `127.0.0.1` and its import-time `WEB_PORT`.
  - `.env` files are gitignored. `.env.example` is a template with an empty `GROQ_API_KEY` and a fake placeholder only in a comment. Never commit a real key.
  - `GROQ_API_KEY` is checked from the process environment for status/explain calls; `GROQ_MODEL` is loaded into `config.py` at import for `explain_with_groq`, while `GET /api/groq/status` reads `GROQ_MODEL` from the current process environment. Restart after changing `.env` files or the model so configuration, status and requests agree.
- The frontend has no accounts, sign-in, OAuth or database migration requirement.

## 3. Dataset input requirements

### 3.1 Revenue files, required status and columns

Files are identified by their header columns (normalized and compared case-insensitively), not by file name. Header names are read with DuckDB `read_csv(..., header=true, all_varchar=true, normalize_names=true)` after any required Latin-1 transcoding.

| Kind | Canonical Olist file name | Required file? | Validated required columns | Optional columns accepted but unused |
| --- | --- | --- | --- | --- |
| orders | `olist_orders_dataset.csv` | Yes | `order_id`, `customer_id`, `order_status`, `order_purchase_timestamp` | `order_approved_at`, `order_delivered_carrier_date`, `order_delivered_customer_date`, `order_estimated_delivery_date` |
| items | `olist_order_items_dataset.csv` | Yes | `order_id`, `order_item_id`, `product_id`, `price`, `freight_value` | `seller_id`, `shipping_limit_date` |
| payments | `olist_order_payments_dataset.csv` | No | `order_id`, `payment_sequential`, `payment_type`, `payment_value` | none listed |
| customers | `olist_customers_dataset.csv` | No | `customer_id`, `customer_state` | `customer_unique_id`, `customer_zip_code_prefix`, `customer_city` |
| products | `olist_products_dataset.csv` | No | `product_id`, `product_category_name` | `product_name_lenght`, `product_description_lenght`, `product_photos_qty`, `product_weight_g`, `product_length_cm`, `product_height_cm`, `product_width_cm` |
| translation | `product_category_name_translation.csv` | No | `product_category_name`, `product_category_name_english` | none listed |

- Only the required columns are validated and projected into cleaned DuckDB tables. Optional columns above and any additional columns are tolerated but left only in the preserved original upload; there is no column-mapping feature.
- Both `orders` and `items` must be present after classification. The other four kinds are optional.
- A canonical name is not required for revenue classification: any `.csv` whose headers score for a kind is classified by columns. Canonical Olist schema files are the developed and tested input.

### 3.2 Classification, supplementary files and rejection behavior

- For each kind, `score = matched_required_columns / required_column_count`. Kinds with zero matches are skipped. The kind with the strictly highest score wins ties in the fixed order `orders`, `items`, `payments`, `customers`, `products`, `translation`; a score of at least `0.5` is required for classification.
- If a file classifies with missing required columns, the error is `<name>: looks like <canonical filename> but is missing column(s): <sorted columns>`.
- If no kind reaches `0.5`, supplementary detection runs in this order:
  1. Exact canonical supplementary names (case-insensitive basename): `olist_order_reviews_dataset.csv` (order reviews), `olist_sellers_dataset.csv` (sellers), `olist_geolocation_dataset.csv` (geolocation), `olist_closed_deals_dataset.csv` (closed deals), `olist_marketing_qualified_leads_dataset.csv` and `olist_mql_dataset.csv` (marketing qualified leads).
  2. Header heuristics: `review_id` with `review_score`, or `review_id` with `order_id` (order reviews); `seller_id` (sellers); `geolocation_zip_code_prefix`, or `geolocation_lat` plus `geolocation_lng` (geolocation).
  3. Any basename starting `olist_` and ending `.csv` that is not one of the six canonical revenue filenames becomes `supplementary Olist`.
- Recognised supplementary files are accepted, preserved verbatim and ignored with an `unsupported_file` warning (`unknown_files` in the import result). They are not parsed into metric tables and are not listed in `import_files` or checksums. Each recognised supplementary file is listed individually; they are not deduplicated by kind.
- Any other `.csv` is rejected with `<name>: not a recognised Olist file. Expected one of: <six canonical filenames>`. One `olist_*.csv` that is not recognised as revenue or supplementary is treated as supplementary and does not fail the import.
- A second file of the same revenue kind is ignored with a `duplicate_file` warning; the first one in upload order is used and the extra original remains preserved in the upload folder.
- If either `orders` or `items` is absent after classification, ingestion fails with `Need at least olist_orders_dataset.csv and olist_order_items_dataset.csv. Received: ...`.
- All classification/schema problems are joined with ` | ` into one HTTP 400 error. A rejected batch is not partially applied; the previously active dataset remains active and the new upload folder is removed by the API route.
- A header-only file (header but zero data rows) is accepted with an `empty_file` warning and contributes zero stored rows. This applies to required kinds too, so an import can succeed with empty tables and no complete months.

### 3.3 File format, encodings, upload limits and storage

- Only files whose safe name ends in `.csv` (case-insensitive) are accepted. PDF, Excel, JSON and other formats are rejected. The browser `accept=".csv,text/csv"` is a picker hint only.
- CSV parsing expects a header row and comma separators. Parsing uses DuckDB `read_csv(..., header=true, all_varchar=true, normalize_names=true, sample_size=-1)`; header probing uses `sample_size=20`. A classified file that cannot be parsed yields `Could not parse <name> as CSV. Check that the file uses a header row and comma separators.`
- Valid UTF-8 (including UTF-8 BOM) is read directly. Any file that fails strict UTF-8 decoding is decoded as Latin-1 into a temporary UTF-8 CSV under the OS temp directory (`rdi-utf8-` prefix), parsed from that copy first, and the temporary copy is deleted (best effort) after parsing. Other encodings are not guaranteed. Stored originals are never modified.
- `POST /api/import` raw request body is capped before multipart parsing by `UploadBodyLimitMiddleware`:
  - Limit = `MAX_UPLOAD_TOTAL_BYTES + 16 KiB + MAX_UPLOAD_FILES * 1 KiB`. With defaults (`MAX_UPLOAD_MB=50`, `MAX_UPLOAD_FILES=20`, `MAX_UPLOAD_TOTAL_MB=MAX_UPLOAD_MB * 6=300`), that is 300 MB + 36 KiB.
  - A larger declared `Content-Length` is rejected immediately with HTTP 413 JSON `{"detail":"Upload request body exceeds the <limit>-byte request limit."}`.
  - Actual received body chunks are counted too, so chunked bodies or understated `Content-Length` are limited. The middleware does not buffer the body; once the limit is crossed, multipart parsing is aborted and the response is replaced with HTTP 413.
  - The middleware applies only to `POST /api/import`.
- Streaming storage (`uploads.py::save_upload_streams`):
  - Rejects zero files and more than `MAX_UPLOAD_FILES` (default 20) before creating an upload directory.
  - `safe_filename` treats both `/` and `\` as separators, strips the path, replaces forbidden/control characters with `_`, trims spaces/dots, prefixes Windows reserved device names (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`) with `_`, and requires a `.csv` suffix. Stored name collisions receive `-1`, `-2`, ... suffixes.
  - Writes bytes verbatim in `UPLOAD_CHUNK_BYTES` = 1 MiB chunks under `DATA_DIR/uploads/<import_id>/`. Per-file limit is `MAX_UPLOAD_MB` (default 50 MB); batch total is `MAX_UPLOAD_TOTAL_MB` (default 300 MB).
  - The per-file and batch limits are enforced during the copy and abort as soon as a chunk crosses a limit. NUL bytes anywhere in a chunk are rejected (`contains binary data`). A file with no non-whitespace content is rejected as empty after the copy.
  - A storage validation failure raises `ImportValidationError` (HTTP 400 via the route) and removes the just-created import upload directory.
- Failure cleanup and activation:
  - Any exception during ingest after storage, including validation and persistence failures in `POST /api/import`, removes that import's upload directory. A persistence failure rolls back the DuckDB transaction. The previously active dataset is unchanged.
  - A successful import becomes the active dataset. Older imports remain stored as inactive history and can be reactivated from Data quality or `POST /api/imports/{import_id}/activate`.
  - Unexpected exceptions in `POST /api/import` are logged and returned as HTTP 500 `Import failed. The CSV files could not be processed.`; no separate custom global 500 handler is defined for other routes.

### 3.4 Relationships, cleaning and quality rules

- **Fact frame:** `items INNER JOIN orders ON order_id`, then `LEFT JOIN customers ON customer_id`, then `LEFT JOIN products ON product_id`. Item rows without a valid order are excluded; missing customer/state or product/category falls back to `UNASSIGNED` / `unassigned` so totals reconcile.
- **Category labels:** use the lowercased English translation when nonblank, else the lowercased original category when nonblank, else `unassigned`. Blank/null/NaN labels never become the literal text `nan`. **State labels:** trimmed and uppercased; blank/missing becomes `UNASSIGNED`. Regional attribution uses customer state.
- **Payments:** stored separately and never joined to items. Comparison totals sum payment rows whose `order_id` is in the filtered comparison fact (both compared months); multi-row payments cannot multiply GMV. The quality summary sums all stored valid payments and compares `payment_total - gmv - shipping`.
- Cleaning is deterministic and recorded as quality issues with `code`, `severity`, `count`, `detail`:

| Area | Cleaning rule | Issue codes |
| --- | --- | --- |
| Orders | Trim fields, lowercase status, parse `order_purchase_timestamp` as timestamp. Exclude blank `order_id` or unparseable timestamp. Keep earliest valid purchase timestamp then file order for duplicate `order_id` (keeping that row's customer/status). Blank customer/status do not invalidate an order. | `invalid_order` (excluded), `duplicate_order` (excluded; counts duplicate order ids, not rows), `conflicting_order` (warning when duplicates disagree on customer or status) |
| Items | Trim fields, cast price/freight to double. Exclude blank `order_id`, null/non-finite/`<=0` price, or negative/non-finite freight when present. Null freight is allowed and becomes 0 shipping. Deduplicate valid rows only: nonblank `order_item_id` by `(order_id, order_item_id)`, blank by `(order_id, product_id, price, coalesce(freight, -1))`, keeping first file row. Exclude items with no valid order. Conflicts are checked for nonblank item ids disagreeing on product, price or freight. | `invalid_item` (excluded), `missing_freight` (warning), `duplicate_item` (excluded), `conflicting_item` (warning), `unmatched_item` (excluded) |
| Payments | Lowercase/trim type. Exclude blank `order_id` or null/non-finite/negative `payment_value`. Deduplicate by `(order_id, payment_sequential)` when sequence is nonblank, else `(order_id, payment_type, payment_value)`, keeping first file row. Exclude payments with no valid order. Conflicts checked for nonblank sequences disagreeing on type or value. | `invalid_payment` (warning), `duplicate_payment` (excluded), `conflicting_payment` (warning), `unmatched_payment` (warning), `missing_payments` (warning only when no payments file was supplied) |
| Customers | Trim/uppercase state. Exclude blank `customer_id`. Keep first row per `customer_id`; count conflicts when states differ. Keep blank state as missing; warn for orders without a matching customer. | `invalid_customer` (excluded), `duplicate_customer` (warning), `conflicting_customer` (warning), `missing_state` (warning), `unmatched_customer` (warning), `missing_customers` (warning when no customers file was supplied) |
| Translation | Trim category names; keep only rows where category and English name are both nonblank. Keep first row per category; count conflicting English names. | `duplicate_translation` (warning), `conflicting_translation` (warning) |
| Products | Trim category to null when blank. Exclude blank `product_id`. Keep first row per `product_id`; count conflicts when categories differ. Left-join translation to attach `category_en`; count products whose non-null category has no translation. Count products with null category. Count distinct item product ids missing from the products file. | `invalid_product` (excluded), `duplicate_product` (warning), `conflicting_product` (warning), `missing_translation` (warning), `missing_category` (warning), `unmatched_product` (warning), `missing_products` (warning when no products file was supplied) |
| Files / parse | Header-only parsed files; recognised ignored supplementary files; extra file of an already-seen revenue kind. | `empty_file` (warning), `unsupported_file` (warning), `duplicate_file` (warning) |

- Optional-file behavior:
  - No `customers` file: `missing_customers` and every order rolls up as state `UNASSIGNED`. Missing individual customers or blank states roll up the same way (`unmatched_customer` / `missing_state`).
  - No `products` file: `missing_products` and every item rolls up as category `unassigned`. Missing products, blank categories and untranslated categories fall back as described above.
  - No `translation` file: original category names are used. With a translation file, English is used when found, otherwise the original is kept.
  - No `payments` file: `missing_payments`; stored payments table is empty. `payments_available=false` and `payment_gap: null`. A present payments file that yields zero stored valid rows also produces `payments_available=false` and `payment_gap: null` (because availability is based on stored rows), but does not produce `missing_payments`; the supplied file's own warnings (such as `empty_file`, `invalid_payment`, `duplicate_payment` or `unmatched_payment`) describe what happened instead.
- Every ingested revenue file gets a SHA-256 checksum over its stored original bytes in 1 MiB chunks and a raw row count stored in `import_files`; cleaned frames, import metadata, file metadata and quality issues are persisted in one DuckDB transaction tagged with `import_id`.
- Quality response fields: `import_id`, `label`, `synthetic`, `issues`, `files` (`name`, `kind`, `rows`, `sha256`), and `summary` (`orders`, `items`, `payments`, `payments_available`, `gmv`, `shipping`, `payment_total`, `payment_gap`, `first_order`, `last_order`, `months`, `unassigned_states`, `unassigned_categories`) or `summary: null` when no dataset exists. Quality can be requested for an explicit `import_id`; an unknown explicit id returns HTTP 404.

### 3.5 Filters, months and comparison rules

- Default status is `delivered`; cancelled and other statuses are excluded unless selected. The UI selects one status, while the API accepts a list of statuses (lowercased, trimmed; empty defaults to `delivered`). Category filter is exact lowercased category (or `all`); state filter is exact uppercased state (or `all`). `filter_options` lists categories, states and statuses from the whole fact frame before filtering.
- **Complete month:** the global dataset's earliest purchase day is on or before the month's first day and its latest purchase day reaches that month's last calendar day. Bounds come from the whole fact frame before filters, so filtering cannot make a partial month look complete.
- The monthly table is built from the filtered fact, so months with no filtered rows do not appear. Each row's `complete` flag uses the global bounds. Incomplete months stay visible in trends/tables and are labelled `Incomplete`; their `growth_pct` is null.
- Growth is `(GMV this month / GMV previous month) - 1` only when both months are complete, the previous month is the immediately preceding calendar month, and previous GMV is positive.
- **Auto-selection:** with no months requested, compare the last two `complete_months` for the active filters if at least two exist. With one month requested, fill the other from the latest different complete month (if any). Zero or one complete month produces `comparison: null` and an explanatory `error`; no month is silently substituted.
- **Explicit invalid months:** a requested month that is not present in the dataset, is globally incomplete, or has no data under the current filters produces `comparison: null`, clears both selected months, and returns a clear `error`. Identical baseline and comparison months also produce `comparison: null` with an error. The app never substitutes a different month for an explicit invalid request.
- UI auto-month behavior: changing a filter while months are on auto sends `null` months so the backend re-selects; manually selecting a month pins both month fields. Loading/uploading/restoring/activating a dataset resets filters to delivered/all categories/all states/auto months.

### 3.6 Metric definitions

`POST /api/analyze` returns definitions alongside results.

| Metric | Requirement |
| --- | --- |
| Merchandise GMV | Sum of item `price` over valid items of orders whose status is selected. Freight is excluded. |
| Shipping | Sum of `freight` on the same items, reported separately. |
| Orders (N) | Number of distinct `order_id` with at least one valid item in the period/filters. |
| AOV (A) | GMV / Orders (0 when there are no orders). |
| Growth | Month-over-month GMV growth only for consecutive complete months with positive previous GMV. |
| Symmetric decomposition | `dR = (N1 - N0) * (A0 + A1) / 2 + (A1 - A0) * (N0 + N1) / 2`; `volume_effect` and `ticket_effect` returned rounded to 2 decimals; `reconciles` is computed from the unrounded effects as `abs(volume + ticket - delta_gmv) <= 0.02`. |
| Category contribution | GMV per category in each compared month; baseline/current/delta rounded to 2 decimals; rows sorted by delta ascending (worst first); category deltas (using unrounded sums) add up to the GMV change. |
| Region contribution | GMV per customer state (`UNASSIGNED` for missing state) in each compared month; same rounding/sorting; state deltas add up to the GMV change. |
| Share of delta | `delta / sum(delta)` rounded to 6 decimals when `abs(sum(delta)) >= 0.005`; otherwise null. |
| Delta percentage | `(current_gmv - baseline_gmv) / baseline_gmv` rounded to 6 decimals, or null when baseline GMV is 0. |
| Payment reconciliation | In a comparison, sum of `payment_value` over payment rows whose `order_id` is in the filtered comparison fact (both months). `payments_available=true` only when the import's stored payments table is non-empty; `payment_total_on_included_orders` is null when payments are unavailable, otherwise the sum for included orders (0 if none match). Payment totals are never joined into GMV. |
| Quality payment gap | `payment_gap = payment_total - gmv - shipping` rounded to 2 decimals over all stored tables in the import when payments exist; otherwise null. It is not filtered by month/status. |

## 4. Functional requirements: UI and analysts

### 4.1 Application shell and tabs

- On first load, the page checks `/api/health`; if no dataset is active, it automatically loads the synthetic demo (`POST /api/demo/load`). The demo is labelled `SYNTHETIC DEMO DATA` and shows a "Synthetic demo data - not real customers" badge. **Restore demo data** loads a fresh synthetic import. Synthetic data is not real customer data.
- Global filters above the tabs: baseline month, comparison month (complete months only; disabled unless at least two complete months), category, state and order status. The filters panel is collapsible via a chevron button; the open/closed state is stored in `localStorage` (`global-filters-open`) and persists across reloads. A **Reset** button restores the default filters (delivered/all/all/auto months). Filter changes call the API and ignore stale responses via request sequence counters.
- Tabs are, in order: **Overview**, **Dashboard**, **Revenue**, **Categories**, **Regions**, **AI analyst**, **Data quality**, **Exports**. Default tab is Overview.
- When `comparison` is null: every non-Dashboard tab displays the API error/no-comparison message; Overview/Revenue/Categories/Regions content is omitted; the AI analyst still renders with buttons disabled; Data quality and Exports remain usable; Dashboard still renders monthly trends and a no-comparison panel; Exports report/bundle/contributions links are disabled in the UI while the quality CSV link stays active.

### 4.2 Tab behavior

| Tab | Required behavior |
| --- | --- |
| Overview | Four KPIs (merchandise GMV, GMV change, orders, AOV), monthly GMV and shipping line chart, monthly table with GMV, orders, AOV, growth and `Complete`/`Incomplete` coverage. |
| Dashboard | Second tab. Shows a `Refreshing dashboard...` status while filter refreshes load. With a comparison: five KPIs (merchandise GMV, GMV change, total orders, AOV, separate shipping), four monthly line charts (GMV, orders, AOV, shipping) using active filters with incomplete months still shown, and two horizontal bar charts showing current-month GMV for the top 10 categories and top 10 states in the API response. Uses only API-returned values. Without a comparison: API error/no-comparison panel, trends still shown (or a no-data message). |
| Dashboard motion and visual presentation | Scroll-triggered reveal animations (CSS-driven, `IntersectionObserver` via `dashboard-motion.tsx`) respect `prefers-reduced-motion: reduce` — content renders immediately without animation when reduced motion is enabled. The **Accounting Bridge** section animates the symmetric decomposition step-by-step (volume effect → ticket effect → reconciliation check) and starts only when scrolled into view. A sticky **section navigation rail** on the right highlights the current Dashboard section (Accounting bridge, Revenue performance, Monthly orders, Monthly AOV, Monthly shipping) and allows direct jumps; on mobile it collapses into the section header. |
| Dashboard ordering detail | `src/lib/revenue/dashboard.ts::topSlicesByCurrent` copies the API rows, sorts by `current` descending, breaks ties by `key` ascending (`localeCompare`), and takes at most 10. Bars display `row.current` unchanged; the chart footnote reports shown vs API row counts. |
| Revenue | Volume and ticket effect KPIs; symmetric decomposition bar chart; total GMV change, sum of effects and `reconciles` status; explanatory accounting note; orders/AOV/shipping/payments KPIs (payments shows `n/a` when unavailable); monthly GMV bar chart marking incomplete months in a lighter colour. |
| Categories | Three KPIs (categories in scope, largest negative contribution, largest positive contribution; `n/a` when no matching-sign mover), category contribution bar chart and table with baseline/current/delta/share. |
| Regions | Two KPIs (states in scope, largest negative state contribution; `n/a` if none), state contribution bar chart and table with baseline/current/delta/share, attributed by customer state and including `UNASSIGNED`. |
| AI analyst | Four preset question chips, editable question textarea with approximate local question-token estimate, **Ask AI Analyst (Groq)** and **Generate Rule-Based Analysis** buttons, answering label, error/warning text, actual Groq token usage panel (input/output/total/configured cap/remaining completion budget; `Not reported` when missing), truncated partial-report warning/label, Markdown report, and rule-based `observed` / `possible_explanations` lists when present. |
| Data quality | KPIs for stored orders, line items, payment gap (`n/a` when unavailable) and unassigned states/items; Upload CSVs and Restore demo data controls; quality issue table; file checksum table; import history with Activate; metric definitions. UI copy notes originals are preserved under `backend/data/uploads`. |
| Exports | Links to the Markdown report, JSON bundle, contributions CSV (all three UI-disabled without a comparison) and quality CSV (always active), plus a description of each download. |

### 4.3 AI Analyst and rule-based analyst

- **User-initiated only:** the UI calls `POST /api/explain` only on button click (the endpoint itself may be called directly). **Ask AI Analyst (Groq)** is disabled when there is no comparison, while a request is asking, or when Groq status is not configured (and treated as not configured if the status request fails). **Generate Rule-Based Analysis** is disabled only when there is no comparison or a request is asking.
- **Endpoint dispatch:** `POST /api/explain` runs the same analysis first. A trimmed question starting case-insensitively with `rule:` strips that prefix and calls `explain.rule_based`; otherwise it calls `groq_client.explain_with_groq`. No active route calls Gemini.
- **No model call without comparison or key:** if `analysis.comparison` is null, `explain_with_groq` returns `mode: "error"`, label `AI-GENERATED (Groq)`, error `No complete-month comparison is available.`, `answer: null`, `facts_used: []` without calling Groq. If `GROQ_API_KEY` is absent/blank, it returns the same error shape with `Groq is not configured. Set GROQ_API_KEY in the backend environment.`
- **Groq request:**
  - Model: `GROQ_MODEL` loaded at backend config import, default `llama-3.1-8b-instant`.
  - System prompt requires answering only from supplied aggregate JSON facts; not inventing amounts/percentages/categories/states; not calculating, estimating, rounding or inferring numbers absent from the JSON; stating numbers exactly as written; separating observed patterns from possible explanations; avoiding claims that a contribution caused the change; avoiding prohibited causal wording (`prove`, `caused`, `because`) linking a slice to the change; not mentioning individual customers/orders or including customer ids, order ids or raw rows; flagging incomplete months as partial comparisons; writing concise Markdown with short paragraphs/bullets and standard unescaped markers; and listing only limitations specific to the supplied facts (for example incomplete month or missing payments), omitting generic disclaimers.
  - Required report structure: exactly these level-2 Markdown headings, in order: `## Executive Summary`, `## Observed Data`, `## Main Contributors`, `## Possible Explanations`, `## Recommended Investigation`, `## Data Limitations`.
  - User message: `Answer from these aggregates only:\n` plus compact JSON (`separators=(",", ":")`) of the aggregate-only payload.
  - Payload keys: `question`; `baseline_month`, `current_month`, `baseline_incomplete`, `current_incomplete`; `baseline_gmv`, `current_gmv`, `delta_gmv`, `delta_pct`; `baseline_orders`, `current_orders`, `delta_orders`; `baseline_aov`, `current_aov`, `delta_aov`; `baseline_shipping`, `current_shipping`, `delta_shipping`; `volume_effect`, `ticket_effect`; `reconciles`; `payments_available`; `payment_total_on_included_orders`; `category_contributions` (all rows: `category`, `baseline_gmv`, `current_gmv`, `delta_gmv`, `share_of_change`); `state_contributions` (all rows: `state`, `baseline_gmv`, `current_gmv`, `delta_gmv`, `share_of_change`); `months` (only rows with `complete: true`, each with `month`, `gmv`, `orders`, `aov`); and `active_filters` (`statuses`, `category`, `state`).
  - The aggregate payload contains no customer ids, order ids or raw dataset rows. The question is user-typed free text and is sent as-is; do not enter identifiers there.
  - Request options: `temperature=0.2`, `max_completion_tokens=8192` centralized in `config.GROQ_MAX_COMPLETION_TOKENS` (previously 1536). Verified with official Groq model docs checked 2026-12-31: `llama-3.1-8b-instant` context 131,072 / max output 131,072; `openai/gpt-oss-120b` context 131,072 / max output 65,536. Both support 8,192; the cap leaves ample room for the prompt and aggregate facts.
  - Actual usage: response `usage` metadata (prompt/input tokens, completion/output tokens, total tokens) is reported when Groq returns it and otherwise remains missing (`null` / `Not reported`) — never invented. `remaining_completion_tokens = max(0, cap − actual completion_tokens)` is remaining completion budget, not remaining context-window capacity. Total is derived only when both actual prompt and completion counts are present and total is omitted. The UI distinguishes actual usage from the approximate local question-token estimate (characters ÷ 4, no API call, typed question only; final prompt also includes system instructions and aggregated analytics context).
- **No post-generation validator; truncation marked incomplete:** non-empty successful Groq answers are returned trimmed and otherwise unchanged. There is no numeric, percentage, state-code, direction or factual validation, no claim rejection/replacement and no automatic correction. Missing choices and empty/whitespace content return errors. Responses with a length finish reason (`length`, `max_tokens` or `max_completion_tokens`) return `mode: "truncated"`, `truncated: true`, `truncation_reason`, a `TRUNCATED` label, a warning with actual completion tokens when reported, usage metadata when available and any partial `answer`; the UI displays a warning and marks the partial report incomplete rather than complete. Success labels are `AI-GENERATED (Groq · <model>)`; treat reports as drafts and check figures against computed values.
- **Explicit errors, no silent fallback:** missing key, missing Groq SDK, SDK/network/auth/context-window/rate-limit exceptions (including HTTP 413 TPM budget errors with parsed limit/requested counts when available; HTTP 413 too large; HTTP 401/403 authentication; HTTP 429 rate limits; HTTP 404 unavailable model; context-window rejections; generic exception type fallback), no choices, empty content and no-comparison requests return `mode: "error"`, label `AI-GENERATED (Groq)`, `answer: null`, `facts_used: []`, `max_completion_tokens`, and a sanitized `error`. Raw provider bodies, organization ids, credentials and request payloads are not included. Failures never silently call the rule-based analyst or switch models; the user must click **Generate Rule-Based Analysis** explicitly.
- **Rule-based analyst:** `backend/app/explain.py::rule_based` is independent of Groq, makes no model or network call, and returns `mode: "rule-based"`, label `RULE-BASED (no model called)`. It copies numbers from the analysis payload only and reports:
  - `observed`: GMV direction and change, orders/AOV movement, the symmetric split with a caveat that it is arithmetic not cause, and the top two category and state movers by absolute non-zero delta (in either direction, including positive offsets in a decline).
  - `possible_explanations`: conditional lower-order-count or lower-AOV hypotheses (when the respective effect is negative, explicitly not proven) plus a suggestion to investigate concentrated category/state slices.
  - `answer`: combined narrative with a no-model note (and shipping/payments separate, contribution not cause) plus optional question-specific guidance for state/region, order/AOV/ticket or category questions. A no-comparison request returns a short no-comparison message.
  - `limitations`: correlation/contribution is not causation; only complete months and delivered orders are compared by default; no customer-level data was sent to any model.
  - `facts_used`: `["gmv", "orders", "aov", "volume_effect", "ticket_effect", "categories", "regions"]`.
- **Markdown rendering:** `src/lib/revenue/markdown.ts` normalizes CRLF/CR and backslash-escaped Markdown punctuation, then parses headings (`#` through `######`, plus bold-only lines as level-2 headings), paragraphs (joining wrapped lines), unordered lists (`-`, `*`, `+`, bullet character) and ordered lists (`1.`/`1)`), dropping horizontal rules, with inline bold, emphasis and code. `src/components/markdown-report.tsx` maps blocks to React elements only (never raw HTML), rendering level `<=2` as `h3`, level 3 as `h4`, and levels `4+` as `h5`. Markdown tables, links, images, fenced code blocks and raw HTML are not rendered as such. Both Groq and rule-based answer text use this renderer.
- **Legacy fields/helper:** `ExplainResult` in `src/lib/revenue/api.ts` still declares optional `note` and `rejected_claims`, and the AI analyst tab renders them if a response contains them; current Groq and rule-based paths do not emit them. `backend/app/gemini_client.py`, the `GEMINI_API_KEY`/`GEMINI_MODEL` config constants, its `GEMINI_ALLOW_LIVE` environment flag and its legacy tests remain in the tree as unused code; neither the API nor UI calls it, and its rule-based fallback is not active behavior. `requirements.txt` still includes `google-genai` for that legacy module.

### 4.4 Exports and API endpoints

All exports are generated by the API from the same analysis engine; the browser does not compute metrics. Export query parameters are `baseline_month`, `current_month`, `statuses` (comma-separated, default `delivered`), `category` (default `all`) and `state` (default `all`).

| Export | Endpoint | Contents / behavior | Without a valid comparison |
| --- | --- | --- | --- |
| Markdown report | `GET /api/export/report.md` | Dataset label, synthetic/uploaded notice, active filters, baseline/comparison months, headline metrics table, symmetric decomposition, category and regional contribution tables, payment reconciliation or fixed missing-payments notice, data quality issues, metric definitions and causal caveat. It does not include a monthly trend table. | 404 if no active import; otherwise HTTP 200 with dataset/filter header and the API error/no-comparison message, no metric tables. |
| JSON bundle | `GET /api/export/bundle` | `{generated_at, analysis, quality, imports}`. | 404 if no active import; otherwise HTTP 200 with `analysis.comparison: null` and `analysis.error`. |
| Contributions CSV | `GET /api/export/analysis.csv` | Header `slice,key,baseline_gmv,current_gmv,delta_gmv,share_of_delta`; category rows then state rows. `share_of_delta` is blank when null. Category/state text labels beginning with `=`, `+`, `-`, `@`, tab, CR or LF are prefixed with `'`; numeric fields are unchanged. | 404 if no active import or no comparison. |
| Quality CSV | `GET /api/export/quality` | Header `code,severity,count,detail`; one row per recorded issue; supports optional `import_id`. Not formula-neutralized. | Always available: header-only with no active dataset; 404 for an unknown explicit `import_id`. |

UI difference from direct API calls: the Exports tab disables the report, bundle and contributions links when there is no comparison, while the API report/bundle still return HTTP 200 notices and `analysis.csv` returns 404.

Other endpoints:

| Endpoint | Required behavior |
| --- | --- |
| `GET /api/health` | Always 200: `ok`, `service` (`revenue-drop-investigator`), `version` (`1.1.0`), `dataset_loaded`, active `import_id` and `counts` (`orders`/`items`) or null. |
| `GET /api/dataset` | Active dataset metadata, months, complete months, filter options, definitions and error; 404 without an active dataset. |
| `POST /api/demo/load` | Regenerates synthetic CSVs under `DATA_DIR/synthetic` and ingests them under a process lock; 200 import result or 400 validation error. |
| `POST /api/import` | Multipart `files`; 413 raw body limit, 400 storage/validation/classification error, 422 missing multipart field, 500 generic import failure message, 200 import result. |
| `GET /api/imports` | All imports newest first plus `active_import_id`. |
| `POST /api/imports/{import_id}/activate` | Makes an existing import active; 404 if unknown. |
| `GET /api/quality?import_id=` | Quality issues, summary and ingested-file checksums for the requested or active import; unknown explicit id 404; no dataset returns `import_id: null` and empty data. |
| `POST /api/analyze` | Full analysis payload for the active import; 404 without an active dataset; 200 with `comparison: null` and `error` when no comparison is available. |
| `GET /api/categories` | Query `baseline_month`, `current_month`, `statuses`, `state`; returns the category slice from the same engine; 404 without an active dataset. |
| `GET /api/regions` | Query `baseline_month`, `current_month`, `statuses`, `category`; returns the regional slice from the same engine; 404 without an active dataset. |
| `GET /api/months` | Query `statuses`, `category`, `state`; returns `import_id`, `months`, `complete_months`, `comparison` and `error`; 404 without an active dataset. |
| `POST /api/explain` | Analyze then dispatch `rule:` to rule-based or otherwise Groq; 404 without an active dataset; 200 for success and explicit AI error payloads. |
| `GET /api/groq/status` | Returns only `{configured: bool, model: trimmed GROQ_MODEL or null when unset/empty, max_completion_tokens: 8192}`; never the key. |

- CORS defaults to `http://127.0.0.1` and `http://localhost` on ports `8080`, `8081` and `5173`; override with comma-separated `CORS_ORIGINS`. Allowed methods are `GET` and `POST`; allowed request header is `content-type`.
- Request validation errors use FastAPI/Pydantic shapes; route/import errors use `{detail: ...}`. The frontend API client normalizes string/array/plain/HTML error responses into readable messages and reports backend-unreachable failures.

## 5. Privacy, security and data lifecycle

- **Local processing:** no accounts/sign-in/access control layer. FastAPI, DuckDB, Pandas/NumPy and rule-based analysis run in the local Python process; the browser only displays API results. Rule-based answers stay local. A user-clicked Groq request is the only feature that sends data off the machine.
- **Local storage under `DATA_DIR` (default `backend/data`):**
  - `analytics.duckdb`: local file-based DuckDB with `imports`, `import_files`, `quality_issues`, `orders`, `items`, `payments`, `customers` and `products`; cleaned rows and issues are tagged by `import_id`. No external/managed database server is required.
  - `uploads/<import_id>/`: exact uploaded bytes, including supplementary files accepted with a warning, preserved for audit.
  - `synthetic/`: generated synthetic demo CSVs.
  - Older imports are retained on new upload/demo load and remain reactivatable; cleaned rows, import history, checksums and upload folders stay until the local data directory is removed.
- **Temporary handling and cleanup:** non-UTF-8 copies are written to the OS temp directory and deleted after parsing (best effort); DuckDB staging is in-memory and closed. Failed upload storage/validation removes the new upload folder; ingest/validation failures in the API route also remove it; persistence failures roll back and remove it.
- **No retention automation or immediate-erasure promise:** there is no delete-import endpoint, TTL, scheduled cleanup, retention job, encryption at rest, access control or backup in the app. Removing `DATA_DIR` externally (with the app stopped) is the practical way to remove stored data; that also removes history, originals and generated demo files. The code does not promise immediate erasure of browser/OS temp files outside its control, logs, or data sent to Groq.
- **Groq data boundary:** only user-clicked Groq requests send the aggregate facts and typed question. The aggregate facts contain no customer ids, order ids or raw rows; the free-text question could contain anything the user types. The API key stays on the backend and is never returned by `/api/groq/status` or sent to the browser. Requests to Groq are subject to Groq-side handling outside this repository's control.
- **Hosting status:** intended deployment is a disposable local instance. Hosted/multi-user behavior, ephemeral storage/retention, hosted erasure and separate Python API hosting are not implemented or verified. The production frontend build is a Vercel/Nitro artifact and does not bundle the Python API; in local FastAPI only mounts a `dist/` directory if one exists.
- **Local security controls:** both local services bind loopback by default; uploads must have `.csv` extension, safe base names, bounded raw request body and streaming per-file/batch/count limits; NUL/binary and whitespace-only files are rejected; uploaded files are parsed as CSV and never executed; CORS is restricted by default; category/state labels in the contributions CSV are formula-neutralized; imports/schema problems and unexpected import errors return safe messages; secrets live only in gitignored environment files or process environment.

## 6. Verification

Commands:

```powershell
$env:PYTHONPATH = (Get-Location).Path
.\.venv\Scripts\python.exe -m pytest backend/tests -q -p no:cacheprovider
npm test
npm run typecheck
npm run build
```

Observed after the Dashboard, Markdown-report and Groq implementation changes and before the documentation-only edits:

- `pytest backend/tests` - `106 passed, 1 skipped, 1 warning` (`BlockingPortal` deprecation warning from Starlette). The skipped test is the optional real-Olist integration test; it looks for CSVs in `OLIST_REAL_DATA_DIR` or `backend/data/real` and skips when absent. The suite includes legacy unit tests for the unused `gemini_client.py` helper, plus Groq tests for completion-token configuration, verified model limits, actual/missing usage metadata, remaining budget, truncation with partial output, length-limit finish reasons, explicit sanitized errors, no silent fallback and aggregate-only privacy.
- `npm test` - 0 failed: 4 tests in the `with-app-env` wrapper test plus 103 Node tests across `api.test.ts`, `analyst.test.ts`, `markdown.test.ts`, `dashboard.test.ts`, and the existing platform helper tests (107 total).
- `npm run typecheck` and `npm run build` - verified passing on this source; `npm run build` emits a Vercel/Nitro frontend artifact under `.vercel/output/` and does not bundle the Python API.
- Browser QA - verified on the dev stack and built output at desktop, tablet and mobile sizes using mocked Groq responses (actual usage, missing metadata, truncated partial report, explicit error); no real Groq API success is claimed by those UI checks.
