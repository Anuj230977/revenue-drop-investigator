import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { MarkdownReport } from "@/components/markdown-report";
import { topSlicesByCurrent } from "@/lib/revenue/dashboard";
import {
  activateImport,
  askAnalyst,
  ensureDemo,
  fetchGroqStatus,
  loadDemo,
  loadImports,
  loadQuality,
  money,
  pct,
  queryString,
  runAnalysis,
  signedMoney,
  topMover,
  uploadCsvs,
  type Analysis,
  type Comparison,
  type ExplainResult,
  type ImportRecord,
  type Quality,
  type Slice,
} from "@/lib/revenue/api";

export const Route = createFileRoute("/")({ component: Home });

type Tab =
  | "overview"
  | "dashboard"
  | "revenue"
  | "categories"
  | "regions"
  | "analyst"
  | "quality"
  | "exports";

const TABS: [Tab, string][] = [
  ["overview", "Overview"],
  ["dashboard", "Dashboard"],
  ["revenue", "Revenue"],
  ["categories", "Categories"],
  ["regions", "Regions"],
  ["analyst", "AI analyst"],
  ["quality", "Data quality"],
  ["exports", "Exports"],
];

const QUESTIONS = [
  "Why did revenue change compared with the previous month?",
  "Which product categories contributed most to the change?",
  "Which states drove the change in GMV?",
  "Was the change driven by fewer orders or a lower average order value?",
];

export function Home() {
  const [tab, setTab] = useState<Tab>("overview");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [quality, setQuality] = useState<Quality | null>(null);
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [booting, setBooting] = useState(true);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [category, setCategory] = useState("all");
  const [stateName, setStateName] = useState("all");
  const [status, setStatus] = useState("delivered");
  const [question, setQuestion] = useState(QUESTIONS[0]);
  const [answer, setAnswer] = useState<ExplainResult | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [groqConfigured, setGroqConfigured] = useState<boolean | null>(null);
  const requestSeq = useRef(0);
  const bootSeq = useRef(0);
  // True only after the user explicitly picks a month. Filter changes while
  // months are on auto must send null months so the backend picks the last two
  // complete months for the new filter instead of reusing stale months.
  const monthsPinned = useRef(false);

  function message(err: unknown, fallback: string): string {
    return err instanceof Error && err.message ? err.message : fallback;
  }

  async function refresh(next?: {
    baseline?: string | null;
    current?: string | null;
    category?: string;
    state?: string;
    status?: string;
  }) {
    const monthArgsProvided = next?.baseline !== undefined || next?.current !== undefined;
    const keepMonths = monthArgsProvided || monthsPinned.current;
    const body = {
      baseline_month:
        next?.baseline === undefined ? (keepMonths ? baseline : null) : next.baseline,
      current_month:
        next?.current === undefined ? (keepMonths ? current : null) : next.current,
      category: next?.category ?? category,
      state: next?.state ?? stateName,
      statuses: [next?.status ?? status],
    };
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    setAnswer(null);
    try {
      const result = await runAnalysis(body);
      if (seq !== requestSeq.current) return;
      setAnalysis(result);
      if (result.comparison) {
        setBaseline(result.comparison.baseline_month);
        setCurrent(result.comparison.current_month);
      } else if (!monthsPinned.current) {
        setBaseline(null);
        setCurrent(null);
      }
      try {
        const [nextQuality, history] = await Promise.all([loadQuality(), loadImports()]);
        if (seq !== requestSeq.current) return;
        setQuality(nextQuality);
        setImports(history.imports);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        setError(`Analysis loaded, but data quality and import history failed to load. ${message(err, "")}`.trim());
      }
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(message(err, "The analysis service is unavailable."));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }

  function resetFilters() {
    monthsPinned.current = false;
    setCategory("all");
    setStateName("all");
    setStatus("delivered");
    setBaseline(null);
    setCurrent(null);
  }

  async function reloadDataset() {
    setBooting(true);
    setError(null);
    const bSeq = ++bootSeq.current;
    try {
      await ensureDemo();
      resetFilters();
      await refresh({ baseline: null, current: null, category: "all", state: "all", status: "delivered" });
      if (bSeq !== bootSeq.current) return;
      try {
        const groqStatus = await fetchGroqStatus();
        if (bSeq !== bootSeq.current) return;
        setGroqConfigured(groqStatus.configured);
      } catch {
        // Groq status is informational; default to not configured on failure.
        if (bSeq !== bootSeq.current) return;
        setGroqConfigured(false);
      }
    } catch (err) {
      setError(message(err, "The analysis service is unavailable."));
    } finally {
      if (bSeq === bootSeq.current) setBooting(false);
      if (bSeq === bootSeq.current) setLoading(false);
    }
  }

  useEffect(() => {
    void reloadDataset();
    return () => {
      // Invalidate any in-flight response when the page unmounts.
      requestSeq.current += 1;
    };
    // Initial load only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const comparison = analysis?.comparison ?? null;
  const completeMonths = analysis?.complete_months ?? [];
  const hasMonthPair = completeMonths.length >= 2;
  const monthPlaceholder = hasMonthPair
    ? null
    : completeMonths.length === 1
      ? "Only one complete month"
      : "No complete months";
  const monthsSelectable = Boolean(analysis) && hasMonthPair;

  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-5 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium tracking-[0.14em] text-accent uppercase">Ledgerline</p>
              <h1 className="text-3xl leading-tight text-ink sm:text-4xl">Revenue Drop Investigator</h1>
              <p className="mt-1 max-w-2xl text-sm text-muted">
                Merchandise GMV is calculated in the Python service. Charts only display those results.
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className="rounded-full border border-line bg-bg px-3 py-1 text-xs font-semibold tracking-wide text-ink">
                {analysis?.label ?? "NO DATA"}
              </span>
              {analysis?.synthetic ? (
                <span className="rounded-full bg-accent-soft px-3 py-1 text-[11px] font-semibold tracking-wide text-accent uppercase">
                  Synthetic demo data — not real customers
                </span>
              ) : null}
            </div>
          </div>
          <nav className="flex flex-wrap gap-2" aria-label="Sections">
            {TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                aria-current={tab === id ? "page" : undefined}
                className={`rounded-full px-4 py-2 text-sm font-medium ${tab === id ? "bg-ink text-surface" : "bg-bg text-ink"}`}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6">
        <section className="grid gap-3 rounded-md border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Baseline month">
            <select
              className="h-11 w-full min-w-0 rounded-md border border-line bg-bg px-2 text-sm"
              value={baseline ?? comparison?.baseline_month ?? ""}
              onChange={(e) => {
                monthsPinned.current = true;
                setBaseline(e.target.value);
                void refresh({ baseline: e.target.value });
              }}
              disabled={!monthsSelectable}
            >
              {monthPlaceholder ? <option value="">{monthPlaceholder}</option> : null}
              {completeMonths.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
          <Field label="Comparison month">
            <select
              className="h-11 w-full min-w-0 rounded-md border border-line bg-bg px-2 text-sm"
              value={current ?? comparison?.current_month ?? ""}
              onChange={(e) => {
                monthsPinned.current = true;
                setCurrent(e.target.value);
                void refresh({ current: e.target.value });
              }}
              disabled={!monthsSelectable}
            >
              {monthPlaceholder ? <option value="">{monthPlaceholder}</option> : null}
              {completeMonths.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
          <Field label="Category">
            <select
              className="h-11 w-full min-w-0 rounded-md border border-line bg-bg px-2 text-sm"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                void refresh({ category: e.target.value });
              }}
              disabled={!analysis}
            >
              <option value="all">All categories</option>
              {(analysis?.filter_options.categories ?? []).map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="State">
            <select
              className="h-11 w-full min-w-0 rounded-md border border-line bg-bg px-2 text-sm"
              value={stateName}
              onChange={(e) => {
                setStateName(e.target.value);
                void refresh({ state: e.target.value });
              }}
              disabled={!analysis}
            >
              <option value="all">All states</option>
              {(analysis?.filter_options.states ?? []).map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field label="Order status">
            <select
              className="h-11 w-full min-w-0 rounded-md border border-line bg-bg px-2 text-sm"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                void refresh({ status: e.target.value });
              }}
              disabled={!analysis}
            >
              {(analysis?.filter_options.statuses ?? ["delivered"]).map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </Field>
        </section>

        {error ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-down-soft p-4 text-sm text-down">
            <span>{error}</span>
            <button type="button" className="underline" onClick={() => void reloadDataset()}>
              Retry
            </button>
          </div>
        ) : null}

        {booting || (loading && !analysis) ? (
          <p className="rounded-md border border-line bg-surface p-6 text-sm text-muted">
            Loading the analytical dataset…
          </p>
        ) : null}

        {!loading && analysis && !comparison && tab !== "dashboard" ? (
          <p className="rounded-md border border-line bg-surface p-4 text-sm text-muted">
            {analysis.error ?? "Not enough complete months to compare."}
          </p>
        ) : null}

        {tab === "dashboard" && analysis ? <Dashboard analysis={analysis} loading={loading} /> : null}
        {comparison && tab === "overview" ? <Overview analysis={analysis!} /> : null}
        {comparison && tab === "revenue" ? <RevenueView comparison={comparison} months={analysis!.months} /> : null}
        {comparison && tab === "categories" ? <CategoriesView comparison={comparison} /> : null}
        {comparison && tab === "regions" ? <RegionsView comparison={comparison} /> : null}
        {tab === "analyst" ? (
          <AnalystView
            comparison={comparison}
            disabled={!comparison}
            groqConfigured={groqConfigured}
            question={question}
            setQuestion={setQuestion}
            answer={answer}
            asking={asking}
            onAskAi={async () => {
              if (!comparison) return;
              const seq = ++requestSeq.current;
              setAsking(true);
              setAnswer(null);
              try {
                const result = await askAnalyst({
                  question,
                  baseline_month: comparison.baseline_month,
                  current_month: comparison.current_month,
                  statuses: [status],
                  category,
                  state: stateName,
                });
                if (seq !== requestSeq.current) return;
                setAnswer(result);
              } catch (err) {
                if (seq !== requestSeq.current) return;
                setError(err instanceof Error ? err.message : "AI Analyst request failed.");
              } finally {
                if (seq === requestSeq.current) setAsking(false);
              }
            }}
            onAskRule={async () => {
              if (!comparison) return;
              const seq = ++requestSeq.current;
              setAsking(true);
              setAnswer(null);
              try {
                const result = await askAnalyst({
                  question: `rule: ${question}`,
                  baseline_month: comparison.baseline_month,
                  current_month: comparison.current_month,
                  statuses: [status],
                  category,
                  state: stateName,
                });
                if (seq !== requestSeq.current) return;
                setAnswer(result);
              } catch (err) {
                if (seq !== requestSeq.current) return;
                setError(err instanceof Error ? err.message : "Rule-based analysis failed.");
              } finally {
                if (seq === requestSeq.current) setAsking(false);
              }
            }}
          />
        ) : null}
        {tab === "quality" ? (
          <QualityView
            quality={quality}
            imports={imports}
            analysis={analysis}
            busy={busy}
            onUpload={async (files) => {
              setBusy("upload");
              setError(null);
              try {
                await uploadCsvs(files);
                resetFilters();
                await refresh({ baseline: null, current: null, category: "all", state: "all", status: "delivered" });
              } catch (err) {
                setError(message(err, "Upload failed."));
              } finally {
                setBusy(null);
              }
            }}
            onDemo={async () => {
              setBusy("demo");
              setError(null);
              try {
                await loadDemo();
                resetFilters();
                await refresh({ baseline: null, current: null, category: "all", state: "all", status: "delivered" });
              } catch (err) {
                setError(message(err, "Could not load demo data."));
              } finally {
                setBusy(null);
              }
            }}
            onActivate={async (id) => {
              setBusy(id);
              setError(null);
              try {
                await activateImport(id);
                resetFilters();
                await refresh({ baseline: null, current: null, category: "all", state: "all", status: "delivered" });
              } catch (err) {
                setError(message(err, "Could not switch dataset."));
              } finally {
                setBusy(null);
              }
            }}
          />
        ) : null}
        {tab === "exports" ? (
          <ExportsView
            comparison={comparison}
            baseline={comparison?.baseline_month ?? null}
            current={comparison?.current_month ?? null}
            status={status}
            category={category}
            state={stateName}
          />
        ) : null}

        <footer className="border-t border-line pt-4 text-xs text-muted">
          All figures are computed by the local Python API from DuckDB-stored order data. Freight is reported
          separately from merchandise GMV. Contributions are accounting decompositions, not proof of cause.
        </footer>
      </main>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted">
      {label}
      {children}
    </label>
  );
}

function Panel({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
      <div>
        <h2 className="text-xl">{title}</h2>
        {hint ? <p className="mt-1 text-sm text-muted">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint: string; tone?: "up" | "down" }) {
  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <p className="text-xs font-medium tracking-wide text-muted uppercase">{label}</p>
      <p className={`tabular mt-2 text-2xl font-medium ${tone === "down" ? "text-down" : tone === "up" ? "text-up" : ""}`}>
        {value}
      </p>
      <p className="mt-1 text-xs text-muted">{hint}</p>
    </div>
  );
}

function Overview({ analysis }: { analysis: Analysis }) {
  const c = analysis.comparison!;
  const chartData = useMemo(
    () => analysis.months.map((m) => ({ ...m, label: m.month, incomplete: !m.complete })),
    [analysis.months],
  );
  return (
    <>
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Merchandise GMV" value={money(c.current_gmv)} hint={`${c.current_month}, freight excluded`} />
        <Kpi
          label="Change"
          value={signedMoney(c.delta_gmv)}
          hint={`${pct(c.delta_pct)} vs ${c.baseline_month}`}
          tone={c.delta_gmv < 0 ? "down" : "up"}
        />
        <Kpi
          label="Orders"
          value={c.current_orders.toLocaleString("en-US")}
          hint={`${c.delta_orders >= 0 ? "+" : "−"}${Math.abs(c.delta_orders)} orders`}
        />
        <Kpi label="Average order value" value={money(c.current_aov)} hint={`Shipping ${money(c.current_shipping)} is excluded`} />
      </section>

      <Panel title="Monthly merchandise GMV" hint={analysis.definitions.incomplete_month}>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ left: 8, right: 16 }}>
              <CartesianGrid stroke="#e3d9cc" vertical={false} />
              <XAxis dataKey="label" tick={{ fill: "#6f675e", fontSize: 11 }} />
              <YAxis tick={{ fill: "#6f675e", fontSize: 11 }} width={64} tickFormatter={(v) => `$${Number(v) / 1000}k`} />
              <Tooltip formatter={(value, name) => [money(Number(value)), name === "gmv" ? "GMV" : "Shipping"]} />
              <Line type="monotone" dataKey="gmv" stroke="#0f5c56" strokeWidth={2} dot={{ r: 3 }} />
              <Line type="monotone" dataKey="shipping" stroke="#b9a98f" strokeWidth={1.5} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="text-xs tracking-wide text-muted uppercase">
              <tr>
                <th className="py-2 pr-3 font-medium">Month</th>
                <th className="py-2 pr-3 font-medium">GMV</th>
                <th className="py-2 pr-3 font-medium">Orders</th>
                <th className="py-2 pr-3 font-medium">AOV</th>
                <th className="py-2 pr-3 font-medium">Growth</th>
                <th className="py-2 font-medium" title="Indicates whether the overall dataset covers the full calendar month, independent of the selected order-status filter.">
                  Month Coverage
                </th>
              </tr>
            </thead>
            <tbody>
              {analysis.months.map((m) => (
                <tr key={m.month} className="border-t border-line">
                  <td className="py-2 pr-3">{m.month}</td>
                  <td className="tabular py-2 pr-3">{money(m.gmv)}</td>
                  <td className="tabular py-2 pr-3">{m.orders.toLocaleString("en-US")}</td>
                  <td className="tabular py-2 pr-3">{money(m.aov)}</td>
                  <td className={`tabular py-2 pr-3 ${m.growth_pct && m.growth_pct < 0 ? "text-down" : ""}`}>
                    {pct(m.growth_pct)}
                  </td>
                  <td className="py-2">{m.complete ? "Complete" : "Incomplete"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

const DASHBOARD_SLICE_LIMIT = 10;

function compactMoneyTick(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Math.abs(value) >= 1000) return `$${Math.round(value / 1000)}k`;
  return `$${Math.round(value)}`;
}

function shortSliceLabel(value: string): string {
  return value.length > 18 ? `${value.slice(0, 17)}…` : value;
}

function TrendChart({
  title,
  hint,
  months,
  dataKey,
  valueLabel,
  formatValue,
  yTickFormatter,
}: {
  title: string;
  hint: string;
  months: Analysis["months"];
  dataKey: "gmv" | "orders" | "aov" | "shipping";
  valueLabel: string;
  formatValue: (value: number) => string;
  yTickFormatter: (value: number) => string;
}) {
  const data = months.map((m) => ({ month: m.month, value: m[dataKey] }));
  return (
    <Panel title={title} hint={hint}>
      {data.length ? (
        <div className="h-64 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ left: 8, right: 16 }}>
              <CartesianGrid stroke="#e3d9cc" vertical={false} />
              <XAxis dataKey="month" tick={{ fill: "#6f675e", fontSize: 11 }} />
              <YAxis
                tick={{ fill: "#6f675e", fontSize: 11 }}
                width={64}
                tickFormatter={(v) => yTickFormatter(Number(v))}
              />
              <Tooltip formatter={(value) => [formatValue(Number(value)), valueLabel]} />
              <Line type="monotone" dataKey="value" stroke="#0f5c56" strokeWidth={2} dot={{ r: 3 }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="text-sm text-muted">No monthly data is available for the current filters.</p>
      )}
    </Panel>
  );
}

function ContributionChart({
  title,
  hint,
  rows,
  currentMonth,
  emptyText,
}: {
  title: string;
  hint: string;
  rows: Slice[];
  currentMonth: string;
  emptyText: string;
}) {
  const data = topSlicesByCurrent(rows, DASHBOARD_SLICE_LIMIT).map((row) => ({
    name: row.key,
    gmv: row.current,
  }));
  return (
    <Panel title={title} hint={hint}>
      {data.length ? (
        <>
          <div className="h-72 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} layout="vertical" margin={{ left: 8, right: 24 }}>
                <CartesianGrid stroke="#e3d9cc" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fill: "#6f675e", fontSize: 11 }}
                  tickFormatter={(v) => compactMoneyTick(Number(v))}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={126}
                  tick={{ fill: "#1c1915", fontSize: 11 }}
                  tickFormatter={(value) => shortSliceLabel(String(value))}
                />
                <Tooltip formatter={(value) => money(Number(value))} />
                <Bar dataKey="gmv" fill="#0f5c56" />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-muted">
            Shows {data.length} of {rows.length} by {currentMonth} GMV. Values come from the analysis API; a
            contribution is not proof of cause.
          </p>
        </>
      ) : (
        <p className="text-sm text-muted">{emptyText}</p>
      )}
    </Panel>
  );
}

function Dashboard({ analysis, loading }: { analysis: Analysis; loading: boolean }) {
  const c = analysis.comparison;
  const months = analysis.months;
  return (
    <div className="flex flex-col gap-4">
      {loading ? (
        <p role="status" className="rounded-md border border-line bg-surface px-4 py-2 text-xs text-muted">
          Refreshing dashboard…
        </p>
      ) : null}

      {c ? (
        <section aria-label="Dashboard KPIs" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Kpi label="Merchandise GMV" value={money(c.current_gmv)} hint={`${c.current_month}, freight excluded`} />
          <Kpi
            label="GMV change"
            value={signedMoney(c.delta_gmv)}
            hint={`${pct(c.delta_pct)} vs ${c.baseline_month}`}
            tone={c.delta_gmv < 0 ? "down" : c.delta_gmv > 0 ? "up" : undefined}
          />
          <Kpi
            label="Total orders"
            value={c.current_orders.toLocaleString("en-US")}
            hint={`${c.delta_orders >= 0 ? "+" : "−"}${Math.abs(c.delta_orders)} vs ${c.baseline_month}`}
          />
          <Kpi
            label="Average order value"
            value={money(c.current_aov)}
            hint={`${signedMoney(c.delta_aov)} vs ${c.baseline_month}`}
          />
          <Kpi
            label="Shipping (separate)"
            value={money(c.current_shipping)}
            hint={`${signedMoney(c.delta_shipping)} vs ${c.baseline_month}`}
          />
        </section>
      ) : (
        <Panel title="Dashboard comparison" hint="KPIs and contribution charts need two complete months.">
          <p className="text-sm text-muted">
            {analysis.error ??
              "Not enough complete months are available for the current filters. Monthly trends below still use the active filters."}
          </p>
        </Panel>
      )}

      {months.length === 0 ? (
        <Panel title="Dashboard trends" hint="Monthly GMV, orders, AOV and shipping use the active filters.">
          <p className="text-sm text-muted">No monthly data is available for the current filters.</p>
        </Panel>
      ) : (
        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          <div className="min-w-0">
            <TrendChart
              title="Monthly GMV trend"
              hint="Monthly merchandise GMV for the active filters. Incomplete calendar months stay visible but are never compared."
              months={months}
              dataKey="gmv"
              valueLabel="GMV"
              formatValue={money}
              yTickFormatter={compactMoneyTick}
            />
          </div>
          <div className="min-w-0">
            <TrendChart
              title="Monthly orders trend"
              hint="Monthly distinct orders for the active filters."
              months={months}
              dataKey="orders"
              valueLabel="Orders"
              formatValue={(value) => Math.round(value).toLocaleString("en-US")}
              yTickFormatter={(value) => Number(value).toLocaleString("en-US")}
            />
          </div>
          <div className="min-w-0">
            <TrendChart
              title="Monthly AOV trend"
              hint="Monthly average order value (GMV ÷ orders) returned by the API for the active filters."
              months={months}
              dataKey="aov"
              valueLabel="AOV"
              formatValue={money}
              yTickFormatter={compactMoneyTick}
            />
          </div>
          <div className="min-w-0">
            <TrendChart
              title="Monthly shipping trend"
              hint="Monthly freight on the same line items, reported separately from merchandise GMV."
              months={months}
              dataKey="shipping"
              valueLabel="Shipping"
              formatValue={money}
              yTickFormatter={compactMoneyTick}
            />
          </div>
        </div>
      )}

      {c ? (
        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          <div className="min-w-0">
            <ContributionChart
              title="Category GMV contribution"
              hint="Current-month GMV by category, showing up to the 10 largest categories in the API response."
              rows={c.categories}
              currentMonth={c.current_month}
              emptyText="No category contribution data is available for this comparison."
            />
          </div>
          <div className="min-w-0">
            <ContributionChart
              title="State GMV contribution"
              hint="Current-month GMV by customer state, showing up to the 10 largest states in the API response."
              rows={c.regions}
              currentMonth={c.current_month}
              emptyText="No state contribution data is available for this comparison."
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function RevenueView({ comparison, months }: { comparison: Comparison; months: Analysis["months"] }) {
  const effectData = [
    { name: "Volume effect (orders)", value: comparison.volume_effect },
    { name: "Ticket effect (AOV)", value: comparison.ticket_effect },
  ];
  const biggest =
    Math.abs(comparison.volume_effect) >= Math.abs(comparison.ticket_effect)
      ? "the change in order count"
      : "the change in average order value";
  return (
    <>
      <section className="grid gap-3 sm:grid-cols-2">
        <Kpi
          label="Volume effect"
          value={signedMoney(comparison.volume_effect)}
          hint="(N1−N0) × (A0+A1)/2"
          tone={comparison.volume_effect < 0 ? "down" : "up"}
        />
        <Kpi
          label="Ticket effect"
          value={signedMoney(comparison.ticket_effect)}
          hint="(A1−A0) × (N0+N1)/2"
          tone={comparison.ticket_effect < 0 ? "down" : "up"}
        />
      </section>

      <Panel
        title="Order volume and AOV decomposition"
        hint="For R = N × A the two effects are a symmetric split of the GMV change. They always add up to ΔR."
      >
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={effectData} margin={{ left: 24, right: 24 }}>
              <CartesianGrid stroke="#e3d9cc" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: "#6f675e", fontSize: 11 }} />
              <YAxis tick={{ fill: "#6f675e", fontSize: 11 }} width={64} tickFormatter={(v) => `$${Number(v) / 1000}k`} />
              <Tooltip formatter={(value) => signedMoney(Number(value))} />
              <Bar dataKey="value">
                {effectData.map((d) => (
                  <Cell key={d.name} fill={d.value < 0 ? "#9b2c2c" : "#0f5c56"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div className="rounded-md bg-bg p-3">
            <dt className="text-xs font-medium tracking-wide text-muted uppercase">Total GMV change</dt>
            <dd className="tabular text-xl">{signedMoney(comparison.delta_gmv)}</dd>
          </div>
          <div className="rounded-md bg-bg p-3">
            <dt className="text-xs font-medium tracking-wide text-muted uppercase">Sum of effects</dt>
            <dd className="tabular text-xl">
              {signedMoney(comparison.volume_effect + comparison.ticket_effect)}
              <span className={`ml-2 text-xs ${comparison.reconciles ? "text-up" : "text-down"}`}>
                {comparison.reconciles ? "reconciles" : "does not reconcile"}
              </span>
            </dd>
          </div>
        </dl>
        <p className="text-sm text-muted">
          The larger accounting piece is {biggest}. That is an identity, not a causal finding: it does not show why
          customers ordered fewer or cheaper baskets.
        </p>
      </Panel>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Orders" value={`${comparison.baseline_orders} → ${comparison.current_orders}`} hint={`${comparison.delta_orders >= 0 ? "+" : "−"}${Math.abs(comparison.delta_orders)} orders`} />
        <Kpi label="Average order value" value={`${money(comparison.baseline_aov)} → ${money(comparison.current_aov)}`} hint={signedMoney(comparison.delta_aov)} />
        <Kpi label="Shipping (separate)" value={`${money(comparison.baseline_shipping)} → ${money(comparison.current_shipping)}`} hint={signedMoney(comparison.delta_shipping)} />
        <Kpi
          label="Payments on included orders"
          value={comparison.payments_available === false ? "n/a" : money(comparison.payment_total_on_included_orders)}
          hint={
            comparison.payments_available === false
              ? "No payments file in this import — reconciliation unavailable"
              : "Reconciliation only, never joined into GMV"
          }
        />
      </section>

      <Panel title="Monthly trend behind the comparison" hint="The two compared months are the last two complete months unless you choose others.">
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={months.map((m) => ({ ...m, label: m.month }))} margin={{ left: 8, right: 16 }}>
              <CartesianGrid stroke="#e3d9cc" vertical={false} />
              <XAxis dataKey="label" tick={{ fill: "#6f675e", fontSize: 11 }} />
              <YAxis tick={{ fill: "#6f675e", fontSize: 11 }} width={64} tickFormatter={(v) => `$${Number(v) / 1000}k`} />
              <Tooltip formatter={(value) => money(Number(value))} />
              <Bar dataKey="gmv">
                {months.map((m) => (
                  <Cell key={m.month} fill={m.complete ? "#0f5c56" : "#c9bda9"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="text-xs text-muted">Lighter bars are incomplete calendar months and are excluded from comparisons.</p>
      </Panel>
    </>
  );
}

function CategoriesView({ comparison }: { comparison: Comparison }) {
  const worst = topMover(comparison.categories, "negative");
  const best = topMover(comparison.categories, "positive");
  return (
    <>
      <section className="grid gap-3 sm:grid-cols-3">
        <Kpi label="Categories in scope" value={String(comparison.categories.length)} hint="Baseline and comparison months" />
        <Kpi
          label="Largest negative contribution"
          value={worst ? signedMoney(worst.delta) : "n/a"}
          hint={worst ? `${worst.key} · ${pct(worst.share_of_delta)} of the change` : "No category fell"}
          tone={worst ? "down" : undefined}
        />
        <Kpi
          label="Largest positive contribution"
          value={best ? signedMoney(best.delta) : "n/a"}
          hint={best ? `${best.key} · ${pct(best.share_of_delta)} of the change` : "No category rose"}
          tone={best ? "up" : undefined}
        />
      </section>
      <SliceChart
        title="Category contribution to the GMV change"
        hint="Category deltas add up to the total GMV change. A contribution is an accounting fact, not a cause."
        rows={comparison.categories}
      />
    </>
  );
}

function RegionsView({ comparison }: { comparison: Comparison }) {
  const worst = topMover(comparison.regions, "negative");
  return (
    <>
      <section className="grid gap-3 sm:grid-cols-2">
        <Kpi label="States in scope" value={String(comparison.regions.length)} hint="UNASSIGNED keeps totals reconciled" />
        <Kpi
          label="Largest negative state contribution"
          value={worst ? signedMoney(worst.delta) : "n/a"}
          hint={worst ? `${worst.key} · ${pct(worst.share_of_delta)} of the change` : "No state fell"}
          tone={worst ? "down" : undefined}
        />
      </section>
      <SliceChart
        title="State contribution to the GMV change"
        hint="State deltas add up to the total GMV change. Attribution uses the customer state."
        rows={comparison.regions}
      />
    </>
  );
}

function SliceChart({ title, hint, rows }: { title: string; hint: string; rows: Slice[] }) {
  const data = rows.map((r) => ({ name: r.key, delta: r.delta }));
  return (
    <Panel title={title} hint={hint}>
      <div className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ left: 24, right: 24 }}>
            <CartesianGrid stroke="#e3d9cc" horizontal={false} />
            <XAxis type="number" tick={{ fill: "#6f675e", fontSize: 11 }} />
            <YAxis type="category" dataKey="name" width={110} tick={{ fill: "#1c1915", fontSize: 12 }} />
            <Tooltip formatter={(value) => signedMoney(Number(value))} />
            <Bar dataKey="delta">
              {data.map((d) => (
                <Cell key={d.name} fill={d.delta < 0 ? "#9b2c2c" : d.delta > 0 ? "#0f5c56" : "#c9bda9"} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead className="text-xs tracking-wide text-muted uppercase">
            <tr>
              <th className="py-2 pr-3 font-medium">Slice</th>
              <th className="py-2 pr-3 font-medium">Baseline</th>
              <th className="py-2 pr-3 font-medium">Current</th>
              <th className="py-2 font-medium">Delta</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-line">
                <td className="py-2 pr-3">{r.key}</td>
                <td className="tabular py-2 pr-3">{money(r.baseline)}</td>
                <td className="tabular py-2 pr-3">{money(r.current)}</td>
                <td className={`tabular py-2 ${r.delta < 0 ? "text-down" : r.delta > 0 ? "text-up" : "text-muted"}`}>
                  {signedMoney(r.delta)} ({pct(r.share_of_delta)})
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function AnalystView({
  comparison,
  disabled,
  groqConfigured,
  question,
  setQuestion,
  answer,
  asking,
  onAskAi,
  onAskRule,
}: {
  comparison: Comparison | null;
  disabled: boolean;
  groqConfigured: boolean | null;
  question: string;
  setQuestion: (value: string) => void;
  answer: ExplainResult | null;
  asking: boolean;
  onAskAi: () => Promise<void>;
  onAskRule: () => Promise<void>;
}) {
  const aiDisabled = disabled || asking || groqConfigured === false;
  return (
    <Panel
      title="Ask about this comparison"
      hint="The request is sent only when you click a button. AI answers use Groq and are labelled AI-GENERATED. Rule-based answers use the deterministic analyst and are labelled RULE-BASED. No customer-level data is sent."
    >
      <div className="flex flex-wrap gap-2">
        {QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => setQuestion(q)}
            className={`rounded-full border border-line px-3 py-1 text-xs ${question === q ? "bg-accent text-surface" : "bg-bg text-ink"}`}
          >
            {q}
          </button>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-xs font-medium text-muted">
        Your question
        <textarea
          className="min-h-24 w-full rounded-md border border-line bg-bg p-3 text-sm text-ink"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2 mt-3">
        <button
          type="button"
          disabled={aiDisabled}
          className="h-11 w-full rounded-md bg-accent px-4 text-sm font-medium text-surface disabled:opacity-60 sm:w-auto"
          onClick={() => void onAskAi()}
        >
          {asking ? "Working…" : "Ask AI Analyst (Groq)"}
        </button>
        <button
          type="button"
          disabled={asking || disabled}
          className="h-11 w-full rounded-md border border-line px-4 text-sm font-medium text-ink disabled:opacity-60 sm:w-auto"
          onClick={() => void onAskRule()}
        >
          {asking ? "Working…" : "Generate Rule-Based Analysis"}
        </button>
      </div>
      {!comparison ? (
        <p className="text-sm text-muted">Load a dataset with at least two complete months to ask about a change.</p>
      ) : null}
      {groqConfigured === false && comparison ? (
        <p className="text-sm text-muted">
          Groq is not configured on the backend. Set GROQ_API_KEY to use the AI Analyst. Rule-based analysis is still
          available.
        </p>
      ) : null}
      {answer ? (
        <div className="border-l-2 border-accent pl-3 text-sm leading-6">
          <p className="mb-2 text-xs font-semibold tracking-wide text-accent uppercase">{answer.label}</p>
          {answer.error ? (
            <p className="text-sm text-down">{answer.error}</p>
          ) : answer.answer ? (
            <MarkdownReport text={answer.answer} />
          ) : null}
          {answer.observed?.length ? (
            <>
              <p className="mt-3 text-xs font-semibold tracking-wide text-muted uppercase">Observed in the data</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {answer.observed.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          ) : null}
          {answer.possible_explanations?.length ? (
            <>
              <p className="mt-3 text-xs font-semibold tracking-wide text-muted uppercase">Possible explanations</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {answer.possible_explanations.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          ) : null}
          {answer.note ? <p className="mt-3 text-xs text-muted">{answer.note}</p> : null}
          {answer.rejected_claims?.length ? (
            <p className="mt-2 text-xs text-down">
              Rejected unsupported claims: {answer.rejected_claims.join(", ")}
            </p>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}

function QualityView({
  quality,
  imports,
  analysis,
  busy,
  onUpload,
  onDemo,
  onActivate,
}: {
  quality: Quality | null;
  imports: ImportRecord[];
  analysis: Analysis | null;
  busy: string | null;
  onUpload: (files: File[]) => Promise<void>;
  onDemo: () => Promise<void>;
  onActivate: (id: string) => Promise<void>;
}) {
  const summary = quality?.summary;
  const paymentGapAvailable = Boolean(
    summary && summary.payments_available !== false && summary.payment_gap !== null,
  );
  return (
    <div className="flex flex-col gap-4">
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Stored orders" value={summary ? summary.orders.toLocaleString("en-US") : "n/a"} hint="After validation" />
        <Kpi label="Line items" value={summary ? summary.items.toLocaleString("en-US") : "n/a"} hint="Valid rows only" />
        <Kpi
          label="Payment gap"
          value={paymentGapAvailable ? money(summary?.payment_gap) : "n/a"}
          hint={
            summary && !paymentGapAvailable
              ? "No payments file imported — gap unavailable"
              : "Payments minus GMV and shipping"
          }
        />
        <Kpi
          label="Unassigned"
          value={
            summary
              ? `${summary.unassigned_states.toLocaleString("en-US")} states · ${summary.unassigned_categories.toLocaleString("en-US")} items`
              : "n/a"
          }
          hint="Kept and reported, never dropped"
        />
      </section>

      <Panel
        title="Import Olist CSVs"
        hint="Select the orders and items files together, plus customers, products, payments and the category translation if you have them. Files stay on this machine; originals are preserved under backend/data/uploads."
      >
        <div className="flex flex-wrap gap-3">
          <label className="inline-flex h-11 cursor-pointer items-center rounded-md bg-ink px-4 text-sm font-medium text-surface">
            {busy === "upload" ? "Importing…" : "Upload CSVs"}
            <input
              type="file"
              accept=".csv,text/csv"
              multiple
              className="sr-only"
              disabled={busy !== null}
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                if (files.length) void onUpload(files);
                e.target.value = "";
              }}
            />
          </label>
          <button type="button" className="h-11 rounded-md border border-line px-4 text-sm" disabled={busy !== null} onClick={() => void onDemo()}>
            {busy === "demo" ? "Loading…" : "Restore demo data"}
          </button>
        </div>
        <p className="text-xs text-muted">
          Duplicate order ids, duplicate item rows, orphan items and orphan payments are counted in the report below
          instead of inflating revenue.
        </p>
      </Panel>

      <Panel title="Quality report" hint="Every exclusion is counted. Excluded rows stay in the preserved CSV files.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="bg-bg text-xs tracking-wide text-muted uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Issue</th>
                <th className="px-4 py-3 font-medium">Severity</th>
                <th className="px-4 py-3 font-medium">Count</th>
                <th className="px-4 py-3 font-medium">What happened</th>
              </tr>
            </thead>
            <tbody>
              {(quality?.issues ?? []).map((issue) => (
                <tr key={issue.code} className="border-t border-line">
                  <td className="px-4 py-3">{issue.code.replaceAll("_", " ")}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${issue.severity === "excluded" ? "bg-down-soft text-down" : "bg-bg text-muted"}`}>
                      {issue.severity}
                    </span>
                  </td>
                  <td className="tabular px-4 py-3">{issue.count}</td>
                  <td className="px-4 py-3 text-muted">{issue.detail}</td>
                </tr>
              ))}
              {quality && quality.issues.length === 0 ? (
                <tr>
                  <td className="px-4 py-3 text-muted" colSpan={4}>No quality issues recorded.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Files and import history" hint="Each upload is stored with its checksum so the original data stays auditable.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[30rem] text-left text-sm">
            <thead className="bg-bg text-xs tracking-wide text-muted uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">File</th>
                <th className="px-4 py-3 font-medium">Kind</th>
                <th className="px-4 py-3 font-medium">Rows</th>
                <th className="px-4 py-3 font-medium">Checksum</th>
              </tr>
            </thead>
            <tbody>
              {(quality?.files ?? []).map((file) => (
                <tr key={file.name} className="border-t border-line">
                  <td className="px-4 py-3">{file.name}</td>
                  <td className="px-4 py-3">{file.kind}</td>
                  <td className="tabular px-4 py-3">{file.rows.toLocaleString("en-US")}</td>
                  <td className="px-4 py-3 font-mono text-xs text-muted">{file.sha256.slice(0, 16)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="bg-bg text-xs tracking-wide text-muted uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Dataset</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3 font-medium">Orders</th>
                <th className="px-4 py-3 font-medium">Issues</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {imports.map((record) => (
                <tr key={record.import_id} className="border-t border-line">
                  <td className="px-4 py-3">{record.label}</td>
                  <td className="px-4 py-3 text-muted">{new Date(record.created_at).toLocaleString()}</td>
                  <td className="tabular px-4 py-3">{record.orders.toLocaleString("en-US")}</td>
                  <td className="tabular px-4 py-3">{record.issue_count}</td>
                  <td className="px-4 py-3">
                    {record.active ? (
                      <span className="text-up">Active</span>
                    ) : (
                      <button
                        type="button"
                        className="text-accent underline"
                        disabled={busy !== null}
                        onClick={() => void onActivate(record.import_id)}
                      >
                        Activate
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Metric definitions" hint="The same definitions are returned by the API and printed on every export.">
        <ul className="flex flex-col gap-2 text-sm text-muted">
          {Object.entries(analysis?.definitions ?? {}).map(([key, value]) => (
            <li key={key}>
              <span className="font-medium text-ink">{key}. </span>
              {value}
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

function ExportsView({
  comparison,
  baseline,
  current,
  status,
  category,
  state,
}: {
  comparison: Comparison | null;
  baseline: string | null;
  current: string | null;
  status: string;
  category: string;
  state: string;
}) {
  const params = queryString({
    baseline_month: baseline,
    current_month: current,
    statuses: status,
    category,
    state,
  });
  return (
    <Panel
      title="Report exports"
      hint="Downloads are generated by the API from the same calculations shown on screen. Nothing is exported that was not computed."
    >
      {!comparison ? (
        <p className="text-sm text-muted">
          Load a dataset with two complete months to enable the report, bundle and contributions exports. The quality
          CSV stays available.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <a
          aria-disabled={!comparison || undefined}
          tabIndex={comparison ? undefined : -1}
          onClick={(e) => {
            if (!comparison) e.preventDefault();
          }}
          className={`inline-flex h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-surface ${!comparison ? "pointer-events-none opacity-50" : ""}`}
          href={`/api/export/report.md${params}`}
        >
          Markdown report
        </a>
        <a
          aria-disabled={!comparison || undefined}
          tabIndex={comparison ? undefined : -1}
          onClick={(e) => {
            if (!comparison) e.preventDefault();
          }}
          className={`inline-flex h-11 items-center rounded-md border border-line bg-surface px-4 text-sm font-medium ${!comparison ? "pointer-events-none opacity-50" : ""}`}
          href={`/api/export/bundle${params}`}
        >
          JSON bundle
        </a>
        <a
          aria-disabled={!comparison || undefined}
          tabIndex={comparison ? undefined : -1}
          onClick={(e) => {
            if (!comparison) e.preventDefault();
          }}
          className={`inline-flex h-11 items-center rounded-md border border-line bg-surface px-4 text-sm font-medium ${!comparison ? "pointer-events-none opacity-50" : ""}`}
          href={`/api/export/analysis.csv${params}`}
        >
          Contributions CSV
        </a>
        <a className="inline-flex h-11 items-center rounded-md border border-line bg-surface px-4 text-sm font-medium" href="/api/export/quality">
          Quality CSV
        </a>
      </div>
      <div className="rounded-md bg-bg p-4 text-xs text-muted">
        <p className="font-medium text-ink">What each export contains</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Markdown report: active filters, headline metrics, symmetric decomposition, category and state tables, payment reconciliation (or a missing-payments notice), quality issues and metric definitions.</li>
          <li>JSON bundle: the full analysis payload plus the quality report and import history.</li>
          <li>Contributions CSV: one row per category and state with baseline, current, delta and share of the change.</li>
          <li>Quality CSV: every recorded issue with severity and count.</li>
        </ul>
      </div>
    </Panel>
  );
}
