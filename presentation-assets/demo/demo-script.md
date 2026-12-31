# Revenue Drop Investigator — Demo Narration Script

**Target duration:** 2 minutes 30 seconds
**Resolution:** 1920x1080 (or 1440x900 application viewport)
**Narration style:** Professional, concise, technical but accessible

---

## Scene 1 — Introduction (0:00-0:15)

**[Show: Application title screen / Overview tab]**

"This is Revenue Drop Investigator — a local-first analytics tool for understanding why e-commerce revenue changes between months."

"The business problem is simple but critical: when revenue drops, you need to know whether it's fewer orders, lower order values, specific product categories, or geographic regions driving the change."

"This application computes every metric from raw order data using a Python backend, then presents it through an interactive React dashboard — with an optional AI analyst for narrative explanations."

---

## Scene 2 — Dashboard Overview (0:15-0:40)

**[Show: Overview tab — KPIs, monthly chart, comparison table]**

"On the Overview tab, you see the core comparison: merchandise GMV, the GMV change, total orders, and average order value — all between two complete calendar months."

"Here the synthetic demo compares July 2018 to August 2018. GMV declined about 3.4%, from $868K to $839K. The monthly chart shows the trend context, and the table marks which months have complete data coverage."

"Global filters at the top let you change the baseline month, comparison month, order status, product category, or customer state — and the entire analysis updates instantly."

---

## Scene 3 — Revenue Analysis (0:40-1:05)

**[Show: Revenue tab — Volume/Ticket KPIs, decomposition chart, monthly GMV]**

"The Revenue tab breaks down the GMV change into two components: volume effect and ticket effect. This is the symmetric accounting decomposition — not a causal model, but an exact arithmetic identity."

"Volume effect asks: how much did the change in order count contribute, priced at the average of the two AOV figures? Ticket effect asks: how much did the change in AOV contribute, applied to the average of the two order counts?"

"Here, volume was actually positive (+$26K — more orders), but ticket effect was negative (-$56K — lower AOV). The reconciliation check confirms the decomposition sums exactly to the total GMV change."

"The monthly GMV trend below marks incomplete months in a lighter color, so you never mistake partial data for a real drop."

---

## Scene 4 — Accounting Bridge (1:05-1:35)

**[Show: Dashboard tab — scroll to Accounting Bridge section, show stepped animation]**

"The Dashboard tab consolidates everything. Five KPIs, four monthly trend charts, and top-10 contribution bars for categories and states."

"The Accounting Bridge is a key feature — it animates the decomposition step by step as you scroll: first the volume effect, then the ticket effect, then the reconciliation. This makes the arithmetic visible and auditable."

"Notice the reconciliation badge: 'Reconciles: true' means the two effects sum to the total GMV change within a 2-cent tolerance. This is financial-grade accountability, not approximation."

---

## Scene 5 — AI Analyst (1:35-2:15)

**[Show: AI Analyst tab — type question, click Ask AI Analyst, show completed response with token usage panel]**

"The AI Analyst provides narrative explanations using the same aggregated facts the dashboard shows. It's optional — requires a Groq API key — and only runs when you explicitly click the button."

"Let me ask: 'Why did revenue change between the two months? Provide a concise analysis.'"

"[Wait for response]"

"The response follows a strict six-section Markdown structure: Executive Summary, Observed Data, Main Contributors, Possible Explanations, Recommended Investigation, and Data Limitations."

"Critically, only aggregate statistics are sent to the AI — month totals, order counts, AOV, decomposition effects, and category/state contributions. No customer IDs, no order IDs, no raw rows, no PII. The question text is the only free-form input."

"The token usage panel shows actual Groq usage: prompt tokens, completion tokens, total tokens, the configured 8,192-token cap, and remaining completion budget. Missing metadata shows as 'Not reported' — never invented."

"A rule-based analyst is also available for deterministic, no-API explanations."

---

## Scene 6 — Technology & Conclusion (2:15-2:35)

**[Show: Quick cuts of code structure, or just narration over final dashboard view]**

"Under the hood: Python 3.12, FastAPI, Pandas, NumPy, and DuckDB for the analytical engine. The frontend is React 19 with TypeScript, TanStack Router, and Recharts, built with Vite."

"The AI Analyst uses Groq's Llama 3.1 or GPT-OSS models with an 8,192-token completion cap — verified against official model limits."

"Everything runs locally by default. No accounts, no cloud database, no telemetry. You upload CSVs, the app computes, you analyze. Optional AI calls only happen on explicit user action."

"Revenue Drop Investigator — turning raw order data into auditable revenue intelligence."

"[End on project title / GitHub URL]"

---

## Recording Notes

- **No sensitive data**: No .env files, no API keys, no real customer data visible
- **Synthetic demo only**: Clearly labelled "SYNTHETIC DEMO DATA" badge visible
- **Clean browser**: Hide bookmarks bar, use incognito/clean profile if possible
- **Smooth navigation**: Deliberate clicks, pause 1-2 seconds on each view for readability
- **Cursor**: Keep movements minimal and purposeful