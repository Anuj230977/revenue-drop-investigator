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
| Import | Recognises the six Olist CSVs by their columns, validates schemas, streams uploads to disk in bounded chunks, removes duplicate rows, validates relationships, records checksums and preserves the original bytes. |
| Storage | DuckDB file at `backend/data/analytics.duckdb`, tagged per import so a re-upload never double counts. |
| Revenue | Merchandise GMV = sum of item `price` for valid items. Shipping = sum of `freight_value`, reported separately. |
| Orders / AOV | Orders = distinct `order_id` with at least one valid item. AOV = GMV / orders. |
| Decomposition | `ΔR = (N1−N0)(A0+A1)/2 + (A1−A0)(N0+N1)/2`, verified to reconcile. |
| Categories / regions | Contribution deltas that add up to the total GMV change; missing values roll up as `unassigned` / `UNASSIGNED`. |
| Payments | Summed per order from the payments file for reconciliation only; never joined into item revenue. When no payments file was imported, reconciliation is shown as unavailable (`n/a`) instead of a fake zero or a huge negative gap. |
| Months | Complete-month detection uses the dataset's global first and last purchase dates, not the filtered rows: the dataset must cover the whole calendar month. Auto-selection picks the last two complete months; growth is shown only for consecutive complete months. |
| AI analyst | Optional Gemini (`google-genai`) on aggregates only, with fact validation. Without a key (or without `GEMINI_ALLOW_LIVE=1`) it is a labelled RULE-BASED analyst that lists the top category and state movers in either direction. |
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

# Optional: copy the template if you want to change limits or enable Gemini.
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
- Uploads are read in 1 MB chunks and abort as soon as a limit is crossed, so a
  large file is never read completely into memory before its size is checked.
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

## Optional Gemini access

1. Copy `.env.example` to `.env`.
2. Put your key in `GEMINI_API_KEY` (never in frontend code).
3. Set `GEMINI_ALLOW_LIVE=1` to permit live calls.
4. Restart with `.\start.bat`.

Rules enforced in `backend/app/gemini_client.py` and `backend/app/explain.py`:

- Only aggregate statistics are sent (month totals, order counts, AOV,
  decomposition effects, per-slice GMV). No customer ids, order ids or raw rows.
- If there is no valid comparison, the model is not called at all.
- The model answer is checked against the calculated facts: invented amounts,
  wrong percentages (including `14.2 percent`), unknown state codes, or a
  direction that contradicts the numbers cause rejection, and the rule-based
  answer is shown instead.
- Without a key, or with `GEMINI_ALLOW_LIVE` unset, no network call is made.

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
  unknown files; original-byte preservation; CORS; export gating; Gemini payload
  privacy and numeric/percentage/label/direction validators; rule-based analyst
  mover reporting. A real-Olist integration test is included and **skips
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
| `npm run dev` says port 8080 is in use | Stop the other process, or set `WEB_PORT` in `.env` (both the dev server and `run.py` read it). |
| API port 8000 in use | Set `BACKEND_PORT` in `.env`; the Vite proxy and `run.py` read the same value. |
| API shows `dataset_loaded: false` | Click **Restore demo data** or upload CSVs. |
| Upload returns "not a recognised Olist file" | Check the header row; files are matched by column names such as `order_id`, `price`, `payment_value`. Reviews/sellers/geolocation are ignored; other unknown CSVs are rejected. |
| Upload says the file exceeds the limit | Raise `MAX_UPLOAD_MB` / `MAX_UPLOAD_TOTAL_MB` in `.env` within your own risk tolerance. |
| `database is locked` | Another process is using `backend/data/analytics.duckdb`; close it. DuckDB allows one writer at a time. |
| Gemini answers are rejected | The model added numbers or states that are not in the data. The rule-based answer is always available. |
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
  explain.py       rule-based analyst + fact validators
  gemini_client.py optional Gemini integration (aggregates only)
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
- Secrets live in `.env`, which is gitignored; no key is exposed to the browser
  and the Gemini key is read only on the server.
- Uploaded files are never executed, are limited by extension/count/size, and
  cannot escape `backend/data/uploads/`.
- CORS is limited to local origins by default (`CORS_ORIGINS` overrides it).
- Unexpected server errors are logged server-side and returned to the browser
  as a generic safe message, not a stack trace.
- No deployment, Docker or WSL is required for local use. The production build
  is a Vercel/Nitro frontend artifact; local one-command startup runs the Vite
  dev server, so the Python API must be hosted separately if the frontend is
  deployed.
