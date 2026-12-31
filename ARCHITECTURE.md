# Architecture

The browser never calculates GMV or derives business metrics. It posts filters to FastAPI; FastAPI reads DuckDB, computes with Pandas/NumPy and returns aggregates. React/Recharts and the Markdown renderer only display those values.

Revenue Drop Investigator is an e-commerce revenue investigation tool developed and tested using the Brazilian Olist E-Commerce dataset. It supports Olist-compatible CSV files that follow the expected file structure, column names and relationships; it is not a universal CSV importer.

## Components

```
React 19 + Recharts + MarkdownReport (src/routes/index.tsx, src/components/markdown-report.tsx)
        |  /api/* JSON (proxied by Vite dev server to 127.0.0.1:8000)
        v
FastAPI (backend/app/main.py, schemas.py)
        |-- uploads.py      UploadBodyLimitMiddleware + bounded-chunk upload storage, safe names
        |-- importer.py     CSV classification/validation -> cleaned tables in DuckDB
        |-- analytics.py    Pandas/NumPy metric engine, months, decomposition, slices
        |-- explain.py      deterministic rule-based analyst (no model call)
        |-- groq_client.py  optional Groq AI Analyst call (aggregates only, no validator/fallback)
        `-- gemini_client.py legacy unused helper (not wired into the API)
        |
        v
Local DATA_DIR (default backend/data/)
  analytics.duckdb        cleaned tables per import_id, import history, quality, checksums
  uploads/<import_id>/    exact preserved original upload bytes
  synthetic/              generated synthetic demo CSVs
```

## Frontend structure

- `src/routes/index.tsx` owns all application state: analysis, quality, import history, filter selections, analyst question/answer, loading and error state. It calls the API only through `src/lib/revenue/api.ts`.
- **Tabs:** `Overview`, `Dashboard`, `Revenue`, `Categories`, `Regions`, `AI analyst`, `Data quality`, `Exports`. Default tab is `Overview`.
- **Global filters:** baseline month, comparison month, category, state and order status. Options come from the API (`filter_options`, `complete_months`). The UI sends one status in `statuses`; the API accepts a list.
- **Auto months:** `monthsPinned` is set only when the user explicitly selects a month. While unpinned, filter changes send `null` months so the backend re-selects the last two complete months instead of reusing stale months. Selecting a month pins both month fields.
- **Startup:** `ensureDemo()` checks `/api/health`; if no dataset is active it calls `POST /api/demo/load`. The page then runs the default analysis, loads quality and imports, and fetches Groq status. Request sequence counters ignore stale responses when filters change or the page unmounts.
- **No-comparison handling:** when `analysis.comparison` is null, every non-Dashboard tab shows the API error/no-comparison message. Overview/Revenue/Categories/Regions content is not rendered; the AI analyst tab still renders with both action buttons disabled; Data quality and Exports remain usable; and the Exports report/bundle/contributions links are disabled client-side while the quality CSV link stays active. Dashboard remains available to show monthly trends and a no-comparison panel.
- **Upload/demo/activation:** successful upload, demo restore or import activation resets filters and reloads analysis, quality and history.

### Tab responsibilities

| Tab | Inputs | Displayed content |
| --- | --- | --- |
| Overview | `comparison`, `months` | Four KPIs (merchandise GMV, change, orders, AOV); monthly GMV/shipping line chart; monthly table with GMV, orders, AOV, growth and `Complete`/`Incomplete` coverage |
| Dashboard | `analysis.comparison`, `analysis.months` | Five KPIs (merchandise GMV, GMV change, total orders, AOV, separate shipping); four monthly trend line charts (GMV, orders, AOV, shipping); two horizontal bar charts of current-month GMV for up to 10 categories and 10 states. `dashboard.ts::topSlicesByCurrent` sorts a copy of API rows by `current` descending (key ascending on ties) without mutating rows. Shows `Refreshing dashboard...` while loading and a no-comparison panel if `comparison` is null. |
| Revenue | `comparison`, `months` | Volume/ticket KPIs; decomposition bar chart; total GMV change, sum of effects and `reconciles`; explanatory accounting note; orders/AOV/shipping/payments KPIs; monthly GMV bar chart marking incomplete months |
| Categories | `comparison.categories` | Categories in scope; largest negative/positive contribution (matching sign only, otherwise `n/a`); contribution bar chart and table of baseline/current/delta/share |
| Regions | `comparison.regions` | States in scope; largest negative contribution; contribution bar chart and table using customer state with `UNASSIGNED` rollup |
| AI analyst | `comparison`, filters, question, `groqConfigured` | Four preset questions and editable textarea; **Ask AI Analyst (Groq)** and **Generate Rule-Based Analysis** buttons; answer label/content/error; rule-based `observed` and `possible_explanations` lists; optional legacy `note`/`rejected_claims` fields if present |
| Data quality | `quality`, `imports`, `analysis` | Stored orders, line items, payment gap (`n/a` when payments unavailable), unassigned states/items; upload and demo controls; issue table; file checksums; import history with activation; metric definitions |
| Exports | active comparison/filters | Links to `/api/export/report.md`, `/api/export/bundle`, `/api/export/analysis.csv` (UI-disabled without comparison) and `/api/export/quality` (always active), with a description of each download |

### Dashboard and Markdown rendering implementation

- **Dashboard (`Dashboard` in `src/routes/index.tsx`):** makes no extra API call. It reads `analysis.months` and `analysis.comparison` already returned by `POST /api/analyze`, so the global filters apply. The four trend charts use `gmv`, `orders`, `aov` and `shipping` from the API; the two contribution charts use `comparison.categories` / `comparison.regions` and display `current` GMV from the API, selecting the top 10 by current GMV. No chart computes or adjusts GMV/orders/AOV itself.

  The Dashboard experience (`src/components/revenue/dashboard-experience.tsx`) adds scroll-triggered reveal animations (via `IntersectionObserver` and CSS, using `src/components/revenue/dashboard-motion.tsx`). The `Reveal` wrapper and `useInView` hook drive fade/slide animations that respect `prefers-reduced-motion: reduce` — when reduced motion is enabled, all content renders immediately without animation. The **Accounting Bridge** section (`ChangeDecomposition` with a stepped animation) plays a one-shot sequence (volume effect → ticket effect → reconciliation) only when the section enters the viewport. A sticky **section navigation rail** (`DashboardAnchorRail`) on the right highlights the current Dashboard section (`accounting-bridge`, `revenue-performance`, `monthly-orders`, `monthly-aov`, `monthly-shipping`) and allows direct jumps; on mobile the rail collapses into the section header.

- **Markdown parser (`src/lib/revenue/markdown.ts`):** dependency-free normalizer/parser for the analyst report subset. `normalizeMarkdown` converts CRLF/CR to LF, removes backslash escapes before Markdown punctuation and trims. `parseMarkdown` produces heading blocks (ATX `#` through `######`, plus bold-only lines treated as level-2 headings), paragraphs (joining wrapped lines), unordered lists (`-`, `*`, `+`, bullet character) and ordered lists (`1.`/`1)`). It drops horizontal rules and parses inline `**strong**`, `*emphasis*` and `` `code` ``. It does not implement Markdown tables, links, images, HTML or fenced code blocks.

- **Markdown renderer (`src/components/markdown-report.tsx`):** maps blocks to React elements (`h3`/`h4`/`h5` for headings to preserve page hierarchy, `p`, `ul`/`ol`, inline elements). It never uses raw HTML injection. Both AI-generated and rule-based answer strings are passed through this renderer by the AI analyst tab.

- **Global filters panel:** the filter controls above the tabs are collapsible (`Collapsible` from Radix UI). The open/closed state is stored in `localStorage` (`global-filters-open`) and persists across sessions. The panel includes a **Reset** button that restores the default filters (delivered/all/all/auto months).

## Import flow

### 1. Request-body cap and upload storage

1. `UploadBodyLimitMiddleware` wraps only `POST /api/import`. It computes the raw request limit as `MAX_UPLOAD_TOTAL_BYTES + MULTIPART_OVERHEAD_BYTES (16 KiB) + MAX_UPLOAD_FILES * MULTIPART_OVERHEAD_PER_FILE_BYTES (1 KiB)` (default `300 MB + 16 KiB + 20 KiB = 300 MB + 36 KiB`). A larger `Content-Length` is rejected immediately with HTTP 413; actual `http.request` body chunks are also counted, so chunked bodies or false smaller `Content-Length` headers cannot bypass the limit. The body is not buffered by this middleware; crossing the limit aborts multipart parsing and returns HTTP 413 JSON `{detail: ...}`.
2. FastAPI receives the multipart `files` list (`UploadFile`). The route runs storage in a threadpool. `uploads.py::save_upload_streams` checks that at least one file exists and that the count is at most `MAX_UPLOAD_FILES` (default 20) before reading file bytes.
3. Each file is validated by `safe_filename`: both `/` and `\` are treated as separators, the path prefix is stripped, forbidden/control characters (`<>:"/\|?*` and control characters) are replaced with `_`, leading/trailing dots and spaces are trimmed, Windows reserved device names are prefixed with `_`, and the name must end in `.csv` (case-insensitive). Duplicate stored names get a `-1`, `-2`, ... suffix before the extension.
4. Each stream is read in `UPLOAD_CHUNK_BYTES` (1 MiB) chunks into `DATA_DIR/uploads/<import_id>/<safe-name>` while preserving bytes verbatim. Reading aborts as soon as a chunk would make the file exceed `MAX_UPLOAD_BYTES` (default 50 MB) or the batch exceed `MAX_UPLOAD_TOTAL_BYTES` (default 300 MB); it also rejects any chunk containing a NUL byte (`contains binary data`). After a file is read, a file with no non-whitespace content is rejected as empty.
5. Any storage failure removes the just-created `uploads/<import_id>/` directory and returns HTTP 400 through the route's `ImportValidationError` handling. No upload directory is created when the request has no files or too many files; after those checks pass, the import directory is created before per-file validation and removed on any storage or ingest failure.

### 2. Classification and schema validation

Files are classified by header columns, not by file name (`importer.py::classify`). Headers are read via DuckDB `read_csv(..., header=true, all_varchar=true, normalize_names=true)` with non-UTF-8 files transcoded first; header names are normalized and compared case-insensitively to required sets.

| Kind | Canonical file name | Required? | Required columns | Standard optional columns accepted but not stored |
| --- | --- | --- | --- | --- |
| orders | `olist_orders_dataset.csv` | Yes | `order_id`, `customer_id`, `order_status`, `order_purchase_timestamp` | `order_approved_at`, `order_delivered_carrier_date`, `order_delivered_customer_date`, `order_estimated_delivery_date` |
| items | `olist_order_items_dataset.csv` | Yes | `order_id`, `order_item_id`, `product_id`, `price`, `freight_value` | `seller_id`, `shipping_limit_date` |
| payments | `olist_order_payments_dataset.csv` | No | `order_id`, `payment_sequential`, `payment_type`, `payment_value` | none listed |
| customers | `olist_customers_dataset.csv` | No | `customer_id`, `customer_state` | `customer_unique_id`, `customer_zip_code_prefix`, `customer_city` |
| products | `olist_products_dataset.csv` | No | `product_id`, `product_category_name` | `product_name_lenght`, `product_description_lenght`, `product_photos_qty`, `product_weight_g`, `product_length_cm`, `product_height_cm`, `product_width_cm` |
| translation | `product_category_name_translation.csv` | No | `product_category_name`, `product_category_name_english` | none listed |

The `OPTIONAL` constant in `importer.py` documents the standard optional columns, but the importer only validates/reads the required columns. Any other extra columns are also tolerated and remain only in the preserved original CSV; there is no column-mapping feature.

Classification selects the kind with the highest share of required columns present (`have / len(required)`), requiring a score of at least `0.5`; a strict `>` comparison means the first kind in spec order (`orders`, `items`, `payments`, `customers`, `products`, `translation`) wins ties. A classified file with missing required columns produces an error naming the file and missing columns.

If no kind scores at least 0.5, supplementary detection runs:

- Canonical supplementary names: `olist_order_reviews_dataset.csv` (order reviews), `olist_sellers_dataset.csv` (sellers), `olist_geolocation_dataset.csv` (geolocation), `olist_closed_deals_dataset.csv` (closed deals), `olist_marketing_qualified_leads_dataset.csv` and `olist_mql_dataset.csv` (marketing qualified leads).
- Header heuristics: `review_id` + `review_score`, or `review_id` + `order_id` (order reviews); `seller_id` (sellers); `geolocation_zip_code_prefix` or `geolocation_lat` + `geolocation_lng` (geolocation).
- Any name starting `olist_` and ending `.csv` that is not a canonical revenue filename becomes `supplementary Olist`.

Supplementary files are listed in the import result's `unknown_files` and recorded as `unsupported_file` warnings; their originals stay in the upload folder but they are not parsed into metric tables or listed as ingested files. Any other CSV produces a batch error naming the file and the expected canonical files. A second file of the same revenue kind is ignored with a `duplicate_file` warning; the first seen is used. If either `orders` or `items` is absent after classification, ingestion fails with `Need at least olist_orders_dataset.csv and olist_order_items_dataset.csv`. All schema/classification problems are joined with ` | ` into one HTTP 400 error; no rows are inserted or activated.

### 3. Parsing, cleaning and relationships

- Non-UTF-8 files are decoded as Latin-1 into a temporary UTF-8 CSV in the OS temp directory (prefix `rdi-utf8-`); parsing tries that copy first, then the original, and deletes the temporary copy in `finally`. `_headers` also removes its own temporary copy. Original uploads are never modified.
- Each selected kind is loaded into an in-memory DuckDB staging connection using `read_csv(..., header=true, all_varchar=true, normalize_names=true, sample_size=-1)`. A file that cannot be parsed as CSV produces `Could not parse <name> as CSV. Check that the file uses a header row and comma separators.`
- Cleaning is deterministic and records issues in memory:
  - **Orders:** trim strings, lowercase status, `try_cast` purchase timestamp to `TIMESTAMP`. Exclude rows with blank `order_id` or null timestamp (`invalid_order`). Duplicate valid `order_id` rows keep the row with earliest `purchase_ts`, then file row (`duplicate_order`); disagreements in customer or status add `conflicting_order`. Empty customer/status values do not invalidate an order.
  - **Items:** trim strings, cast price/freight to double. Exclude rows with blank `order_id`, null/non-finite/`<= 0` price, or negative/non-finite freight when present (`invalid_item`). Null freight is allowed and coalesced to 0 with a `missing_freight` warning. Deduplicate valid rows only: nonblank `order_item_id` uses `(order_id, order_item_id)` ordered by file row; blank `order_item_id` uses `(order_id, product_id, price, coalesce(freight, -1))`. Removed rows count as `duplicate_item`; disagreements among rows sharing a nonblank item id add `conflicting_item`. Exclude items whose `order_id` is not in the valid orders set (`unmatched_item`).
  - **Payments:** excluded if `order_id` is blank or `payment_value` is null/non-finite/negative (`invalid_payment` warning). Deduplicate by `(order_id, payment_sequential)` when the sequence is nonblank, otherwise `(order_id, payment_type, payment_value)`; removed rows count as `duplicate_payment`, and disagreements among nonblank sequences add `conflicting_payment`. Payments whose order is not valid are kept out of reconciliation and the stored payments table (`unmatched_payment` warning). If no payments file was supplied, `missing_payments` warning is recorded and the payments table is empty. A supplied payments file with no stored valid rows leaves the table empty without `missing_payments`; downstream availability is based on stored payment rows, so it still reports payments as unavailable.
  - **Customers:** exclude blank `customer_id` (`invalid_customer`); uppercase/trim state; deduplicate by `customer_id` keeping first (`duplicate_customer`, plus `conflicting_customer` when states differ); blank state is kept (`missing_state`) and later maps to `UNASSIGNED`. Orders with no matching customer are warned (`unmatched_customer`). If no customers file was supplied, `missing_customers` warning is recorded and every order maps to `UNASSIGNED`.
  - **Translation:** keep rows where category and English name are both nonblank; deduplicate by category keeping first (`duplicate_translation`, plus `conflicting_translation` on conflicting English names).
  - **Products:** exclude blank `product_id` (`invalid_product`); blank category becomes null; deduplicate by `product_id` keeping first (`duplicate_product`, plus `conflicting_product` when categories differ). When translation data exists, left join by category to attach `category_en`; products with a category not in translation are warned (`missing_translation`) and later keep the original category. Products with null category are warned (`missing_category`) and later map to `unassigned`. Distinct item product ids missing from the products file are warned (`unmatched_product`). If no products file was supplied, `missing_products` warning is recorded and every item maps to `unassigned`.
  - Header-only files produce an `empty_file` warning when DuckDB parses zero data rows.
- The final fact join at analysis time is `items INNER JOIN orders ON order_id`, then `LEFT JOIN customers ON customer_id`, then `LEFT JOIN products ON product_id`. Category labels are cleaned null-safely: English category if present, else original category, else `unassigned`; state is uppercased or `UNASSIGNED`. Payments are never joined to items.

### 4. Persistence, checksums and activation

- For each ingested revenue file, SHA-256 is computed over the stored original bytes in 1 MiB chunks. File metadata (stored name, kind, raw row count, hash) is appended to `import_files`.
- Cleaned frames are copied into persistent DuckDB tables (`orders`, `items`, `payments`, `customers`, `products`) together with the `imports` row, file metadata and `quality_issues` inside one transaction. All new import rows carry `import_id`.
- Inside the transaction, all previously active imports are set inactive and the new `import_id` is set active, so re-uploading never double counts: analysis queries only the active `import_id` (or the requested quality `import_id`).
- On a persistence error the transaction is rolled back, the upload directory is removed and the error propagates. In `POST /api/import`, any exception after storage also triggers `remove_import_uploads(import_id)`, including validation failures raised after `save_upload_streams`.
- Successful imports remain in the database and their upload folders remain on disk as history. `POST /api/imports/{import_id}/activate` switches the active flag transactionally. There is no delete-import endpoint or retention job.

## Metric engine

`analytics.py::analyze` loads one import's tables, defensively re-applies the same dedupe rules, and builds a fact frame with one row per valid item.

| Metric | Definition |
| --- | --- |
| Merchandise GMV | Sum of `price` over valid item rows of orders with a selected status. Freight is excluded. |
| Shipping | Sum of `freight` (from `freight_value`, null coalesced to 0) over the same item rows. Reported separately. |
| Orders (N) | Number of distinct `order_id` with at least one valid item in the period/filters. |
| AOV (A) | GMV / Orders for the same period and filters (0 when orders are 0). |
| Growth | `(GMV month / GMV previous month) - 1`, only for consecutive complete months with positive previous GMV. |
| Decomposition | `dR = (N1 - N0) * (A0 + A1) / 2 + (A1 - A0) * (N0 + N1) / 2`; `reconciles` checks `abs(volume + ticket - delta_gmv) <= TOLERANCE` (0.02). |
| Category / region contributions | Change in slice GMV between the two compared months; baseline/current/delta rounded to 2 decimals; `share_of_delta = delta / sum(delta)` when `abs(sum(delta)) >= 0.005`, else null. Rows are sorted by delta ascending (worst first). Category/state deltas add up to total GMV change. |
| Payment reconciliation | In a comparison, sum of `payment_value` for all payment rows whose `order_id` is in the filtered comparison fact (either compared month), computed from payments separately. `payments_available` is true only when the import's stored payments table has at least one row; total is null and the UI shows `n/a` otherwise. Quality summary reports `payment_gap = payment_total - gmv - shipping` over the whole stored import (all stored valid payments and items, no status/month filter) when payments exist, else `payment_gap: null`. |

### Month completeness and selection

- Completeness is computed from the **global** dataset bounds of the fact frame (orders joined to at least one valid item, before status/category/state filtering): a month is complete when the minimum purchase date is on or before the month's first day and the maximum purchase date reaches the month's last calendar day.
- The `months` table is built from the filtered fact, so only months with rows under the current filters appear; each row's `complete` flag uses the global bounds. Incomplete rows are returned with `growth_pct: null` and `complete: false`.
- `complete_months` is the list of complete months present in the filtered monthly table.
- Explicit month validation: if a requested month is not present in `global_complete`, the error says it is not present in this dataset; if present globally but incomplete, the error says it is incomplete; if complete globally but absent from filtered `complete_months`, the error says it has no data for the current filters. If both months are equal, an error says they must be different. Any of these sets `comparison: null`, clears both months and returns an `error`; no month is substituted.
- Auto-selection: with neither month requested, the last two `complete_months` are compared if at least two exist; with zero or one, `comparison` is null and an explanatory error is returned. With only one month requested, the other is filled from the latest different complete month; if none exists, comparison is null with an error.
- Status default: if the requested status list is empty, `["delivered"]` is used; statuses and filters are lowercased/stripped (category exact match lowercased, state exact match uppercased). `filter_options` lists categories, states and statuses from the whole fact frame before status/category/state filtering.

## API endpoints

`GET` endpoints read query parameters; `POST` JSON endpoints use `AnalyzeRequest` (`baseline_month`, `current_month`, `statuses`, `category`, `state`). `ExplainRequest` extends it with `question` (default `Why did revenue change between the selected months?`).

| Endpoint | Purpose and behaviour |
| --- | --- |
| `GET /api/health` | Always 200: `ok`, `service`, `version` (`1.1.0`), `dataset_loaded`, active `import_id`, `counts` (`orders`/`items`) or null |
| `GET /api/dataset` | Active dataset metadata, months, complete months, filter options, definitions and analysis error; 404 when no dataset is active |
| `POST /api/demo/load` | Regenerates and ingests the synthetic demo under the process lock; 200 import result or 400 validation error |
| `POST /api/import` | Multipart `files` upload; raw body limit 413; storage/schema/validation errors 400; missing multipart field 422; unexpected errors generic 500; 200 import result |
| `GET /api/imports` | All imports newest first plus `active_import_id` |
| `POST /api/imports/{import_id}/activate` | Makes an existing import active; 404 if unknown |
| `GET /api/quality?import_id=` | Quality issues, summary and ingested file checksums for the given or active import; 404 for an unknown `import_id`; without any dataset returns `import_id: null`, empty issues/files and `summary: null` |
| `POST /api/analyze` | Full analysis payload for the active import; 404 when no dataset is active; 200 with `comparison: null` and `error` when no comparison is available |
| `GET /api/categories` | Query `baseline_month`, `current_month`, `statuses` (comma-separated, default `delivered`), `state` (default `all`); returns category slice of the same analysis engine; 404 without active dataset |
| `GET /api/regions` | Query `baseline_month`, `current_month`, `statuses`, `category` (default `all`); returns region slice of the same analysis engine; 404 without active dataset |
| `GET /api/months` | Query `statuses`, `category`, `state`; returns `import_id`, `months`, `complete_months`, `comparison`, `error`; 404 without active dataset |
| `POST /api/explain` | Question starting with `rule:` (case-insensitive, after trimming) runs `explain.rule_based`; otherwise `groq_client.explain_with_groq`. 404 without active dataset. Returns 200 for both success and explicit AI error payloads; no model call when comparison is null |
| `GET /api/groq/status` | Reads current env and returns only `configured` (boolean key presence), `model` (trimmed `GROQ_MODEL`, or null when unset/empty) and `max_completion_tokens` (configured 8192 cap); never returns the key |
| `GET /api/export/report.md` | Markdown report for active analysis + quality; 404 without active dataset; 200 with a no-comparison notice even when `comparison` is null |
| `GET /api/export/bundle` | JSON `{generated_at, analysis, quality, imports}`; 404 without active dataset; 200 with `analysis.comparison: null` when no comparison |
| `GET /api/export/analysis.csv` | Contributions CSV (`slice,key,baseline_gmv,current_gmv,delta_gmv,share_of_delta`) for categories and states; 404 without active dataset or without a comparison; formula-prefixed string labels are prefixed with `'` |
| `GET /api/export/quality` | Quality CSV (`code,severity,count,detail`); supports `import_id`; 404 for unknown `import_id`; returns header-only CSV when no dataset exists |

Export query parameters mirror `/api/analyze`: `baseline_month`, `current_month`, `statuses`, `category`, `state`. Error responses use `{detail: ...}`; `ImportValidationError` is mapped to HTTP 400. `POST /api/import` logs unexpected exceptions and returns the fixed message `Import failed. The CSV files could not be processed.` with HTTP 500; no separate custom global 500 handler exists for the other routes. The Markdown report prints "No payments file was imported" whenever `payments_available` is false, including when a supplied payments file had zero valid rows. The quality CSV is not passed through the contributions CSV formula neutralizer.

CORS allows the configured local origins (`CORS_ORIGINS`; default includes `127.0.0.1`/`localhost` on ports `8080`, `8081`, `5173`), methods `GET` and `POST`, and only the `content-type` request header.

## AI Analyst architecture

### Request routing and configuration

- The only route that invokes an LLM is `POST /api/explain`. The route first calls `analyze(...)` with the request's filters/months/statuses. It then checks whether the trimmed question starts with `rule:` case-insensitively; if so it strips the prefix and calls deterministic `rule_based(clean_question, result)`. Otherwise it calls `explain_with_groq(question, result)`.
- The UI calls `/api/explain` only on button click. The Groq button is disabled while no comparison exists, while a request is in flight, or when `/api/groq/status` reported `configured: false`. The rule-based button is disabled only without a comparison or while busy.
- `GROQ_API_KEY` is read on the backend (`os.environ.get("GROQ_API_KEY", GROQ_API_KEY)`) in `is_configured` and `explain_with_groq`; the key never appears in frontend code or status output. `GROQ_MODEL` defaults to `llama-3.1-8b-instant` when unset/empty. `explain_with_groq` uses the `GROQ_MODEL` value loaded into `config.py` at import, while `GET /api/groq/status` reads `GROQ_MODEL` from the current process environment; restart the process after changing the model so status and requests stay aligned.
- There is no live-call opt-in flag for Groq; a key enables the button and the key plus an explicit click enables the request. `GET /api/groq/status` reports `configured`, `model` and `max_completion_tokens` only; the UI disables the Groq button when `/api/groq/status` fails or reports `configured: false`. `config.py` centralizes `DEFAULT_GROQ_MODEL`, `GROQ_MAX_COMPLETION_TOKENS = 8192` and `GROQ_VERIFIED_MODEL_LIMITS`: official Groq docs checked 2026-12-31 list `llama-3.1-8b-instant` at 131,072 context / 131,072 max output and `openai/gpt-oss-120b` at 131,072 context / 65,536 max output; 8,192 is verified supported by both (previously 1,536).

### Groq request and response

`explain_with_groq(question, analysis)`:

1. If `analysis["comparison"]` is missing/falsy, returns `mode: "error"`, label `AI-GENERATED (Groq)`, error `No complete-month comparison is available.`, `answer: null`, `facts_used: []` without calling the SDK.
2. If no key, returns the same error shape with `Groq is not configured. Set GROQ_API_KEY in the backend environment.` No fallback.
3. Lazily imports `groq.Groq`, constructs `Groq(api_key=api_key)`, and sends a system prompt plus one user message:
   - System prompt (`_SYSTEM_PROMPT`): answer only from supplied aggregate JSON facts; do not invent amounts/percentages/categories/states; do not calculate, estimate, round or infer numerical values not present; state numerical values exactly as written; describe missing numbers qualitatively; do not claim contribution caused the change; separate observed patterns from possible explanations; never mention individual customers/orders; never include customer ids, order ids or raw rows; never use `prove`, `caused` or `because` to link a slice to the change; warn that incomplete months are partial comparisons; write a concise Markdown report with the six level-2 headings in order (`Executive Summary`, `Observed Data`, `Main Contributors`, `Possible Explanations`, `Recommended Investigation`, `Data Limitations`); use short paragraphs/bullets; in `Data Limitations` mention only limitations specific to the supplied facts (such as an incomplete month or missing payments) and omit generic disclaimers; use standard Markdown markers without escaping them.
   - User message: `"Answer from these aggregates only:\n"` plus compact JSON (`separators=(",", ":")`) of `_aggregate_facts(question, analysis)`.
   - `_aggregate_facts` payload keys: `question`; `baseline_month`, `current_month`, `baseline_incomplete`, `current_incomplete`; `baseline_gmv`, `current_gmv`, `delta_gmv`, `delta_pct`; `baseline_orders`, `current_orders`, `delta_orders`; `baseline_aov`, `current_aov`, `delta_aov`; `baseline_shipping`, `current_shipping`, `delta_shipping`; `volume_effect`, `ticket_effect`; `reconciles`; `payments_available`; `payment_total_on_included_orders`; `category_contributions` (all rows: `category`, `baseline_gmv`, `current_gmv`, `delta_gmv`, `share_of_change`); `state_contributions` (all rows: `state`, `baseline_gmv`, `current_gmv`, `delta_gmv`, `share_of_change`); `months` (only rows where `complete` is true, with `month`, `gmv`, `orders`, `aov`); and `active_filters` (`statuses`, `category`, `state`). It contains no customer ids, order ids or raw rows.
   - Call parameters: `temperature=0.2`, `max_completion_tokens=8192` (`config.GROQ_MAX_COMPLETION_TOKENS`; previously 1536).
4. Actual usage metadata (`response.usage`) is extracted without inventing missing values: `usage: {prompt_tokens, completion_tokens, total_tokens, remaining_completion_tokens}` or `usage: null` when Groq reports none. Each count is a non-negative integer or `null`; invalid counts are ignored. `total_tokens` is derived only when prompt and completion are both actual and total is absent. `remaining_completion_tokens = max(0, 8192 − completion_tokens)` when completion tokens are reported, otherwise `null`; it is the configured completion-budget remainder, not remaining context-window capacity.
5. Failure handling returns `mode: "error"`, label `AI-GENERATED (Groq)`, `answer: null`, `facts_used: []`, `truncated: false`, `usage: null` (or captured usage where available for non-choice/empty replies), `max_completion_tokens: 8192` and a sanitized `error`: missing/empty SDK choices, empty/whitespace content, `ImportError` (`Groq SDK is not installed.`), and any SDK/network/HTTP exception mapped by `_groq_error_message`: special HTTP 413 TPM rate-limit message with optional parsed limit/requested counts; HTTP 413 too-large message; context-window rejections (HTTP 400 `context_length_exceeded` or context-length text) explicitly say the prompt and analytics context exceed the model's context window; HTTP 401/403 authentication failed; HTTP 429 rate limit exceeded; HTTP 404 configured model unavailable; generic `Groq request failed (<ExceptionType>).`. Raw provider bodies, organization ids, credentials and request payload are not included.
6. Length-limited responses (`finish_reason` case-insensitively in `length`, `max_tokens`, `max_completion_tokens`) return `mode: "truncated"`, label `AI-GENERATED (Groq · <model>) · TRUNCATED`, any partial `answer` text (or null if none), `warning` stating truncation at the 8,192-token completion cap, that the report may be incomplete and actual completion tokens when reported, `truncated: true`, `truncation_reason`, `usage`, `max_completion_tokens` and `facts_used: ["aggregates_only"]` when text exists. Truncated output is never presented as complete.
7. On success returns `mode: "groq"`, `label: "AI-GENERATED (Groq · <model>)"`, `answer: text.strip()` exactly as generated, `question`, `facts_used: ["aggregates_only"]`, `error: null`, `warning: null`, `truncated: false`, `truncation_reason: null`, `usage` metadata (or null if missing), `model` and `max_completion_tokens: 8192`.

There is **no post-generation numeric/percentage/state-code/direction/factual validator**. Non-empty Groq responses, including unsupported figures, wrong direction or causal wording, are returned unchanged; the frontend renders them as Markdown with the AI-GENERATED label. Empty responses remain errors; truncated responses are preserved only as explicitly labelled incomplete partial reports. The frontend (`src/lib/revenue/analyst.ts` + `AnalystView`) shows actual Groq token usage near the report, `Not reported` for missing metadata, a warning and partial-report label for truncated replies, and errors via `role="alert"`. While typing it shows a lightweight local approximate estimate (characters ÷ 4) for the question only, with no API call and an explicit note that the final prompt also includes system instructions and aggregated analytics context.

### Rule-based path

`explain.py::rule_based(question, analysis)` is independent of Groq, makes no model/network call, and returns `mode: "rule-based"`, `label: "RULE-BASED (no model called)"`. With no comparison it returns a short no-comparison narrative. Otherwise it copies numbers from the analysis payload to build:

- `observed`: GMV direction and change, orders/AOV movement, symmetric split with the caveat that the parts are arithmetic and not causes, plus the top two category movers and top two state movers sorted by absolute non-zero delta (positive offsets included).
- `possible_explanations`: conditional lower-order-count or lower-AOV hypotheses (explicitly not proven) plus a suggestion to investigate concentrated category/state slices.
- `answer`: joined narrative including observed lines, possible explanations, a rule-based/no-model/shipping-separate/payment-separate/contribution-not-cause note, and optional question-specific advice for state/region, order/AOV/ticket or category questions.
- `limitations`: correlation/contribution is not causation; only complete months and delivered orders are compared by default; no customer-level data was sent to any model.
- `facts_used`: `["gmv", "orders", "aov", "volume_effect", "ticket_effect", "categories", "regions"]`.

State advice recommends looking for the largest negative state contribution when a negative state delta exists; if state rows exist but none is negative it says no state had a negative contribution, and if there are no state rows it says no state breakdown is available. The frontend renders `answer` through `MarkdownReport` and separately lists `observed` and `possible_explanations` when present.

### Legacy helper and residual UI fields

`backend/app/gemini_client.py` remains in the repository with its own legacy tests, the `GEMINI_API_KEY`/`GEMINI_MODEL` config constants, and the `GEMINI_ALLOW_LIVE` environment flag read directly inside that helper. It is not imported or called by `main.py` or any active route, and its fallback behavior is not the active AI Analyst behavior. `ExplainResult` in the frontend still declares optional `note` and `rejected_claims` fields from an earlier response shape, and `AnalystView` renders them if present; current Groq and rule-based paths do not produce them.

## Data lifecycle and privacy boundaries

- **Local by default:** all CSV parsing, analytics and rule-based analysis run in the local Python process; the DuckDB store and uploads live under `DATA_DIR` (default `backend/data`, configurable by env). No external database server, account system or authentication is used by the app.
- **Persistent local artifacts:** `analytics.duckdb` keeps cleaned tables for every import, import metadata/active flag, quality issues and ingested-file checksums; `uploads/<import_id>/` keeps exact uploaded bytes (including supplementary files); `synthetic/` holds generated demo CSVs. Older imports are not deleted on re-upload or activation. See `db.py` DDL and `importer.py` for the tables.
- **Temporary artifacts:** Latin-1 transcoded copies are written to the OS temp directory and deleted after parsing; DuckDB staging is in memory and closed. Failed upload storage/validation removes its upload directory; failed persistence rolls back and removes the upload directory through the API route.
- **No automatic retention/erasure:** the codebase contains no TTL, cleanup job, delete-import route or secure-wipe routine. Successfully uploaded originals and imported rows persist until `DATA_DIR` is removed externally. The project does not promise immediate erasure of browser/OS temp files, logs or Groq-side data.
- **Groq boundary:** only when the user clicks **Ask AI Analyst (Groq)** (or calls the endpoint without `rule:`) are aggregate facts and the typed question sent to Groq. The aggregate facts contain no customer ids, order ids or raw rows; the question is free text typed by the user and should not contain identifiers. The key stays server-side. The Groq request necessarily leaves the local instance and is subject to Groq's handling outside this repository's control.
- **Deployment scope:** the intended use is a disposable local analysis instance. Hosted API deployment, multi-user access control, ephemeral filesystem behavior and hosted retention have not been implemented or verified. The production frontend build is a Vercel/Nitro artifact and does not bundle the Python API.

## Processes, build and deployment

- API: `127.0.0.1:8000` by default. `run.py` hardcodes host `127.0.0.1` and reads `BACKEND_PORT`/`WEB_PORT` at import, before loading the project-root `.env`; port overrides must therefore be exported in the shell to affect `run.py`'s listener and readiness URLs. `config.py`/`serve()` read `BACKEND_HOST` and `BACKEND_PORT` (and `config.py` loads `backend/.env` at import).
- Web dev server: `127.0.0.1:8080` by default (`WEB_HOST`/`WEB_PORT` read by `vite.config.ts`), proxying `/api` to `http://127.0.0.1:${BACKEND_PORT || 8000}`. `run.py` starts `npm run dev` with the loaded environment; the child Vite process reads `WEB_HOST`, `WEB_PORT` and `BACKEND_PORT` from it, while `run.py`'s readiness check uses its import-time `WEB_PORT` on `127.0.0.1`. Setting a port only in root `.env` can therefore move the child while `run.py` waits on the default port.
- `python run.py` (or `start.bat`/`startup.sh`) loads project-root `.env`, re-executes itself inside the project `.venv` when present, starts uvicorn and `npm run dev`, waits for `/api/health` and the web URL, optionally opens the browser, and terminates the child process tree on exit (`taskkill /F /T` on Windows for Vite's process tree).
- `npm run build` runs `vite build` through `scripts/with-app-env.mjs` and then the scaffold `db:migrate` script; it emits a Vercel/Nitro frontend artifact under `.vercel/output/`. `npm run preview:restart` (Linux `/proc`-based `scripts/preview.mjs`) serves the built frontend on `127.0.0.1:8081`; on Windows use `npm run build` and `node scripts/with-app-env.mjs vite preview`. The preview and dev server both proxy `/api` to the local API.
- FastAPI mounts `ROOT/dist` at `/` only if a `dist/` directory exists; the Nitro/Vercel preset does not produce `dist/`, so local one-command startup uses the Vite dev server. A deployed frontend needs the Python API hosted separately; that deployment path is not configured in this repository.
- In local tests, `backend/tests/conftest.py` redirects `DATA_DIR` to a temporary directory so tests do not touch `backend/data`.
