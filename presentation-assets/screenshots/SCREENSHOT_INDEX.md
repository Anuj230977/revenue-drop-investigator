# Screenshot Index

All screenshots captured from the live running application (branch `main`, commit `d53a672`) using synthetic demo dataset (`SYNTHETIC DEMO DATA`).

## Desktop Screenshots (1440 × 900)

| Filename | Section | Viewport | Description | Suitable For |
|----------|---------|----------|-------------|--------------|
| `01-overview-desktop.png` | Overview | 1440×900 | Main Overview with KPIs (Merchandise GMV, GMV change, Orders, AOV), monthly GMV/shipping line chart, and monthly comparison table with Complete/Incomplete coverage | README, Portfolio, PDF |
| `02-revenue-trends-desktop.png` | Revenue | 1440×900 | Revenue tab showing Volume/Ticket effect KPIs, symmetric decomposition bar chart, reconciliation check, Orders/AOV/Shipping/Payments KPIs, monthly GMV trend chart | README, Portfolio, PDF |
| `03-supporting-trends-desktop.png` | Dashboard | 1440×900 | Dashboard tab with five KPIs, four monthly trend charts (GMV, Orders, AOV, Shipping), two current-month contribution bar charts (top 10 categories, top 10 states) | README, Portfolio, PDF |
| `04-contribution-analysis-desktop.png` | Categories | 1440×900 | Categories tab with category count, largest negative/positive contributions, contribution bar chart, and baseline/current/delta/share table | README, Portfolio, PDF |
| `05-accounting-bridge-desktop.png` | Dashboard | 1440×900 | Accounting Bridge section showing stepped animation: Volume effect → Ticket effect → Reconciliation check with explanatory notes | README, Portfolio, PDF |
| `06-ai-analyst-desktop.png` | AI Analyst | 1440×900 | AI Analyst with completed Groq response showing six-section Markdown report (Executive Summary, Observed Data, Main Contributors, Possible Explanations, Recommended Investigation, Data Limitations) and actual token usage panel | README, Portfolio, PDF |

## Mobile Screenshots (390 × 844)

| Filename | Section | Viewport | Description | Suitable For |
|----------|---------|----------|-------------|--------------|
| `07-overview-mobile.png` | Overview | 390×844 | Mobile Overview with collapsible global filters panel, responsive KPI cards, monthly GMV chart, and comparison table — no horizontal overflow | README, Portfolio, PDF |
| `08-revenue-trends-mobile.png` | Revenue | 390×844 | Mobile Revenue tab with Volume/Ticket KPIs, decomposition chart, and readable monthly GMV trend — responsive layout | README, Portfolio, PDF |
| `09-ai-analyst-mobile.png` | AI Analyst | 390×844 | Mobile AI Analyst with question textarea, token estimate, Ask AI Analyst button, and completed response with usage panel | README, Portfolio, PDF |

## Capture Details

- **Application**: Revenue Drop Investigator (latest `main` branch)
- **Dataset**: Synthetic demo (`SYNTHETIC DEMO DATA`) — comparison `2018-07 → 2018-08`, GMV decline ~3.4%
- **Backend**: FastAPI on `http://127.0.0.1:8000`
- **Frontend**: TanStack Start + Vite on `http://127.0.0.1:8080`
- **Capture tool**: Playwright with Chromium (`headless: true`, `reducedMotion: "reduce"`)
- **AI Analyst**: Live Groq API call (`openai/gpt-oss-120b` model, 8192 completion cap)
- **No sensitive data**: No API keys, no customer PII, no real customer data exposed

## Quality Verification

| Check | Status |
|-------|--------|
| All screenshots open correctly | ✅ |
| Correct viewport dimensions | ✅ |
| Charts/labels readable | ✅ |
| No browser console errors affecting content | ✅ (only React DevTools warnings) |
| No API keys or secrets visible | ✅ |
| No customer-level data visible | ✅ |
| No loading states or debug panels | ✅ |
| Responsive layout (mobile) | ✅ |
| Horizontal overflow absent (mobile) | ✅ |

## Outdated Existing Screenshots (in `screenshots/`)

The following existing screenshots are from older versions or debugging sessions and should not be used for portfolio:

- `debug-*.png` — debugging captures
- `qa-*.png` — QA test captures (older UI)
- `dashboard-*.png` — older dashboard versions (pre-motion, pre-Accounting Bridge)
- `redesign-*.png` — design iteration captures
- `app-builder-*.png` — generic app builder template captures
- `preview-*.png` — preview build captures
- `dev-baseline.json`, `qa-api.py`, `qa-*.mjs`, `qa-*.py` — test artifacts
- `real-olist-test/` — real data investigation artifacts
- `one_orders.csv`, `one_items.csv` — test data files

## Recommended Portfolio Selection

For a professional portfolio, use these **9 curated screenshots** from `presentation-assets/screenshots/`:

1. `01-overview-desktop.png` — Hero shot showing the complete Overview
2. `02-revenue-trends-desktop.png` — Revenue decomposition focus
3. `03-supporting-trends-desktop.png` — Dashboard with all trend charts
4. `04-contribution-analysis-desktop.png` — Category contribution analysis
5. `05-accounting-bridge-desktop.png` — Unique Accounting Bridge animation
6. `06-ai-analyst-desktop.png` — AI Analyst with real Groq response
7. `07-overview-mobile.png` — Mobile responsive Overview
8. `08-revenue-trends-mobile.png` — Mobile Revenue tab
9. `09-ai-analyst-mobile.png` — Mobile AI Analyst