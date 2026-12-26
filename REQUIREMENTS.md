# Requirements

## Runtime

- Python 3.10+ (3.12 recommended on Windows), installed in the project-local
  `.venv` (Python 3.12.4 verified)
- Node.js 18+ (Node 24 verified) for the React app
- Python packages in `requirements.txt`, JavaScript packages in `package.json`
- Windows 11: `.\.venv\Scripts\python.exe run.py` or `start.bat` starts both
  servers; no Docker or WSL required

## Data

Olist files are recognised by their column names, not by file name:

| Kind | Required columns | Required? |
| --- | --- | --- |
| orders | `order_id`, `customer_id`, `order_status`, `order_purchase_timestamp` | yes |
| items | `order_id`, `order_item_id`, `product_id`, `price`, `freight_value` | yes |
| payments | `order_id`, `payment_sequential`, `payment_type`, `payment_value` | no |
| customers | `customer_id`, `customer_state` | no |
| products | `product_id`, `product_category_name` | no |
| translation | `product_category_name`, `product_category_name_english` | no |

Known supplementary Olist files that are not used for GMV — order reviews,
sellers, geolocation, closed deals, marketing qualified leads — are accepted,
preserved and ignored with an `unsupported_file` warning. Any other CSV is
rejected with a clear error naming the file. A second file of the same kind is
ignored with a `duplicate_file` warning.

Upload rules:

- `.csv` extension only; files matched by header columns.
- Per-file limit `MAX_UPLOAD_MB` (default 50 MB), batch total
  `MAX_UPLOAD_TOTAL_MB` (default 6 × per-file = 300 MB), at most
  `MAX_UPLOAD_FILES` files (default 20).
- After the multipart request is received, files are copied to disk in 1 MB
  chunks and the per-file and batch limits are checked during that copy, not
  while the HTTP request body is still being read. An oversized request can
  finish uploading before rejection; the copy aborts when a limit is crossed
  and the partial upload folder is removed.
- Stored names are reduced to a safe base name inside
  `backend/data/uploads/<import_id>/`; the exact uploaded bytes are preserved.
- NUL/binary payloads and empty files are rejected; a rejected import removes
  its upload folder.

## Metrics

| Metric | Definition |
| --- | --- |
| GMV | Sum of item `price` over valid items of orders with the selected status |
| Shipping | Sum of `freight_value` over the same items, reported separately |
| Orders (N) | Distinct `order_id` with at least one valid item |
| AOV (A) | GMV / orders |
| Growth | GMV month over month minus 1; only for consecutive complete months |
| Decomposition | `dR = (N1-N0)(A0+A1)/2 + (A1-A0)(N0+N1)/2`, must reconcile |
| Category / region contribution | Change in slice GMV; deltas add up to `dGMV` |
| Complete month | Dataset's global earliest purchase day is on or before the month's first day and its global latest purchase day reaches the month's last calendar day |
| Payment reconciliation | Sum of `payment_value` per order, never joined into GMV; reported as unavailable when no payments file was imported |

Default status: `delivered`. Cancelled and other statuses are excluded unless
selected.

Duplicate and quality rules:

- Orders: duplicates keep the earliest valid purchase timestamp (file order
  breaks ties); disagreements are counted as `conflicting_order`.
- Items: invalid rows (missing order id, non-positive/non-numeric price,
  negative/non-numeric freight) are excluded and counted; remaining duplicate
  rows are removed by `(order_id, order_item_id)` or full-row key when the item
  id is blank.
- Payments, customers, products and translations are deduplicated with
  conflict warnings; orphan payments/items are excluded and counted.
- Missing customer/state/product/category roll up as `UNASSIGNED` /
  `unassigned` (never `nan`) so totals still reconcile.
- Without a payments file the quality summary has `payment_gap: null` and
  `payments_available: false`; the UI shows `n/a` instead of a bogus gap.
- The Markdown report records the active status, category and state filters.

Month handling:

- Completeness is global, independent of filters, and requires the dataset to
  cover both the first and last day of the calendar month (a dataset starting
  mid-month never marks that first month complete).
- Changing a filter while months are on auto re-runs auto-selection for the new
  filter instead of sending stale months explicitly.
- With no month selection, the last two complete months are compared.
- An explicitly selected incomplete, unknown, empty-under-filters or identical
  month is rejected with `comparison: null` and a clear `error`; there is no
  silent fallback.
- Incomplete months stay visible in the trend and are labelled `Incomplete`.

## Security

- Both services bind to loopback (`127.0.0.1`) by default.
- CSV extension, size/count caps checked during the bounded-chunk copy, and
  base-name-only storage.
- Uploaded files are parsed, never executed.
- Secrets only in `.env` files, which are gitignored; the Groq key is read on
  the server and never reaches the browser.
- CORS is restricted to local origins by default (`CORS_ORIGINS`).
- Unexpected errors are logged server-side; clients receive a safe message.
- The AI Analyst uses Groq only when `GROQ_API_KEY` is set in the backend
  environment; `GROQ_MODEL` overrides the model and defaults to
  `llama-3.1-8b-instant` when unset or empty. There is no separate live-call
  opt-in flag. `GET /api/groq/status` reports only whether a key is configured
  and the raw model override, never the key. The UI sends an AI request only
  when the user clicks **Ask AI Analyst (Groq)**; **Generate Rule-Based
  Analysis** is an explicit no-model path and remains available without a key.
- AI requests contain aggregate statistics and the typed question only: month
  totals, order counts, AOV, shipping totals, decomposition effects, payment
  reconciliation aggregates, per-category and per-state contribution rows,
  complete-month trends and active filters. No customer ids, order ids or raw
  dataset rows are sent. If there is no valid comparison, the model is not
  called at all.
- Groq responses are returned as generated with system-prompt instructions not
  to invent figures or claim causes; there is no post-generation numeric,
  percentage, state-code or direction validator and unsupported claims are not
  rejected or replaced. Missing-key, missing-SDK, network/auth/rate-limit,
  empty and truncated responses return an explicit error and never silently
  fall back to the rule-based answer.
- `gemini_client.py`, its config constants and its tests remain in the tree as
  unused legacy/test-only code; they are not wired into the API.

## Verification (executed in this environment)

- `pytest backend/tests -q` — 57 passed, 1 skipped (real Olist CSVs absent),
  1 deprecation warning
- `npm test` — 74 passed, 0 failed
- `npm run typecheck` — exit 0
- `npm run build` — exit 0 (Vercel/Nitro output)
- `npm audit` — 0 vulnerabilities
- Local HTTP/API QA (`screenshots/qa-api.py`) and browser QA
  (`screenshots/qa-ui.mjs`) against the running dev stack — all checks passed
  after the final fixes (see final report)
