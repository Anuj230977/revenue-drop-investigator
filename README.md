# Revenue Drop Investigator

A locally runnable revenue-analytics application for Olist-style order data.
A Python API (FastAPI + DuckDB + Pandas/NumPy) computes every metric; the React
19 + Recharts frontend only displays the results.

The question it answers: merchandise GMV moved between two complete months —
how much of the change came from order volume, how much from average order
value, and which categories and states carry the change?

## What it does

| Area | Behaviour |
| --- | --- |
| Import | Recognises the six Olist CSVs by their columns, validates schemas, copies uploads to disk in bounded chunks, removes duplicate rows, validates relationships, records checksums and preserves the original bytes. |
| Storage | DuckDB file at `backend/data/analytics.duckdb`, tagged per import so a re-upload never double counts. |
| Revenue | Merchandise GMV = sum of item `price` for valid items. Shipping = sum of `freight_value`, reported separately. |
| Orders / AOV | Orders = distinct `order_id` with at least one valid item. AOV = GMV / orders. |
| Decomposition | `ΔR = (N1−N0)(A0+A1)/2 + (A1−A0)(N0+N1)/2`, verified to reconcile. |
| Categories / regions | Contribution deltas that add up to the total GMV change; missing values roll up as `unassigned` / `UNASSIGNED`. |
| Payments | Summed per order from the payments file for reconciliation only; never joined into item revenue. When no payments file was imported, reconciliation is shown as unavailable (`n/a`) instead of a fake zero or a huge negative gap. |
| Months | Complete-month detection uses the dataset's global first and last purchase dates, not the filtered rows: the dataset must cover the whole calendar month. Auto-selection picks the last two complete months; growth is shown only for consecutive complete months. |
| AI analyst | Optional Groq (`groq` SDK) on aggregate statistics only. With `GROQ_API_KEY` set, **Ask AI Analyst (Groq)** sends an aggregate-only request (including your question) and labels the answer AI-GENERATED; answers are returned as generated without a post-generation fact validator and failures never silently fall back. **Generate Rule-Based Analysis** always works without a key and is a deterministic RULE-BASED analyst that lists the top category and state movers in either direction. |
| Exports | Markdown report (with the active filters), JSON bundle, contributions CSV, quality CSV. Comparison exports are disabled when no valid comparison exists. |

Metric definitions are returned by the API (`definitions` in every analysis
payload) and printed in every export.

## Quick start on Windows 11 (Python 3.12 + Node.js)

Prerequisites: Python 3.12 (3.10+ supported by the code) and Node.js 18+
(tested with Node 24). All Python packages go into the project-local `.venv`.

```powershell
cd "D:\Opencode\ai project\ai powered revenue invest\revenue-drop-investigator\work"

py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm install

# Optional: copy the template to project-root .env to change limits or configure Groq.
Copy-Item .env.example .env

.\start.bat
# or: .\.venv\Scripts\python.exe run.py
```

`start.bat` (and `run.py`) always uses `.venv\Scripts\python.exe` when the
project-local virtual environment exists. It starts:

- API: `http://127.0.0.1:8000` (Swagger docs at `http://127.0.0.1:8000/docs`)
- Web app: `http://127.0.0.1:8080`

Both bind to loopback (`127.0.0.1`) only. The browser opens automatically;
stop both processes with `Ctrl+C` in the terminal. `.env` is optional — all
settings have safe local defaults.

`.env` loading: `run.py` (used by `start.bat` and `startup.sh`) loads the
project-root `.env` and passes those values to both child processes; real
environment variables always win, and changes require a restart. When the API
is started directly with `uvicorn`, `backend/app/config.py` loads `backend/.env`
at import instead of the project-root `.env`, so put backend settings in
`backend/.env` or export them in the shell for that path. A standalone
`npm run dev` also does not load `.env`; export `WEB_PORT` and `BACKEND_PORT` in
the shell if you run it that way.

Alternatives:

- `.\start.bat --api-only` — API only.
- `.\start.bat --no-browser` — start both without opening a browser.
- Two terminals: `.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000`
  and `npm run dev`.

The page loads a clearly labelled **synthetic demo dataset** on first run. It is
not real customer data.

### macOS / Linux

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
npm install
./startup.sh          # or: python3 run.py
```

`startup.sh` uses `.venv/bin/python` when present. Both servers bind to
`127.0.0.1`.

## Using your own data

Open **Data quality → Upload CSVs** and select the files together:

| File | Required | Role |
| --- | --- | --- |
| `olist_orders_dataset.csv` | Yes | Order id, customer id, status, purchase timestamp |
| `olist_order_items_dataset.csv` | Yes | Item price, freight, product id |
| `olist_order_payments_dataset.csv` | No | Payment reconciliation only |
| `olist_customers_dataset.csv` | No | Customer state |
| `olist_products_dataset.csv` | No | Product category |
| `product_category_name_translation.csv` | No | English category names |

Canonical Olist files that are not used for revenue metrics — reviews, sellers,
geolocation, closed deals, marketing qualified leads — are accepted, ignored
with an `unsupported_file` warning, and preserved in the upload folder. Any
other `.csv` that is not one of the six revenue files (or a known Olist
supplementary file) is rejected with a clear error naming the file. A second
file for the same kind is ignored with a `duplicate_file` warning.

Upload rules:

- `.csv` extension only; files are matched by header columns, not file name.
- Per-file limit `MAX_UPLOAD_MB` (default 50 MB), batch total limit
  `MAX_UPLOAD_TOTAL_MB` (default 300 MB = 50 MB × 6), and at most
  `MAX_UPLOAD_FILES` files (default 20).
- Size limits are checked while the received files are copied to disk in 1 MB
  chunks, not while the HTTP multipart request body is still being read. An
  oversized request can therefore finish uploading before it is rejected; once
  a per-file or batch limit is crossed, the copy aborts and the partial upload
  folder is removed.
- Stored names are reduced to a safe base name, so a name such as
  `..\..\x.csv` cannot escape `backend/data/uploads/<import_id>/`.
- The exact uploaded bytes are kept for audit; NUL bytes and empty files are
  rejected.
- A rejected import removes its partial upload folder.

Every exclusion is counted in the quality report. Duplicate handling is
deterministic:

- Orders: duplicate `order_id` rows keep the row with the earliest valid
  purchase timestamp (then file order), including its own customer and status.
  Counted as `duplicate_order` and `conflicting_order` when duplicates disagree.
- Items: invalid rows (missing order id, non-positive/non-numeric price,
  negative/non-numeric freight) are excluded first. Remaining duplicates are
  removed by `(order_id, order_item_id)` — or by order/product/price/freight when
  item id is blank — so an invalid duplicate can never hide a valid row.
- Payments, customers, products and the category translation are deduplicated
  with conflict warnings. Rejected payment/customer/product rows never create
  extra revenue or duplicate joins.
- Items whose order is missing are excluded from revenue; payments whose order
  is missing are excluded from reconciliation; orders with no matching customer
  or state roll up as `UNASSIGNED`; items with no matching product/category roll
  up as `unassigned`. Totals still reconcile.

## Months and comparisons

- A month is complete when the dataset covers the whole calendar month: the
  earliest purchase date is on or before the first day and the latest purchase
  date reaches the last calendar day. A dataset that starts mid-month therefore
  never marks its first month complete, which prevents misleading partial-month
  growth. Completeness is global: filtering to one state or status cannot make a
  partial month look complete.
- With no month selection, the last two complete months are compared. When a
  filter changes while months are on auto, the app asks the backend to
  auto-select again instead of reusing months from the previous filter.
- The Markdown report states the active status, category and state filters, and
  says explicitly when payment reconciliation is unavailable because no payments
  file was imported.
- An explicitly requested month that is incomplete, unknown, empty under the
  current filters, or equal to the other month is **rejected** with
  `comparison: null` and a clear `error`. The app never silently substitutes a
  different month in that case.
- Month-over-month growth is shown only for consecutive complete months with
  data; incomplete months remain visible in the trend table/chart as
  `Incomplete`.

## Optional Groq AI Analyst

1. Copy `.env.example` to project-root `.env` (or use `backend/.env` / exported
   env vars if you start `uvicorn` directly; see the `.env` loading note above).
2. Put your own key in `GROQ_API_KEY`. Keep it on the backend: never put it in
   frontend code, commit it, or expose it to the browser. `.env.example` leaves
   the key empty and shows only a fake placeholder in a comment.
3. Optionally set `GROQ_MODEL`; when unset or empty the backend requests
   `llama-3.1-8b-instant`.
4. Restart with `.\start.bat` (or `run.py`).

`GET /api/groq/status` reports only whether a key is configured and the raw
`GROQ_MODEL` override (`null` when unset), never the key. The analyst panel has
two separate actions:

- **Ask AI Analyst (Groq)** — enabled only when the backend reports a key;
  sends the aggregate-only payload and your typed question to Groq. The answer
  is labelled `AI-GENERATED (Groq · <model>)`. If the key is missing or the
  request fails (network, auth, rate limit, empty or truncated answer, missing
  SDK, or no valid comparison), the API returns an explicit error response and
  does not substitute a rule-based answer.
- **Generate Rule-Based Analysis** — always available without a key; it runs
  the deterministic analyst in `backend/app/explain.py`, makes no model or
  network call, and is labelled `RULE-BASED (no model called)`.

Rules implemented in `backend/app/groq_client.py`, `backend/app/explain.py` and
`backend/app/main.py`:

- Only aggregate statistics are sent: month totals, order counts, AOV,
  shipping totals, decomposition effects, payment reconciliation aggregates,
  per-category and per-state baseline/current/delta GMV and shares, complete
  month trends, active filters, and the question text you enter. No customer
  ids, order ids or raw dataset rows are included.
- If there is no valid comparison, the model is not called at all.
- Calls are user-initiated only: the UI sends a request only when you click a
  button, and the API calls Groq only for `/api/explain` requests without a
  `rule:` prefix.
- The system prompt instructs the model to use only the supplied aggregates,
  not invent figures, and separate observed patterns from possible
  explanations. Answers are returned as generated: there is **no
  post-generation numeric, percentage, state-code or direction validator** and
  unsupported statements are not rejected or replaced. Treat AI-generated text
  as a labelled draft and check figures against the computed tables and charts.
- Requests cap completion length at 1536 tokens; a response stopped by that cap
  is returned as an error rather than partially accepted. Provider errors are
  sanitized and never include raw provider error bodies or credentials.

## Tests

```powershell
$env:PYTHONPATH = (Get-Location).Path
.\.venv\Scripts\python.exe -m pytest backend/tests -q
npm test
npm run typecheck
npm run build
npm audit
```

What the suites cover:

- **pytest**: synthetic + hand-built datasets; independent pandas recomputation
  of GMV/orders/shipping; the hand-computed decomposition; category and region
  reconciliation; global completeness (including the partial first month) and
  strict explicit-month errors; consecutive growth; duplicate/conflicting
  orders, items, payments, customers, products and translations; relationship
  and NULL handling; two-file imports rolling categories to `unassigned`;
  missing-payments reporting and report filter context; streaming upload
  limits, path traversal, empty/binary payloads and cleanup; supplementary vs
  unknown files; original-byte preservation; CORS; export gating; aggregate-only
  Groq payload privacy, completion cap, sanitized errors, no silent fallback and
  rule-based analyst mover reporting. The legacy, unused `gemini_client.py`
  helper still has its own unit tests; it is not wired into the API. A real-Olist
  integration test is included and **skips
  automatically** when the Kaggle CSVs are not present locally (set
  `OLIST_REAL_DATA_DIR` to a folder containing them to enable it); it computes
  expected counts, totals, contributions, payment reconciliation and
  completeness independently from the raw CSVs with pandas.
- **npm test**: frontend API helper tests (FastAPI error parsing, friendly
  network errors, demo-load dedupe, encoded import ids, formatting, signed
  top-mover selection), the `with-app-env` Windows wrapper, and the app's
  existing gate/identity/path tests.
- **npm run build**: production Vite/Nitro build emits the Vercel artifact under
  `.vercel/output/`; local one-command startup uses the Vite dev server, which
  proxies `/api` to the API.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `ModuleNotFoundError: duckdb` | Install into the project venv: `.\.venv\Scripts\python.exe -m pip install -r requirements.txt`. `start.bat` uses `.venv` automatically when it exists. |
| `npm run dev` says port 8080 is in use | Stop the other process, or export `WEB_PORT` in the shell before launching (for example `$env:WEB_PORT=8090` in PowerShell). |
| API port 8000 in use | Export `BACKEND_PORT` before launching; `run.py` and the Vite proxy read the same environment variable. |
| API shows `dataset_loaded: false` | Click **Restore demo data** or upload CSVs. |
| Upload returns "not a recognised Olist file" | Check the header row; files are matched by column names such as `order_id`, `price`, `payment_value`. Reviews/sellers/geolocation are ignored; other unknown CSVs are rejected. |
| Upload says the file exceeds the limit | Raise `MAX_UPLOAD_MB` / `MAX_UPLOAD_TOTAL_MB` in `.env` within your own risk tolerance. |
| `database is locked` | Another process is using `backend/data/analytics.duckdb`; close it. DuckDB allows one writer at a time. |
| **Ask AI Analyst (Groq)** is disabled or says Groq is not configured | Set `GROQ_API_KEY` in the backend environment (project-root `.env` with `run.py`/`start.bat`, or `backend/.env`/exported env for direct `uvicorn`) and restart. **Generate Rule-Based Analysis** still works without a key. |
| Groq request fails (auth, rate limit, timeout, empty/truncated answer) | Read the explicit error shown under the answer; check the key/model or wait and retry after a rate limit. Failures never fall back silently; click **Generate Rule-Based Analysis** if you want the deterministic answer. |
| PowerShell blocks the venv activation script | You do not need activation if you call `.\.venv\Scripts\python.exe` directly. |
| Charts are empty after upload | The dataset needs at least two complete calendar months for a comparison. Read the message shown above the tabs. |

## Project layout

```
backend/app/
  analytics.py     metric engine (Pandas/NumPy) and decomposition
  uploads.py       streaming upload storage, limits and safe file names
  importer.py      CSV validation, dedupe, relationships, history
  db.py            DuckDB connection handling (one connection per thread)
  main.py          FastAPI endpoints and exports
  explain.py       deterministic rule-based analyst (no model call)
  groq_client.py   Groq AI Analyst integration (aggregates only)
  gemini_client.py legacy unused Gemini helper (not wired into the API)
  synthetic.py     deterministic synthetic demo dataset
  config.py        env-driven settings and limits
backend/tests/     pytest suite
src/routes/        React application (TanStack Router + Recharts)
src/lib/revenue/   API client, types, formatting
run.py             one-command startup
start.bat          Windows launcher (uses .venv when present)
startup.sh         macOS/Linux/Git Bash launcher
```

## Security notes

- Both local services bind to `127.0.0.1` by default; `WEB_HOST` can override
  the web host but the safe default is loopback.
- Secrets live in `.env` files, which are gitignored; no key is exposed to the
  browser and the Groq key is read only on the server. `.env.example` leaves
  `GROQ_API_KEY` empty and includes only a fake placeholder in a comment.
- Uploaded files are never executed, are limited by extension/count/size, and
  cannot escape `backend/data/uploads/`.
- CORS is limited to local origins by default (`CORS_ORIGINS` overrides it).
- Unexpected server errors are logged server-side and returned to the browser
  as a generic safe message, not a stack trace.
- No deployment, Docker or WSL is required for local use. The production build
  is a Vercel/Nitro frontend artifact; local one-command startup runs the Vite
  dev server, so the Python API must be hosted separately if the frontend is
  deployed.
