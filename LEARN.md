# Learning this project

Revenue Drop Investigator is an e-commerce revenue investigation tool developed and tested using the Brazilian Olist E-Commerce dataset. It supports Olist-compatible CSV files that follow the expected file structure, column names and relationships. It is not a universal CSV importer: custom column mapping is not implemented, and arbitrary retail, POS, CRM or ERP exports are out of scope.

## What happens on a request

1. **Page load.** The React app calls `GET /api/health` through `ensureDemo()`. If `dataset_loaded` is false, it calls `POST /api/demo/load` to generate and ingest the labelled synthetic demo (`SYNTHETIC DEMO DATA`). It then loads `POST /api/analyze`, `GET /api/quality`, `GET /api/imports` and `GET /api/groq/status`.
2. **Filters.** The global controls send baseline/comparison month, one status, category and state to `POST /api/analyze`. While months are on auto, filter changes send `null` months so the backend picks the last two complete months for the new filters; explicitly choosing a month pins both month fields.
3. **Analysis.** FastAPI asks DuckDB for the active import's tables. Pandas/NumPy build one fact row per valid item (`items INNER JOIN orders`, then `LEFT JOIN customers` and `LEFT JOIN products`) and compute monthly totals, completeness, comparisons, decomposition and category/state slices. Payments are read from a separate table and never joined to items.
4. **Display.** Every tab renders the JSON returned by the API. React/Recharts never calculate GMV, orders, AOV or contributions; `src/lib/revenue/dashboard.ts` only sorts and takes the top 10 API rows by current-month GMV for the Dashboard charts.
5. **Follow-up actions.** Uploading CSVs or restoring the demo resets filters and reloads analysis, quality and import history. Clicking **Ask AI Analyst (Groq)** calls `POST /api/explain`; clicking **Generate Rule-Based Analysis** sends the same question prefixed with `rule:` so the backend uses the deterministic analyst. Exports are direct links to API endpoints, with client-side disablement for the three comparison exports when no comparison exists.

## Modules

| Module | Role |
| --- | --- |
| `backend/app/uploads.py` | `UploadBodyLimitMiddleware` caps the raw `POST /api/import` body; `save_upload_streams` enforces count/extension/name/size/NUL/empty checks while copying in 1 MiB chunks with safe names and failure cleanup |
| `backend/app/importer.py` | Classifies CSVs by headers (minimum 0.5 required-column match), handles supplementary Olist files, decodes UTF-8/Latin-1, parses through DuckDB, validates and deduplicates rows, checks relationships, records quality issues/checksums, and persists per `import_id` in one transaction |
| `backend/app/analytics.py` | Fact frame, GMV/orders/AOV/shipping, global month completeness, auto/explicit month selection, symmetric decomposition, category/regional slices and payment reconciliation |
| `backend/app/db.py` | Thread-local DuckDB connections, process-wide `RLock` for writes/multi-step reads, and schema for imports/files/issues and cleaned tables |
| `backend/app/explain.py` | Deterministic rule-based analyst; copies numbers from the analysis payload and makes no model/network call |
| `backend/app/groq_client.py` | Optional Groq AI Analyst: aggregate-only payload, six-section Markdown prompt, centralized 8192-token completion cap, actual Groq usage metadata, partial truncated replies marked incomplete, sanitized explicit errors, no post-generation validator, no silent fallback |
| `src/lib/revenue/analyst.ts` | Pure helpers for Groq usage rows/missing metadata, truncation/error notices and the approximate local question-token estimate |
| `backend/app/gemini_client.py` | Legacy unused Gemini helper with its old rule-based fallback; not imported by the active API or UI and not active behavior |
| `backend/app/main.py` | FastAPI routes, CORS, export generation (including Markdown report and formula-neutralized contributions CSV), AI routing and safe import error handling |
| `backend/app/synthetic.py` | Deterministic synthetic Olist-shaped demo dataset with a planted decline |
| `backend/app/config.py` | Environment-driven paths, upload limits, CORS and AI configuration; loads `backend/.env` at import |
| `src/routes/index.tsx` | All tabs, global filters, Overview, Dashboard, Revenue, Categories, Regions, AI analyst, Data quality, Exports and request sequencing |
| `src/lib/revenue/api.ts` | The frontend's API calls, response/error parsing, formatting and `topMover` helper; still types optional legacy `note`/`rejected_claims` fields |
| `src/lib/revenue/dashboard.ts` | `topSlicesByCurrent`: copy-sort API slices by `current` descending (key ascending on ties), limit to 10 |
| `src/lib/revenue/markdown.ts` | Dependency-free parser/normalizer for the analyst Markdown subset |
| `src/components/markdown-report.tsx` | Safe React renderer for Markdown blocks/inlines (no raw HTML injection) |
| `run.py`, `start.bat`, `startup.sh` | Local one-command start for API and Vite |

## Import pipeline worth understanding

1. **Raw request cap first.** `UploadBodyLimitMiddleware` wraps only `POST /api/import`. It computes `MAX_UPLOAD_TOTAL_BYTES + 16 KiB + MAX_UPLOAD_FILES * 1 KiB` (default 300 MB + 36 KiB). A too-large `Content-Length` is rejected immediately with HTTP 413; actual body chunks are also counted, so chunked or understated requests cannot slip past. The middleware does not buffer the body and aborts multipart parsing once the limit is crossed. This replaced the earlier behavior where an oversized request could transfer fully before storage limits were checked.
2. **Count/name/extension before reading bytes.** Storage rejects zero files or more than `MAX_UPLOAD_FILES` before creating the upload folder. `safe_filename` handles both `/` and `\`, strips directories, replaces bad characters with `_`, trims dots/spaces, prefixes Windows reserved names with `_` and requires `.csv`.
3. **Bounded streaming copy.** Files are copied in 1 MiB chunks to `DATA_DIR/uploads/<import_id>/`. Per-file (`MAX_UPLOAD_MB`, default 50) and total (`MAX_UPLOAD_TOTAL_MB`, default 300) limits are checked as chunks arrive. NUL bytes, whitespace-only/zero-byte files and limit violations fail the upload, and the partial import folder is removed. Successful uploads preserve the exact original bytes.
4. **Column-based classification.** DuckDB reads headers (`read_csv` with `normalize_names=true`, `all_varchar=true`); headers are lowercased and compared with required-column sets. A kind needs at least half of its required columns present (`score >= 0.5`); highest score wins, with ties resolved by fixed order `orders`, `items`, `payments`, `customers`, `products`, `translation`. A file classified into a kind but missing required columns fails with a message naming the missing columns. Only `orders` and `items` are required files; the other four are optional but still classified/validated if provided (for example, a present payments file must contain all payments required columns).
5. **Supplementary files.** If no revenue kind scores at least 0.5, canonical supplementary names (reviews, sellers, geolocation, closed deals, marketing qualified leads/MQL), header heuristics (reviews, sellers, geolocation) and any other `olist_*.csv` are accepted and ignored with an `unsupported_file` warning. They stay in the upload folder but are not parsed, stored in metric tables or checksummed as ingested files. Any other unrecognised `.csv` fails the batch.
6. **Encodings.** Valid UTF-8 (including BOM) is read directly. Any file failing strict UTF-8 is decoded as Latin-1 into a temporary UTF-8 CSV under the OS temp directory for parsing; that copy is deleted afterwards and the original is untouched. The parser uses DuckDB `read_csv(..., all_varchar=true, normalize_names=true, sample_size=-1)`, staging raw tables in an in-memory DuckDB connection before cleaning.
7. **Clean and validate.** Orders/items/payments/customers/products/translation are cleaned with deterministic rules (see below), and every exclusion/warning is recorded as a quality issue. `empty_file` is recorded for header-only files; the import can still succeed with zero rows.
8. **Persist and activate.** Each ingested revenue file gets a SHA-256 checksum and raw row count in `import_files`. Cleaned frames, import metadata, file metadata and quality issues are inserted in one persistent DuckDB transaction. Inside that transaction all previous imports are marked inactive and the new `import_id` active, so re-uploading never double counts. A transaction error rolls back and removes the upload folder; the API route also removes the upload folder if ingestion fails after storage.
9. **History.** Older imports stay in DuckDB and their upload folders stay on disk; `/api/imports/{import_id}/activate` switches the active flag transactionally. There is no delete-import endpoint or retention job.

### Quality codes and cleanup rules

- **Orders:** invalid if blank `order_id` or unparseable purchase timestamp (`invalid_order`). Duplicates keep earliest valid purchase timestamp, then file order (`duplicate_order`, count is duplicate order ids); disagreements on customer/status add `conflicting_order`.
- **Items:** invalid if blank `order_id`, missing/non-numeric/non-finite/`<=0` price, or negative/non-numeric/non-finite freight when present (`invalid_item`). Missing freight is allowed as zero shipping (`missing_freight`). Only valid rows are deduplicated: nonblank `order_item_id` by `(order_id, order_item_id)`, blank by `(order_id, product_id, price, coalesce(freight, -1))`, keeping first file row (`duplicate_item`). Nonblank item-id duplicates that disagree on product/price/freight add `conflicting_item`. Items without a valid order are excluded (`unmatched_item`).
- **Payments:** blank order id or null/non-finite/negative value are ignored (`invalid_payment`, warning); dedupe by `(order_id, payment_sequential)` when sequence is nonblank, else `(order_id, payment_type, payment_value)` (`duplicate_payment`), conflicts add `conflicting_payment`; payments without a valid order are excluded from reconciliation (`unmatched_payment`, warning). No payments file adds `missing_payments`; a supplied file with zero valid rows does not add `missing_payments` but still makes payment reconciliation unavailable because availability is based on stored payment rows.
- **Customers:** blank id excluded (`invalid_customer`); first row per id kept (`duplicate_customer`), state conflicts add `conflicting_customer`; blank state kept and reported (`missing_state`); orders without a matching customer add `unmatched_customer`; no customers file adds `missing_customers`. Missing states roll up as `UNASSIGNED`.
- **Products/translation:** blank product id excluded (`invalid_product`); translation rows need both category and English name nonblank; first row per key kept (`duplicate_translation`, `duplicate_product`), disagreements add `conflicting_translation`/`conflicting_product`; no translation for a product category adds `missing_translation` (original name kept); null category adds `missing_category` (rolls up to `unassigned`); distinct item product ids missing from products add `unmatched_product`; no products file adds `missing_products`.
- **Files:** header-only parsed file (`empty_file`), ignored supplementary file (`unsupported_file`), extra file of a kind already seen (`duplicate_file`).

## Python and database ideas worth being able to say

- A virtual environment isolates packages and `requirements.txt` pins them. `run.py` re-executes itself inside the project `.venv` when launched from another interpreter, and `start.bat`/`startup.sh` select the local `.venv` interpreter directly when present.
- DuckDB is an analytical database in one local file (`DATA_DIR/analytics.duckdb`, default `backend/data/analytics.duckdb`). Connections are per-thread; a process-wide `RLock` serializes imports and multi-step analytical reads. The app does not need an external or managed database server.
- DuckDB stages messy CSV data as text first (`all_varchar=true`), then SQL casts and filters into cleaned tables, and pandas copies cleaned frames into the persistent store. This avoids pretending every raw value is already a number or timestamp.
- The fact join is `items INNER JOIN orders` because an item only belongs in revenue if its order is valid; customer and product joins are `LEFT JOIN` so missing dimension rows do not silently drop GMV. They roll up under `UNASSIGNED` / `unassigned`. Payments are never joined into items because one order can have multiple payment rows, which would multiply item GMV.
- `import_id` tags every cleaned row and metadata row. Transactions protect the import and active switch. `import_id` also scopes every read so two imports never stack.
- Pydantic models (`AnalyzeRequest`, `ExplainRequest`) validate request JSON before the analysis engine receives it. FastAPI's `TestClient` exercises endpoints without opening a port.
- Upload handling has two layers: middleware bounds the raw HTTP body before multipart parsing, and `save_upload_streams` enforces per-file/batch/count/name/content rules during a bounded-chunk copy. An accepted Starlette `UploadFile` may be spooled by Starlette, but the middleware prevents oversized raw bodies from being accepted by the route.
- `UploadBodyLimitMiddleware` only intercepts `POST /api/import`; other endpoints are not body-capped by it.

## The identity

If revenue is orders times average order value, the change splits exactly into:

- how many orders changed, priced at the average of the two average-order-value figures: `(N1 - N0) * (A0 + A1) / 2`
- how average order value changed, applied to the average of the two order counts: `(A1 - A0) * (N0 + N1) / 2`

The API returns `volume_effect`, `ticket_effect` and `reconciles` (`abs(volume + ticket - delta_gmv) <= 0.02`). Equal contribution is an accounting identity, not a cause. It says where the arithmetic moved, not why customers ordered differently.

## Month rules worth remembering

- A month is complete when the **whole dataset** covers the full calendar month: the earliest purchase day is on or before day 1 and the latest purchase day reaches the month's last day. Bounds come from the full fact frame before filters. Looking only at filtered rows would let a filter turn a partial month into a fake complete month; checking only the end date would mark a dataset's partial first month (for example Olist starting 2016-09-04) complete and invent huge growth.
- The filtered monthly table only includes months with filtered rows, but each row's `complete` flag uses the global bounds. Incomplete months remain visible and labelled `Incomplete`; growth is suppressed for them.
- Growth compares consecutive complete months only and requires positive previous GMV.
- With no month selection, the API picks the last two complete months for the current filters. With one month selected, it fills the other from the latest different complete month. Zero/one complete month returns no comparison and an explanatory error.
- If the user explicitly picks an invalid month (not present, globally incomplete, empty after filters, or identical to the other month), the API returns `comparison: null` and a clear error. Silently substituting another month would show a number the user did not ask for.
- Changing a filter while months are on auto asks the backend to auto-select again. Pinning a month in the UI makes both month fields explicit and preserves them across filter changes.

## Payments and contribution rules worth remembering

- A missing payments file means reconciliation is unavailable (`payments_available: false`, `payment_total_on_included_orders: null`, quality `payment_gap: null`), not a `$0` total or a gap of minus GMV. The same unavailable state applies when a payments file is present but has zero stored valid rows; only the absent-file case records `missing_payments`.
- In a comparison, payment reconciliation sums payment values for orders present in the filtered comparison fact (both months). Quality payment gap is over all stored tables in the import, unfiltered by month/status.
- Category/region slices are sorted by delta ascending (worst first); deltas add up to the GMV change. `share_of_delta` is null when the total delta is effectively zero (`abs(total) < 0.005`). `delta_pct` is null when baseline GMV is 0.
- Category labels that are null/NaN/blank must be checked null-safely, not converted with `str(value)`, or pandas can turn them into the literal category `nan`. Category display uses English translation if present, else original category, lowercased; state is uppercased; missing values become `unassigned`/`UNASSIGNED`.

## Upload and encoding lessons

- Validate names/extensions before reading bytes; reject traversal names (both separators) and Windows reserved device names; deduplicate stored names.
- Bound both the raw request (middleware) and the on-disk copy (streaming storage). The raw cap returns 413; storage limit/validation errors return 400. The raw body cap is intentionally slightly larger than the batch data limit to allow multipart overhead.
- Valid UTF-8 with BOM works. Non-UTF-8 files are treated as Latin-1 for parsing via a temporary UTF-8 copy; other encodings are not guaranteed. The original upload is left untouched.
- Header-only files are accepted with `empty_file`; whitespace-only/zero-byte files are rejected. Supplementary Olist files are preserved/ignored, not failed. Extra files of the same revenue kind are ignored with a warning, first in upload order wins.
- Every failure path in the API route cleans the new upload folder; transaction failure also rolls back. The active dataset remains the previous one.

## Dashboard and Markdown rendering

- **Dashboard** is the second tab and makes no extra API request: it consumes the same `/api/analyze` response as every other view. With a comparison it shows five KPIs (GMV, GMV change, orders, AOV, separate shipping), four monthly trend line charts (GMV, orders, AOV, shipping) and two horizontal current-month GMV bar charts. `topSlicesByCurrent` sorts a copy of the API rows by `current` descending (key ascending on ties) and takes up to 10; chart values remain the API's `current` values. Without a comparison it still shows trend charts and a no-comparison panel. A `Refreshing dashboard...` status shows while filter refreshes load.

  The Dashboard experience (`dashboard-experience.tsx`) adds scroll-triggered reveal animations via `dashboard-motion.tsx` (`Reveal` wrapper and `useInView` hook). Animations are CSS-driven and respect `prefers-reduced-motion: reduce` — when reduced motion is enabled, all content renders immediately without animation. The **Accounting Bridge** (`ChangeDecomposition`) animates the symmetric decomposition step-by-step (volume effect → ticket effect → reconciliation check) and only starts when the section enters the viewport. A sticky **section navigation rail** (`DashboardAnchorRail`) on the right highlights the current Dashboard section (Accounting bridge, Revenue performance, Monthly orders, Monthly AOV, Monthly shipping) and allows direct jumps; on mobile it collapses into the section header.

- **Markdown report rendering** is a small dependency-free parser (`markdown.ts`) plus React renderer (`markdown-report.tsx`). It normalizes CRLF and backslash-escaped Markdown punctuation, parses headings (ATX `#`-`######` and bold-only lines as level-2 headings), paragraphs, unordered/ordered lists and inline bold/emphasis/code; it drops horizontal rules and never injects raw HTML. It maps headings into `h3`/`h4`/`h5` to preserve page hierarchy. It deliberately does not implement Markdown tables, links, images, code fences or raw HTML, and supports only the report subset the model is asked to produce.

- **Collapsible Global Filters.** The global filters panel above the tabs can be collapsed or expanded with a chevron button. The open/closed state is stored in `localStorage` (`global-filters-open`) and persists across sessions. A **Reset** button restores the default filters (delivered/all/all/auto months).

## AI analyst choices worth remembering

- **Aggregate only.** The Groq payload contains computed aggregates and the typed question: month names/flags, GMV/orders/AOV/shipping totals and deltas, volume/ticket effects, reconcile flag, payments availability/total on included orders, all category and state contribution rows, complete-month trend rows (`month`, `gmv`, `orders`, `aov`) and active filters. It contains no customer ids, order ids or raw rows from the dataset. The question is user-entered free text and is sent as-is, so avoid typing identifiers.
- **Structured report and verified limits.** The system prompt requires exactly six level-2 headings in order: `Executive Summary`, `Observed Data`, `Main Contributors`, `Possible Explanations`, `Recommended Investigation`, `Data Limitations`. It asks for short paragraphs/bullets, only supplied numbers, hypotheses rather than proven causes, incomplete-month warnings, limitations specific to the supplied facts and standard unescaped Markdown. Requests use compact JSON, `temperature=0.2` and `max_completion_tokens=8192` (centralized in `config.GROQ_MAX_COMPLETION_TOKENS`; previously 1536) with default model `llama-3.1-8b-instant` (`GROQ_MODEL` override read at config import). Official Groq docs checked 2026-12-31 list `llama-3.1-8b-instant` at 131,072 context / 131,072 max output and `openai/gpt-oss-120b` at 131,072 context / 65,536 max output, so 8,192 is verified supported by both and leaves room for the prompt and aggregate facts.
- **Actual usage and local estimate.** Groq's response `usage` is parsed as actual `prompt_tokens`, `completion_tokens` and `total_tokens`; missing metadata stays `null` and is shown as `Not reported`, never invented. `remaining_completion_tokens = max(0, cap − actual completion_tokens)` is remaining completion budget, not remaining context-window capacity. Total is derived only when prompt and completion counts are both actual and the provider omitted total. The UI shows actual usage near the response, plus an approximate local char ÷ 4 estimate for the typed question only (no network call; excludes system instructions and aggregated analytics context).
- **No post-generation validator; truncation is explicit.** Non-empty successful responses are returned trimmed and unchanged; there is no numeric, percentage, state-code, direction or factual validator and no claim rejection/replacement. Missing choices and empty answers return errors. Length-limited responses (`finish_reason` of `length`, `max_tokens` or `max_completion_tokens`) return `mode: "truncated"`, label ending `TRUNCATED`, `truncated: true`, `truncation_reason`, a warning with actual completion tokens when reported, usage metadata and any partial answer; the UI marks the partial report incomplete rather than complete. Groq success answers are labelled `AI-GENERATED (Groq · <model>)` and should be checked against computed numbers.
- **No silent fallback.** Missing key, missing SDK, SDK/network/auth/context-window/rate-limit errors (including parsed HTTP 413 TPM rate-limit messages, HTTP 401/403 authentication, HTTP 429 rate limits, HTTP 404 unavailable model and context-length rejections), missing choices, empty content and no-comparison requests return `mode: "error"` with a sanitized message and `answer: null` under `AI-GENERATED (Groq)`. No model switching. The rule-based analyst is a separate explicit action.
- **Rule-based path is independent.** `explain.py::rule_based` calls no model/network and copies numbers from the analysis payload. It reports GMV/orders/AOV/split movement, top two category and state movers by absolute non-zero delta (both directions), conditional possible explanations, question-specific guidance and caveats. It is labelled `RULE-BASED (no model called)`. The UI renders its `answer` through `MarkdownReport` and also lists `observed` and `possible_explanations`.
- **Key handling.** `GROQ_API_KEY` stays on the backend. `GET /api/groq/status` returns only `{configured, model, max_completion_tokens}` and never the key. The UI sends a Groq request only when the user clicks the button; there is no automatic model call on page load/filter change. The Groq button is disabled without a valid comparison, while asking, or when Groq status is not configured. `.env` is loaded when the process starts; restart for changed keys or models. `GET /api/groq/status` reads `GROQ_MODEL` from the current environment, while `explain_with_groq` uses the value loaded at import — restarting keeps them aligned.
- **Legacy code is not active.** `gemini_client.py` remains with its config constants and legacy tests (it used to silently fall back to rule-based output), but the active API does not import it. `requirements.txt` still lists `google-genai`; `api.ts` and the AI tab still allow optional `note`/`rejected_claims` fields for old response shapes, though current paths do not emit them.

## Privacy and lifecycle

- No accounts/sign-in; all parsing, metrics and rule-based analysis run in the local Python process. Only a user-clicked Groq call leaves the machine, carrying aggregates plus the typed question.
- Under `DATA_DIR` (default `backend/data`), the app persists: `analytics.duckdb` (cleaned tables, import history/active flag, quality issues, file checksums), `uploads/<import_id>/` (exact uploaded originals including ignored supplementary files), and `synthetic/` (generated demo CSVs). Older imports and uploads are retained and reactivatable; nothing prunes them automatically.
- Non-UTF-8 parsing copies are temporary and deleted after parsing; DuckDB staging is in-memory; failed imports clean their upload folder and roll back persistence. Successful data persists until the local data directory is removed externally (with the app stopped). There is no TTL, delete-import endpoint, retention job, encryption at rest, access-control layer or backup in the app; the code does not promise immediate erasure of OS/browser temp files, logs or Groq-side data.
- Intended deployment is disposable local analysis. Hosted/multi-user behavior, ephemeral storage, hosted erasure and Python API hosting are not implemented or verified. The `npm run build` frontend artifact does not bundle the Python API.

## Exports and API details

- API endpoints: `/api/health`, `/api/dataset`, `/api/demo/load`, `/api/import`, `/api/imports`, `/api/imports/{id}/activate`, `/api/quality`, `/api/analyze`, `/api/categories`, `/api/regions`, `/api/months`, `/api/explain`, `/api/groq/status`, `/api/export/report.md`, `/api/export/bundle`, `/api/export/analysis.csv`, `/api/export/quality`.
- Markdown report always returns 200 when an active import exists; with no comparison it returns the dataset/filter header plus the no-comparison message, not metric tables. With a comparison it includes headline metrics, decomposition, category/state tables, payment reconciliation or a fixed missing-payments notice, quality issues, definitions and a causal caveat; it has no monthly trend table.
- JSON bundle always returns 200 with an active import; `analysis.comparison` may be null. Contributions CSV returns 404 without a comparison. Quality CSV is always available (header-only with no data) and 404s for an unknown explicit `import_id`.
- The Exports UI disables report/bundle/contributions links without a comparison even though direct report/bundle calls return 200 notices; quality CSV stays active.
- Contributions CSV formula neutralization prefixes text labels starting with `=`, `+`, `-`, `@`, tab, CR or LF with `'`. Numeric fields are untouched. The quality CSV is not neutralized.
- `_money` and CSV export columns are display formats; backend metric values are computed from rounding at the API boundary. `share_of_delta` is formatted to 6 decimals in contributions CSV and blank when null.
- Only `POST /api/import` has custom generic 500 handling (`Import failed. The CSV files could not be processed.`); no other custom global 500 handler is defined.

## Verification commands and current counts

```powershell
$env:PYTHONPATH = (Get-Location).Path
.\.venv\Scripts\python.exe -m pytest backend/tests -q -p no:cacheprovider
npm test
npm run typecheck
npm run build
```

- `pytest backend/tests`: 106 passed, 1 skipped, 1 warning (Starlette `BlockingPortal` deprecation). The skipped test is the optional real-Olist integration test; it looks in `OLIST_REAL_DATA_DIR` or `backend/data/real` and skips when absent. Legacy Gemini helper tests are included in the suite; Groq tests cover centralized completion-token config, verified model limits, usage metadata/missing metadata, remaining budget, truncation with partial output, length-limit finish reasons, sanitized errors, no silent fallback and aggregate-only privacy.
- `npm test`: 0 failed; 4 `with-app-env` wrapper tests plus 103 Node tests across API helpers, analyst usage/estimate/truncation helpers, Markdown parsing, Dashboard slice ordering and existing platform helper tests = 107 tests.
- `npm run typecheck` and `npm run build` verified passing on this source; the build emits `.vercel/output/` and does not bundle the Python API.
- Browser QA verified on dev and built output at desktop, tablet and mobile sizes with mocked Groq responses (actual usage, missing metadata, truncated partial report, error); live Groq API success was not part of those UI checks.

## Interview prompts

**Why not join payments to items?** One order can have several payment rows. Joining them repeats every item and inflates GMV. Instead, store payments separately and sum values for the orders included in the comparison as a reconciliation figure. Quality's `payment_gap` is separate and unfiltered.

**How do you stop a partial month from looking like a crash?** Check the dataset's global first and last purchase dates against the whole calendar month. The partial month stays in trends labelled `Incomplete`, growth is suppressed, and explicit selection is rejected rather than replaced. Auto-selection uses only complete months; filters re-trigger auto-selection while months are unpinned.

**How does the UI avoid inventing numbers?** The Python engine computes every metric and ships JSON. Recharts plots those values; the Dashboard helper only selects and orders rows. The Markdown renderer turns analyst text into safe React elements without raw HTML.

**How does the model stay honest?** It gets only aggregate facts and the typed question, is not called without a comparison or key, and the prompt asks for a six-section report using only supplied numbers and hypotheses rather than proven causes. There is no post-generation validator: answers are returned unchanged and clearly labelled AI-GENERATED, so they must be checked against calculated data. The rule-based analyst is a separate no-model path.

**Where is the key?** On the backend only (`GROQ_API_KEY` in the environment or project-root/backend `.env`, depending on launch). The browser never receives it. A live call happens only after clicking the Groq button; failures are explicit and never fall back silently. `GROQ_MODEL` is loaded at config import for calls (restart to change); status reads the current environment model.

**What happens on an oversized upload?** The raw request body is bounded by middleware before multipart parsing; declared oversized `Content-Length` is rejected immediately and chunked body bytes are counted too, returning HTTP 413 without buffering. If the raw request passes but a stored stream crosses the per-file/batch limit, storage aborts during the 1 MiB-chunk copy and returns HTTP 400; the new upload folder is removed and the previous active import stays intact.

**What would you test first?** A synthetic month with hand-computed GMV, a duplicate order id, a zero price, two payment rows, and a short final month. `backend/tests/test_analytics.py` and `backend/tests/test_hardening.py` cover those, plus streaming limits, path traversal, binary/empty payloads, Latin-1 decoding, schema/classification errors, export statuses and Groq privacy/error behavior.

## Windows-specific lessons

- `npm` on Windows is `npm.cmd`; spawning it without a shell can fail with `ENOENT` or `EINVAL`. `scripts/with-app-env.mjs` wraps commands through `cmd.exe /d /s /c`, and `run.py` uses `shell=True` plus a new process group for the web child.
- `taskkill /F /T /PID` is needed to stop Vite's whole process tree on Windows; plain `terminate()` can leave the port bound.
- The platform's generated `.grok/app-env.json` may be absent locally; the project uses explicit local tests in `package.json`.
- The `scripts/preview.mjs` helper is Linux `/proc`-based; on Windows run the Vite preview/build tooling directly. `run.py` remains the one-command local launcher for API plus dev web server.
- `run.py` computes `BACKEND_PORT`/`WEB_PORT` at import before loading the project-root `.env`; export non-default ports in the shell before launching, otherwise a child process may use the `.env` port while `run.py` waits on the default port.
- PowerShell does not need venv activation if you call `.\.venv\Scripts\python.exe` directly.
