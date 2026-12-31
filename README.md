# Revenue Drop Investigator

![Revenue Drop Investigator Overview](presentation-assets/screenshots/01-overview-desktop.png)

**AI-powered e-commerce revenue analytics and revenue-drop investigation platform** built with Python, FastAPI, React, and DuckDB.

[![Python](https://img.shields.io/badge/Python-3.10%2B-blue?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![DuckDB](https://img.shields.io/badge/DuckDB-1.1%2B-FF6E1E?logo=duckdb&logoColor=white)](https://duckdb.org/)
[![Groq](https://img.shields.io/badge/Groq-llama--3.1--8b--instant%20%2F%20gpt--oss--120b-FF6B35?logo=groq&logoColor=white)](https://groq.com/)
[![Backend Tests](https://img.shields.io/badge/Backend%20Tests-106%20passed-brightgreen)](backend/tests/)
[![Frontend Tests](https://img.shields.io/badge/Frontend%20Tests-103%20passed-brightgreen)](src/lib/revenue/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue)](tsconfig.json)

---

## Overview

When e-commerce revenue drops, you need to know **why** — fast. Is it fewer orders? Lower average order values? Specific product categories? Geographic regions? A data quality issue?

**Revenue Drop Investigator** answers this by turning raw order data into auditable revenue intelligence:

- **Upload Olist-compatible CSVs** (orders, items, payments, customers, products, category translations) and get instant, reproducible analysis
- **Compare any two complete months** with automatic month selection or explicit pinning
- **Decompose revenue changes** into volume effect (order count) and ticket effect (average order value) — an exact accounting identity, not an approximation
- **Trace contributions** by product category and customer state with share-of-delta calculations
- **Ask an AI Analyst** (Groq) for a structured narrative explanation using only validated aggregate facts — no raw customer data leaves your machine
- **Export everything**: Markdown reports, JSON bundles, contribution CSVs, quality CSVs

All computation runs locally (FastAPI + DuckDB + Pandas/NumPy). The React frontend only renders API results. Optional AI calls happen only when you explicitly click a button.

---

## Screenshots

### Overview — KPIs, trends, and month comparison

![Overview](presentation-assets/screenshots/01-overview-desktop.png)

Four KPIs (Merchandise GMV, GMV change, Orders, AOV), a monthly GMV/shipping line chart, and a comparison table with complete/incomplete coverage flags.

### Revenue Analysis — Volume/Ticket decomposition

![Revenue Trends](presentation-assets/screenshots/02-revenue-trends-desktop.png)

Volume effect (order count) and ticket effect (AOV) KPIs with a symmetric decomposition bar chart, reconciliation check, and monthly GMV trend marking incomplete months.

### Dashboard — Consolidated view with Accounting Bridge

![Dashboard](presentation-assets/screenshots/03-supporting-trends-desktop.png)

Five KPIs, four monthly trend charts (GMV, Orders, AOV, Shipping), and top-10 contribution bars for categories and states.

### Category Contribution Analysis

![Categories](presentation-assets/screenshots/04-contribution-analysis-desktop.png)

Category count, largest negative/positive contributions, horizontal bar chart, and baseline/current/delta/share table.

### Accounting Bridge — Step-by-step decomposition animation

![Accounting Bridge](presentation-assets/screenshots/05-accounting-bridge-desktop.png)

Scroll-triggered animation revealing volume effect → ticket effect → reconciliation check. Financial-grade accountability: the two effects sum to total GMV change within a 2-cent tolerance.

### AI Analyst — Structured narrative with token usage transparency

![AI Analyst](presentation-assets/screenshots/06-ai-analyst-desktop.png)

Six-section Markdown report (Executive Summary, Observed Data, Main Contributors, Possible Explanations, Recommended Investigation, Data Limitations) with actual Groq token usage panel showing prompt/completion/total tokens, configured cap, and remaining completion budget.

---

## Key Capabilities

| Area | What it does |
|------|--------------|
| **Import & Validation** | Recognizes Olist-compatible CSVs by header columns, validates schemas, stores uploads in bounded chunks, deduplicates, validates relationships, records SHA-256 checksums |
| **Storage** | Local DuckDB tagged per import — re-uploading never double-counts; history preserved and reactivatable |
| **Revenue Comparison** | Compare any two complete months; auto-selects last two complete months; explicit pinning; incomplete months labelled and growth suppressed |
| **Decomposition** | Exact symmetric accounting: `ΔRevenue = Volume Effect + Ticket Effect` with reconciliation check (`\|vol + ticket - ΔGMV\| ≤ 0.02`) |
| **Category/State Attribution** | Per-category and per-state GMV change with share-of-delta; rows sorted by delta (worst first) |
| **Payment Reconciliation** | Sums payment values for orders in the comparison; `n/a` when unavailable (not zero) |
| **Accounting Bridge** | Animated step-by-step decomposition (volume → ticket → reconciliation) with reduced-motion support |
| **AI Analyst (Optional)** | Groq-backed six-section Markdown report; actual token usage panel; rule-based fallback; privacy-first (aggregates only) |
| **Data Quality** | Stored-row KPIs, payment-gap, unassigned counts; issue table with codes/severity; file checksums; import history |
| **Exports** | Markdown report, JSON bundle, contributions CSV (formula-neutralized), quality CSV |
| **Responsive UI** | Desktop, tablet, mobile; collapsible global filters with localStorage persistence; reduced-motion support |

---

## Technology Stack

| Layer | Technologies |
|-------|--------------|
| **Backend** | Python 3.12, FastAPI, Pandas, NumPy, DuckDB, Pydantic, Uvicorn |
| **Frontend** | React 19, TypeScript, TanStack Router/Query/Table, Recharts, Vite, Tailwind CSS v4, Radix UI |
| **AI** | Groq (Llama 3.1 / GPT-OSS) — 8,192 completion-token cap, verified model limits |
| **Testing** | pytest (106 passed), Node test runner (107 passed), TypeScript strict mode |
| **Build** | Vite + Nitro (Vercel preset), no external database required |

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                      Revenue Drop Investigator                  │
├─────────────────────────────────────────────────────────────────┤
│  Frontend (React 19 + TanStack Router)                         │
│  ────────────────────────────────────────────────────────────  │
│  • 8 tabs: Overview, Dashboard, Revenue, Categories, Regions,  │
│    AI Analyst, Data Quality, Exports                           │
│  • Global filters (baseline month, comparison month, category, │
│    state, status) with localStorage persistence                │
│  • Recharts visualizations; Markdown renderer for AI reports   │
│  • Scroll-triggered animations (IntersectionObserver)          │
│  • Reduced-motion support (prefers-reduced-motion)             │
└──────────────────────────┬──────────────────────────────────────┘
                           │ REST API (/api/*) via Vite proxy
                           ▼
┌─────────────────────────────────────────────────────────────────┐
│  Backend (FastAPI + DuckDB)                                     │
│  ────────────────────────────────────────────────────────────  │
│  • POST /api/import — CSV upload, validation, storage          │
│  • POST /api/analyze — monthly totals, decomposition, slices   │
│  • POST /api/explain — rule: prefix → deterministic analyst    │
│    otherwise → Groq AI Analyst (aggregates only)               │
│  • GET /api/export/* — Markdown, JSON, CSV exports             │
│  • GET /api/groq/status — config check (no key exposure)       │
└─────────────────────────────────────────────────────────────────┘
```

**Data flow:** CSV upload → bounded streaming storage → DuckDB staging → cleaning/deduplication/validation → persistent tables (tagged by `import_id`) → analytical queries (Pandas/NumPy) → JSON API → React renders.

---

## AI Analyst — How It Works

### Request Flow
1. User clicks **Ask AI Analyst (Groq)** (requires `GROQ_API_KEY` in backend `.env`)
2. Backend calls `/api/analyze` with current filters
3. Aggregate-only payload sent to Groq: month names/flags, GMV/orders/AOV/shipping totals, volume/ticket effects, reconciliation flag, payment totals, all category/state contributions, complete-month trends, active filters — **no customer IDs, order IDs, raw rows**
4. Response parsed as six-section Markdown report
5. Actual Groq `usage` metadata returned: prompt tokens, completion tokens, total tokens, configured cap (8,192), remaining completion budget

### Privacy by Design
| Sent to Groq | Never Sent |
|--------------|------------|
| Aggregate statistics (totals, deltas, shares) | Customer IDs, order IDs |
| Month names, completeness flags | Raw CSV rows, PII |
| Volume/ticket effects | Individual transactions |
| Category/state contributions (aggregated) | Customer names, emails |
| Active filter settings | Any identifier |
| User's typed question (free text) | |

- Rule-based analyst available without API key (`rule:` prefix)
- No silent fallback, no model switching, no telemetry
- Truncated responses marked incomplete with partial output preserved

---

## Privacy & Security

- **Local-first:** No accounts, no cloud database, no telemetry. FastAPI + DuckDB run on your machine.
- **Data boundary:** Only explicit Groq calls leave the machine. Aggregate payload only.
- **Secrets:** `GROQ_API_KEY` read only on backend; never in frontend, never in status endpoint, never logged.
- **Uploads:** `.csv` only; 50 MB/file, 300 MB batch, 20 files max; path traversal blocked; NUL/empty files rejected; originals preserved verbatim.
- **Exports:** Contributions CSV neutralizes formula prefixes (`=`, `+`, `-`, `@`, tab, CR, LF).
- **CORS:** Restricted to configured local origins by default.
- **No retention automation:** Data persists until you delete `backend/data/`.

---

## Quick Start

### Prerequisites
- Python 3.10+ (tested 3.12.4)
- Node.js 22+ (tested 24.4.1)

### Windows (PowerShell)

```powershell
# From project root
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm install

# Optional: configure Groq AI Analyst
Copy-Item .env.example .env
# Edit .env and set GROQ_API_KEY=your_key_here

.\start.bat
# or: .\.venv\Scripts\python.exe run.py
```

### macOS / Linux

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
npm install

# Optional: configure Groq AI Analyst
cp .env.example .env
# Edit .env and set GROQ_API_KEY=your_key_here

./startup.sh
# or: python3 run.py
```

### What starts
- **API:** `http://127.0.0.1:8000` (Swagger docs at `/docs`)
- **Web app:** `http://127.0.0.1:8080`

Both bind to loopback by default. Browser opens automatically unless `--no-browser` is passed.

### Demo data
On first run, a **synthetic demo dataset** loads automatically (labelled `SYNTHETIC DEMO DATA`). It contains a planted revenue decline across two months for immediate exploration.

---

## Project Structure

```
revenue-drop-investigator/
├── backend/
│   ├── app/
│   │   ├── analytics.py      # Metric engine, decomposition, slices
│   │   ├── uploads.py        # Request-body limit, bounded-chunk storage
│   │   ├── importer.py       # CSV classification, validation, dedupe
│   │   ├── db.py             # DuckDB connection handling, schema
│   │   ├── main.py           # FastAPI endpoints, exports, CORS
│   │   ├── schemas.py        # Pydantic request models
│   │   ├── explain.py        # Deterministic rule-based analyst
│   │   ├── groq_client.py    # Optional Groq AI Analyst
│   │   ├── synthetic.py      # Synthetic demo dataset
│   │   └── config.py         # Env-driven settings, verified model limits
│   └── tests/                # pytest suite (106 passed)
├── src/
│   ├── routes/               # TanStack Router pages (8 tabs)
│   ├── components/           # Recharts, MarkdownReport, UI
│   └── lib/revenue/          # API client, types, dashboard helpers, Markdown parser
├── presentation-assets/      # Portfolio screenshots & demo docs
├── run.py                    # One-command startup (API + Vite)
├── start.bat                 # Windows launcher
├── startup.sh                # macOS/Linux launcher
└── .env.example              # Config template (no real keys)
```

---

## Documentation

| File | Purpose |
|------|---------|
| `README.md` | This file — project overview, setup, screenshots |
| `ARCHITECTURE.md` | System design, API endpoints, data flow, AI architecture |
| `REQUIREMENTS.md` | Functional requirements, tab behavior, privacy, verification |
| `LEARN.md` | Module guide, import pipeline, interview prompts |
| `presentation-assets/screenshots/SCREENSHOT_INDEX.md` | Screenshot catalog |
| `presentation-assets/demo/` | Demo script, storyboard, recording guide |

---

## Limitations & Scope

- **Olist-specific importer:** No universal CSV support, no column mapping, no retail/POS/CRM/ERP adapters
- **Accounting, not causation:** Volume/ticket effects and category/state contributions show *where the arithmetic moved*, not *why*
- **AI report not post-validated:** May contain unsupported statements despite prompt instructions
- **No payment-type/installment analysis**
- **Local file storage only:** Single embedded DuckDB; no multi-user access, background jobs, automatic retention, or hosted API deployment
- **Loopback-only by default:** CORS restricted to local origins

---

## Future Improvements (Genuine)

- Real Olist dataset integration test automation
- GitHub Actions CI for pytest + npm test + typecheck + build
- Additional export formats (Parquet, Excel)
- More granular payment analysis (by type, installments)
- Multi-import comparison view
- Dark mode toggle

---

*Built with care for e-commerce analysts, data engineers, and anyone who needs to explain a revenue drop — fast.*