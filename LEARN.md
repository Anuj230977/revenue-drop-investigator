# Learning this project

## What happens on a request

The React page calls `POST /api/analyze`. FastAPI asks DuckDB for one row per item in the selected months and statuses. Python turns those SQL totals into the volume and ticket effects. The page renders the JSON. Nothing in the chart code adds prices itself.

## Modules

| Module | Role |
| --- | --- |
| `backend/app/uploads.py` | Streams uploads to disk with size/count limits and safe names |
| `backend/app/importer.py` | Detects Olist files, rejects bad rows, deduplicates, checks relationships, writes DuckDB |
| `backend/app/analytics.py` | GMV, AOV, symmetric split, category and state contributions, strict month handling |
| `backend/app/explain.py` | Rule-based sentences plus validators for model output |
| `backend/app/gemini_client.py` | Optional Gemini call (aggregates only), skipped without a comparison |
| `backend/app/main.py` | HTTP routes, CORS, exports, safe error handling |
| `src/routes/index.tsx` | Filters, charts, upload, Ask button, request sequencing |
| `src/lib/revenue/api.ts` | The only frontend calls to the API, robust error parsing |

## Python ideas worth being able to say

- A virtual environment isolates packages. `requirements.txt` pins them. `run.py` re-executes itself inside the project `.venv` so `start.bat` always uses the right interpreter.
- Pandas is available for tabular work. This loader stages CSV files in DuckDB first (`read_csv(..., all_varchar=true)`) and then bulk-inserts cleaned pandas frames, so messy types and Latin-1 bytes do not break import and the full file is not loaded as Python strings.
- DuckDB is an analytical database in one file: `backend/data/analytics.duckdb`. Connections are per-thread; a process-wide lock serializes writes and multi-step reads.
- A left join keeps items when the product or customer is missing. An inner join would have dropped them and the slices would no longer add up.
- `import_id` is how a second upload avoids stacking on top of the first. All import steps run in one transaction; a failure removes the partial upload directory.
- Pydantic models (`AnalyzeRequest`) validate JSON before it reaches SQL.
- FastAPI runs the endpoint functions. `TestClient` calls them without opening a port.
- A FastAPI `UploadFile` is a spooled stream: reading it in 1 MB chunks while enforcing limits is what keeps memory bounded, instead of `await file.read()` followed by a size check.

## The identity

If revenue is orders times average order value, the change splits exactly into:

- how many orders changed, priced at the average of the two average-order-value figures
- how the average order value changed, applied to the average of the two order counts

Equal contribution is not a cause. It only says where the arithmetic moved.

## Month rules worth remembering

- A month is complete when the **whole dataset** covers the full calendar month: the earliest purchase day is on or before the 1st and the latest purchase day reaches the last day. Looking only at filtered rows would let a filter turn a partial month into a fake "complete" month, and checking only the end date would mark a dataset's partial first month (for example Olist starting 2016-09-04) complete and invent huge growth from it.
- Growth compares consecutive complete months only.
- A missing payments file means reconciliation is unavailable (`payments_available: false`, `payment_gap: null`), not a `$0` total or a gap of minus GMV.
- Category labels that are null/NaN/blank must be checked with `pd.isna`, not `str(value)`, or pandas turns them into the literal category `nan`.
- If the user explicitly picks an invalid month (incomplete, unknown, empty after filters, or identical to the other month), the API returns no comparison and a clear error. Silently substituting a different month would show a number the user did not ask for.

## Duplicate rules worth remembering

- Validate before deduplicating items. If an invalid duplicate is removed after dedupe, it can hide a valid row.
- Make every duplicate rule deterministic: earliest valid purchase timestamp (file order breaks ties) for orders, and a stable key for items, payments, customers, products and translations.
- Deduplication warnings are not failures; they are reported in the quality report with counts.

## Interview prompts

**Why not join payments to items?** One order can have several payment rows. Joining them repeats every item and inflates GMV. Sum payments by `order_id` first, and keep that total as a reconciliation figure.

**How do you stop a partial month from looking like a crash?** Completeness checks the dataset's global first and last purchase dates against the whole calendar month. The partial month stays in the trend table labelled `Incomplete`, growth is suppressed, and explicit selection of it is rejected rather than replaced. Changing a filter while months are on auto asks the backend to auto-select again, so stale months never produce a confusing error.

**How does the model stay honest?** The prompt only contains aggregates, the model is not called without a valid comparison, and its reply is parsed for amounts, percentages, state codes and direction words. Anything that does not match the fact table is rejected and the rule-based answer is shown.

**Where is the key?** In the environment, read on the server. The browser bundle does not contain it. Tests leave the key empty and clear `GEMINI_ALLOW_LIVE`, so they cannot spend quota; live calls also require explicit `GEMINI_ALLOW_LIVE=1`.

**What would you test first?** A synthetic month with a hand-computed GMV, a duplicate order id, a zero price, two payment rows, and a short final month. `backend/tests/test_analytics.py` and `backend/tests/test_hardening.py` do that.

## Windows-specific lessons

- `npm` on Windows is `npm.cmd`; spawning it without a shell can fail with `ENOENT` or `EINVAL`. `scripts/with-app-env.mjs` wraps commands through `cmd.exe /d /s /c`, and `run.py` uses `shell=True` plus a new process group.
- `taskkill /F /T /PID` is needed to stop Vite's whole process tree on Windows; plain `terminate()` can leave the port bound.
- `scripts/with-app-env.test.mjs` expects the sandbox's generated `.grok/app-env.json` (absent here), so the project uses explicit local tests instead.
- The `scripts/preview.mjs` helper reads Linux `/proc`; on Windows run `vite preview` directly.
