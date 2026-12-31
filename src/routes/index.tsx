import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, Loader2, Menu, RefreshCw, RotateCcw, SlidersHorizontal } from "lucide-react";
import { Sidebar, type WorkspaceTab } from "@/components/revenue/sidebar";
import {
  AnalystView,
  CategoriesView,
  ExportsView,
  Overview,
  QualityView,
  RegionsView,
  RevenueView,
} from "@/components/revenue/views";
import { useRevenueWorkspace } from "@/components/revenue/workspace-context";

export const Route = createFileRoute("/")({ component: Home });

const PAGE_META: Record<WorkspaceTab, { title: string; description: string }> = {
  overview: {
    title: "Overview",
    description:
      "Compare two complete months at a glance, with monthly merchandise GMV and shipping history from the active slice.",
  },
  revenue: {
    title: "Revenue",
    description: "See how order volume and average order value split the merchandise GMV change.",
  },
  categories: {
    title: "Categories",
    description: "Trace the GMV change across product categories using the API's contribution rows.",
  },
  regions: {
    title: "Regions",
    description: "Trace the GMV change across customer states, with unassigned orders kept in view.",
  },
  analyst: {
    title: "AI analyst",
    description: "Ask about the active comparison. Groq and rule-based modes are separate, labelled and user-initiated.",
  },
  quality: {
    title: "Data quality",
    description: "Inspect stored orders, validation exclusions, imported files and metric definitions.",
  },
  exports: {
    title: "Exports",
    description: "Download the same analysis and quality reports as Markdown, JSON bundles or CSV files.",
  },
};

export function Home() {
  const {
    tab,
    setTab,
    analysis,
    quality,
    imports,
    error,
    analystError,
    loading,
    booting,
    baseline,
    current,
    category,
    stateName,
    status,
    question,
    setQuestion,
    answer,
    asking,
    busy,
    groqConfigured,
    collapsed,
    toggleCollapsed,
    mobileOpen,
    setMobileOpen,
    monthsPinned,
    handleResetFilters,
    reloadDataset,
    handleBaselineChange,
    handleCurrentChange,
    handleCategoryChange,
    handleStateChange,
    handleStatusChange,
    askAi,
    askRule,
    handleUpload,
    handleLoadDemo,
    handleActivateImport,
  } = useRevenueWorkspace();

  const comparison = analysis?.comparison ?? null;
  const completeMonths = analysis?.complete_months ?? [];
  const hasMonthPair = completeMonths.length >= 2;
  const monthPlaceholder = hasMonthPair
    ? null
    : completeMonths.length === 1
      ? "Only one complete month"
      : "No complete months";
  const monthsSelectable = Boolean(analysis) && hasMonthPair;
  const resolvedBaseline = baseline ?? comparison?.baseline_month ?? null;
  const resolvedCurrent = current ?? comparison?.current_month ?? null;
  const activeFilterCount =
    (category !== "all" ? 1 : 0) +
    (stateName !== "all" ? 1 : 0) +
    (status !== "delivered" ? 1 : 0) +
    (monthsPinned ? 1 : 0);
  const hasCustomFilters = activeFilterCount > 0;
  const activeMeta = PAGE_META[tab];
  const periodChip = comparison
    ? `${comparison.baseline_month} → ${comparison.current_month}`
    : resolvedBaseline && resolvedCurrent
      ? `${resolvedBaseline} → ${resolvedCurrent}`
      : "Not available";
  const filterChips = [
    { label: "Period", value: periodChip, accent: Boolean(comparison) },
    { label: "Category", value: category === "all" ? "All categories" : category, accent: false },
    { label: "State", value: stateName === "all" ? "All states" : stateName, accent: false },
    { label: "Status", value: status, accent: false },
  ];

  return (
    <div className="min-h-screen bg-bg">
      <Sidebar
        tab={tab}
        onSelectTab={(next) => {
          setTab(next);
          setMobileOpen(false);
        }}
        collapsed={collapsed}
        onToggleCollapsed={toggleCollapsed}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        analysis={analysis}
        baseline={baseline}
        current={current}
        category={category}
        stateName={stateName}
        status={status}
        completeMonths={completeMonths}
        monthsSelectable={monthsSelectable}
        monthPlaceholder={monthPlaceholder}
        activeFilterCount={activeFilterCount}
        hasCustomFilters={hasCustomFilters}
        loading={loading}
        onBaselineChange={handleBaselineChange}
        onCurrentChange={handleCurrentChange}
        onCategoryChange={handleCategoryChange}
        onStateChange={handleStateChange}
        onStatusChange={handleStatusChange}
        onReset={handleResetFilters}
      />

      <div
        className={`min-h-screen min-w-0 transition-[padding] duration-300 ease-out ${
          collapsed ? "lg:pl-[76px]" : "lg:pl-[272px]"
        }`}
      >
        <div className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-bg/90 px-4 backdrop-blur lg:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              aria-label="Open navigation"
              aria-controls="app-sidebar"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink shadow-card transition hover:bg-surface-soft"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>
            <div className="min-w-0">
              <p className="text-[9px] font-semibold tracking-[0.18em] text-accent uppercase">Ledgerline</p>
              <p className="truncate text-sm leading-tight font-semibold text-ink">Revenue Drop Investigator</p>
            </div>
          </div>
          <span className="max-w-[130px] shrink-0 truncate rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-semibold text-muted shadow-card">
            {analysis?.label ?? "NO DATA"}
          </span>
        </div>

        <main className="mx-auto flex w-full max-w-[1540px] min-w-0 flex-col gap-5 px-4 py-5 sm:px-6 lg:px-8 lg:py-8">
          <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold tracking-[0.14em] text-muted uppercase">
                <span className="text-accent">Revenue intelligence</span>
                <span className="text-line-strong">/</span>
                <span>{activeMeta.title}</span>
              </div>
              <h1 className="mt-2 text-3xl leading-tight text-ink sm:text-4xl">{activeMeta.title}</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">{activeMeta.description}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[11px] font-semibold tracking-wide text-ink shadow-card">
                <span className={`h-1.5 w-1.5 rounded-full ${analysis ? "bg-up" : "bg-line-strong"}`} />
                {analysis?.label ?? "NO DATA"}
              </span>
              {analysis?.synthetic ? (
                <span className="rounded-full bg-accent-soft px-3 py-1.5 text-[11px] font-semibold tracking-wide text-accent uppercase">
                  Synthetic demo data — not real customers
                </span>
              ) : null}
              {loading ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[11px] font-medium text-muted shadow-card"
                >
                  <Loader2 className="h-3 w-3 animate-spin text-accent" />
                  Updating…
                </span>
              ) : null}
            </div>
          </header>

          <section
            aria-label="Active filters"
            className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-card sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">
                <SlidersHorizontal className="h-3.5 w-3.5 text-accent" />
                Active slice
              </span>
              {filterChips.map((chip) => (
                <span
                  key={chip.label}
                  className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] ${
                    chip.accent
                      ? "border-accent/20 bg-accent-soft text-accent-strong"
                      : "border-line bg-surface-soft text-ink"
                  }`}
                >
                  <span className="text-muted">{chip.label}:</span>
                  <span className="max-w-[160px] truncate font-semibold sm:max-w-[240px]">{chip.value}</span>
                </span>
              ))}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {monthsPinned ? (
                <span className="rounded-full bg-warn-soft px-2.5 py-1 text-[11px] font-semibold text-warn">
                  Custom months
                </span>
              ) : (
                <span className="rounded-full bg-bg px-2.5 py-1 text-[11px] font-semibold text-muted">Auto months</span>
              )}
              <button
                type="button"
                onClick={handleResetFilters}
                disabled={!hasCustomFilters}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-line-strong hover:bg-surface-soft disabled:cursor-default disabled:opacity-40 sm:h-8 sm:px-2.5"
                title="Reset all global filters"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset filters
              </button>
            </div>
          </section>

          {error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-down/20 bg-down-soft p-4 text-sm text-down"
            >
              <span className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {error}
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg border border-down/20 bg-surface px-3 py-1.5 text-xs font-semibold text-down transition hover:bg-down-soft"
                onClick={() => void reloadDataset()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          ) : null}

          {booting || (loading && !analysis) ? (
            <div
              role="status"
              className="card-surface flex items-center gap-3 p-6 text-sm text-muted"
            >
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              Loading the analytical dataset…
            </div>
          ) : null}

          {!loading && analysis && !comparison ? (
            <p className="rounded-xl border border-line bg-surface p-4 text-sm leading-6 text-muted">
              {analysis.error ?? "Not enough complete months to compare."}
            </p>
          ) : null}

          <div key={tab} className="animate-tab-in min-w-0">
            {comparison && tab === "overview" ? <Overview analysis={analysis!} /> : null}
            {comparison && tab === "revenue" ? (
              <RevenueView comparison={comparison} months={analysis!.months} />
            ) : null}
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
                error={analystError}
                category={category}
                stateName={stateName}
                status={status}
                onAskAi={askAi}
                onAskRule={askRule}
              />
            ) : null}
            {tab === "quality" ? (
              <QualityView
                quality={quality}
                imports={imports}
                analysis={analysis}
                busy={busy}
                onUpload={handleUpload}
                onDemo={handleLoadDemo}
                onActivate={handleActivateImport}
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
          </div>

          <footer className="mt-2 border-t border-line pt-4 text-xs leading-5 text-muted">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <p>
                All figures are computed by the local Python API from DuckDB-stored order data. Freight is reported
                separately from merchandise GMV. Contributions are accounting decompositions, not proof of cause.
              </p>
              <p className="shrink-0 text-[11px] text-muted/80">
                Charts display API results only · no client-side metric calculations
              </p>
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}
