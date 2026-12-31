import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarRange,
  ChartSpline,
  CircleDollarSign,
  Database,
  Loader2,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Truck,
} from "lucide-react";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import {
  money,
  pct,
  runAnalysis,
  signedMoney,
  type Analysis,
  type Comparison,
} from "@/lib/revenue/api";
import { compactMoneyAxisTick } from "./charts";
import {
  ContributionSlicerCard,
  DASHBOARD_CHART_COLORS,
  DashboardMetricTrendCard,
  DashboardRevenueChart,
} from "./dashboard-charts";
import { DashboardHeaderArt } from "./dashboard-header-art";
import { DashboardKpiCard, DashboardKpiSkeletons } from "./dashboard-kpis";
import { useRevenueWorkspace } from "./workspace-context";

type SliceResult = {
  key: string;
  analysis: Analysis | null;
  error: string | null;
};

function message(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function directionOf(value: number): "up" | "down" | "flat" {
  return value > 0 ? "up" : value < 0 ? "down" : "flat";
}

function toneOf(value: number): "up" | "down" | undefined {
  return value > 0 ? "up" : value < 0 ? "down" : undefined;
}

function deltaOrdersText(delta: number): string {
  return `${delta >= 0 ? "+" : "\u2212"}${Math.abs(delta).toLocaleString("en-US")} orders`;
}

function HeaderSelect({
  id,
  label,
  value,
  onChange,
  disabled,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-[10px] font-semibold tracking-[0.12em] text-muted uppercase">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className="h-10 w-full min-w-0 rounded-lg border border-line bg-surface-soft px-3 text-sm font-medium text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/10 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {children}
      </select>
    </div>
  );
}

function DashboardLoadingSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <DashboardKpiSkeletons />
      <div className="card-surface flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-2">
            <div className="skeleton-shimmer h-5 w-48 rounded-full" />
            <div className="skeleton-shimmer h-3 w-80 max-w-full rounded-full" />
          </div>
          <div className="skeleton-shimmer h-6 w-28 rounded-full" />
        </div>
        <div className="flex flex-col gap-4 lg:flex-row">
          <div className="skeleton-shimmer h-40 w-full rounded-xl lg:h-auto lg:w-[172px] 2xl:w-[184px]" />
          <div className="skeleton-shimmer h-[300px] min-w-0 flex-1 rounded-xl sm:h-[360px]" />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="card-surface flex flex-col gap-4 p-5">
            <div className="skeleton-shimmer h-5 w-36 rounded-full" />
            <div className="skeleton-shimmer h-3 w-4/5 rounded-full" />
            <div className="skeleton-shimmer h-52 w-full rounded-xl sm:h-56" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {Array.from({ length: 2 }).map((_, index) => (
          <div key={index} className="card-surface flex flex-col gap-4 p-5">
            <div className="skeleton-shimmer h-5 w-52 rounded-full" />
            <div className="skeleton-shimmer h-3 w-4/5 rounded-full" />
            <div className="flex flex-col gap-4 lg:flex-row">
              <div className="skeleton-shimmer h-36 w-full rounded-xl lg:h-auto lg:w-[172px] 2xl:w-[184px]" />
              <div className="skeleton-shimmer h-64 min-w-0 flex-1 rounded-xl sm:h-72" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function DashboardKpis({ comparison, months }: { comparison: Comparison; months: Analysis["months"] }) {
  const c = comparison;
  const sparkline = months.slice(-12).map((month) => month.gmv);
  return (
    <section aria-label="Revenue Intelligence KPIs" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <DashboardKpiCard
        index={0}
        variant="hero"
        icon={CircleDollarSign}
        label="Merchandise GMV"
        value={money(c.current_gmv)}
        hint={`${c.current_month} · freight excluded`}
        sparkline={sparkline}
        className="sm:col-span-2 xl:col-span-1"
      />
      <DashboardKpiCard
        index={1}
        icon={ChartSpline}
        label="GMV change"
        value={signedMoney(c.delta_gmv)}
        trend={{ value: pct(c.delta_pct), direction: directionOf(c.delta_gmv) }}
        hint={`vs ${c.baseline_month}`}
        tone={toneOf(c.delta_gmv)}
      />
      <DashboardKpiCard
        index={2}
        icon={ShoppingBag}
        label="Total orders"
        value={c.current_orders.toLocaleString("en-US")}
        trend={{ value: deltaOrdersText(c.delta_orders), direction: directionOf(c.delta_orders) }}
        hint={`vs ${c.baseline_month}`}
      />
      <DashboardKpiCard
        index={3}
        icon={ReceiptText}
        label="Average order value"
        value={money(c.current_aov)}
        trend={{ value: signedMoney(c.delta_aov), direction: directionOf(c.delta_aov) }}
        hint={`vs ${c.baseline_month}`}
        tone={toneOf(c.delta_aov)}
      />
      <DashboardKpiCard
        index={4}
        icon={Truck}
        label="Shipping"
        badge="Reported separately"
        value={money(c.current_shipping)}
        trend={{ value: signedMoney(c.delta_shipping), direction: directionOf(c.delta_shipping) }}
        hint={`vs ${c.baseline_month}`}
        accent="sand"
        tone={toneOf(c.delta_shipping)}
      />
    </section>
  );
}

function darkEffectTone(value: number): string {
  return value < 0 ? "text-[#ffb4a8]" : value > 0 ? "text-[#8fe0ce]" : "text-white";
}

function ChangeDecomposition({ comparison }: { comparison: Comparison }) {
  const c = comparison;
  const tiles = [
    {
      label: "Volume effect (orders)",
      value: c.volume_effect,
      formula: "(N1 − N0) × (A0 + A1) / 2",
    },
    {
      label: "Ticket effect (AOV)",
      value: c.ticket_effect,
      formula: "(A1 − A0) × (N0 + N1) / 2",
    },
    {
      label: "Total GMV change",
      value: c.delta_gmv,
      formula: `${c.baseline_month} → ${c.current_month}`,
    },
  ];
  return (
    <section
      aria-label="GMV change decomposition"
      className="dashboard-decomp dashboard-enter relative min-w-0 overflow-hidden rounded-2xl border border-white/10 p-5 text-white sm:p-6"
      style={{ animationDelay: "520ms" }}
    >
      <div className="relative z-10 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow flex items-center gap-2 text-[#8fe0ce]">
            <span className="h-px w-4 bg-[#8fe0ce]/50" />
            Accounting bridge
          </p>
          <h2 className="mt-1.5 text-[1.45rem] leading-tight text-white sm:text-[1.6rem]">Change decomposition</h2>
          <p className="mt-1 max-w-3xl text-[13px] leading-5 text-white/60">
            Accounting split of the shared-period GMV change into order-volume and average-order-value effects. It is an
            identity, not a causal finding.
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-[0.08em] uppercase ${
            c.reconciles
              ? "border-[#8fe0ce]/30 bg-[#8fe0ce]/10 text-[#a7ead9]"
              : "border-[#ffb4a8]/30 bg-[#ffb4a8]/10 text-[#ffd0c7]"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${c.reconciles ? "bg-[#8fe0ce]" : "bg-[#ffb4a8]"}`}
          />
          {c.reconciles ? "Reconciles" : "Does not reconcile"}
        </span>
      </div>
      <div className="relative z-10 mt-5 grid gap-3 sm:grid-cols-3">
        {tiles.map((tile) => (
          <div
            key={tile.label}
            className="rounded-xl border border-white/10 bg-white/[0.045] p-4 transition-colors duration-300 hover:border-white/20 hover:bg-white/[0.07]"
          >
            <p className="text-[10px] font-semibold tracking-[0.1em] text-white/55 uppercase">{tile.label}</p>
            <p
              className={`tabular mt-1.5 text-2xl font-semibold tracking-[-0.03em] ${darkEffectTone(tile.value)}`}
            >
              {signedMoney(tile.value)}
            </p>
            <p className="mt-1 text-[11px] text-white/45">{tile.formula}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function DashboardExperience({ cameFromWorkspace }: { cameFromWorkspace: boolean }) {
  const workspace = useRevenueWorkspace();
  const navigate = useNavigate();
  const router = useRouter();
  const reducedMotion = useReducedMotion();

  const initialPinned = workspace.monthsPinned && workspace.baseline !== null && workspace.current !== null;
  const [requestedBaseline, setRequestedBaseline] = useState<string | null>(
    initialPinned ? workspace.baseline : null,
  );
  const [requestedCurrent, setRequestedCurrent] = useState<string | null>(
    initialPinned ? workspace.current : null,
  );
  const [status, setStatus] = useState(workspace.status);
  const [categorySlicer, setCategorySlicer] = useState("all");
  const [stateSlicer, setStateSlicer] = useState("all");
  const [baseAnalysis, setBaseAnalysis] = useState<Analysis | null>(null);
  const [baseLoading, setBaseLoading] = useState(true);
  const [baseError, setBaseError] = useState<string | null>(null);
  const [categoryResult, setCategoryResult] = useState<SliceResult | null>(null);
  const [regionResult, setRegionResult] = useState<SliceResult | null>(null);
  const [baseRetryNonce, setBaseRetryNonce] = useState(0);
  const [categoryRetryNonce, setCategoryRetryNonce] = useState(0);
  const [regionRetryNonce, setRegionRetryNonce] = useState(0);
  const baseSeq = useRef(0);
  const categorySeq = useRef(0);
  const regionSeq = useRef(0);

  const workspaceFailed = !workspace.booting && workspace.analysis === null && Boolean(workspace.error);
  const canLoad = !workspace.booting && !workspaceFailed;

  useEffect(() => {
    const seq = ++baseSeq.current;
    if (!canLoad) {
      if (workspaceFailed) setBaseLoading(false);
      return;
    }
    setBaseLoading(true);
    setBaseError(null);
    runAnalysis({
      baseline_month: requestedBaseline,
      current_month: requestedCurrent,
      statuses: [status],
      category: "all",
      state: "all",
    })
      .then((result) => {
        if (seq !== baseSeq.current) return;
        setBaseAnalysis(result);
        setBaseError(null);
      })
      .catch((err) => {
        if (seq !== baseSeq.current) return;
        setBaseAnalysis(null);
        setBaseError(message(err, "The dashboard analysis could not be loaded."));
      })
      .finally(() => {
        if (seq === baseSeq.current) setBaseLoading(false);
      });
  }, [canLoad, workspaceFailed, requestedBaseline, requestedCurrent, status, baseRetryNonce]);

  const baseComparison = baseAnalysis?.comparison ?? null;
  const resolvedBaseline = baseComparison?.baseline_month ?? requestedBaseline;
  const resolvedCurrent = baseComparison?.current_month ?? requestedCurrent;
  const completeMonths = baseAnalysis?.complete_months ?? workspace.analysis?.complete_months ?? [];
  const filterOptions = baseAnalysis?.filter_options ??
    workspace.analysis?.filter_options ?? { categories: [], states: [], statuses: ["delivered"] };
  const statusOptions = filterOptions.statuses.length ? filterOptions.statuses : ["delivered"];
  const hasMonthPair = completeMonths.length >= 2;
  const monthsSelectable = hasMonthPair && !baseError;
  const periodIsPinned = requestedBaseline !== null || requestedCurrent !== null;

  const selectBaselineValue =
    requestedBaseline ??
    baseComparison?.baseline_month ??
    (baseLoading ? workspace.baseline : null) ??
    "";
  const selectCurrentValue =
    requestedCurrent ??
    baseComparison?.current_month ??
    (baseLoading ? workspace.current : null) ??
    "";
  const baselineOptions =
    selectBaselineValue && !completeMonths.includes(selectBaselineValue)
      ? [selectBaselineValue, ...completeMonths]
      : completeMonths;
  const currentOptions =
    selectCurrentValue && !completeMonths.includes(selectCurrentValue)
      ? [selectCurrentValue, ...completeMonths]
      : completeMonths;

  // Local category/state requests only run against a resolved base comparison,
  // and always send that exact shared period so the backend cannot auto-resolve
  // a different month pair for the local slice.
  const sharedBaseline = baseComparison?.baseline_month ?? null;
  const sharedCurrent = baseComparison?.current_month ?? null;
  const periodKey = sharedBaseline && sharedCurrent ? `${sharedBaseline}|${sharedCurrent}` : "";
  const categoryKey = periodKey ? `${periodKey}|${status}|${categorySlicer}` : "";
  const regionKey = periodKey ? `${periodKey}|${status}|${stateSlicer}` : "";

  useEffect(() => {
    const seq = ++categorySeq.current;
    if (
      !canLoad ||
      baseLoading ||
      Boolean(baseError) ||
      !sharedBaseline ||
      !sharedCurrent ||
      categorySlicer === "all"
    ) {
      return;
    }
    const key = `${sharedBaseline}|${sharedCurrent}|${status}|${categorySlicer}`;
    runAnalysis({
      baseline_month: sharedBaseline,
      current_month: sharedCurrent,
      statuses: [status],
      category: categorySlicer,
      state: "all",
    })
      .then((result) => {
        if (seq !== categorySeq.current) return;
        const comparison = result.comparison;
        if (!comparison) {
          throw new Error(result.error ?? "No category contribution is available for this selection.");
        }
        if (
          comparison.baseline_month !== sharedBaseline ||
          comparison.current_month !== sharedCurrent
        ) {
          throw new Error("The selected category does not cover the active reporting period.");
        }
        setCategoryResult({ key, analysis: result, error: null });
      })
      .catch((err) => {
        if (seq !== categorySeq.current) return;
        setCategoryResult({
          key,
          analysis: null,
          error: message(err, "Could not load category contribution."),
        });
      });
  }, [
    canLoad,
    baseLoading,
    baseError,
    sharedBaseline,
    sharedCurrent,
    status,
    categorySlicer,
    categoryRetryNonce,
  ]);

  useEffect(() => {
    const seq = ++regionSeq.current;
    if (
      !canLoad ||
      baseLoading ||
      Boolean(baseError) ||
      !sharedBaseline ||
      !sharedCurrent ||
      stateSlicer === "all"
    ) {
      return;
    }
    const key = `${sharedBaseline}|${sharedCurrent}|${status}|${stateSlicer}`;
    runAnalysis({
      baseline_month: sharedBaseline,
      current_month: sharedCurrent,
      statuses: [status],
      category: "all",
      state: stateSlicer,
    })
      .then((result) => {
        if (seq !== regionSeq.current) return;
        const comparison = result.comparison;
        if (!comparison) {
          throw new Error(result.error ?? "No state contribution is available for this selection.");
        }
        if (
          comparison.baseline_month !== sharedBaseline ||
          comparison.current_month !== sharedCurrent
        ) {
          throw new Error("The selected state does not cover the active reporting period.");
        }
        setRegionResult({ key, analysis: result, error: null });
      })
      .catch((err) => {
        if (seq !== regionSeq.current) return;
        setRegionResult({
          key,
          analysis: null,
          error: message(err, "Could not load state contribution."),
        });
      });
  }, [
    canLoad,
    baseLoading,
    baseError,
    sharedBaseline,
    sharedCurrent,
    status,
    stateSlicer,
    regionRetryNonce,
  ]);

  const categoryMatch =
    categorySlicer !== "all" && categoryKey && categoryResult?.key === categoryKey
      ? categoryResult
      : null;
  const regionMatch =
    stateSlicer !== "all" && regionKey && regionResult?.key === regionKey ? regionResult : null;
  const categoryRows =
    categorySlicer === "all"
      ? (baseComparison?.categories ?? [])
      : (categoryMatch?.analysis?.comparison?.categories ?? []);
  const regionRows =
    stateSlicer === "all"
      ? (baseComparison?.regions ?? [])
      : (regionMatch?.analysis?.comparison?.regions ?? []);
  const categoryLoading =
    Boolean(sharedBaseline && sharedCurrent) &&
    categorySlicer !== "all" &&
    !baseLoading &&
    !baseError &&
    !categoryMatch;
  const regionLoading =
    Boolean(sharedBaseline && sharedCurrent) &&
    stateSlicer !== "all" &&
    !baseLoading &&
    !baseError &&
    !regionMatch;
  const categoryError = categoryMatch?.error ?? null;
  const regionError = regionMatch?.error ?? null;

  function handleBaselineChange(value: string) {
    if (!value || baseLoading) return;
    const nextCurrent = resolvedCurrent ?? completeMonths.find((month) => month !== value) ?? null;
    if (!nextCurrent || value === nextCurrent) return;
    setRequestedBaseline(value);
    setRequestedCurrent(nextCurrent);
  }

  function handleCurrentChange(value: string) {
    if (!value || baseLoading) return;
    const nextBaseline = resolvedBaseline ?? completeMonths.find((month) => month !== value) ?? null;
    if (!nextBaseline || value === nextBaseline) return;
    setRequestedCurrent(value);
    setRequestedBaseline(nextBaseline);
  }

  function handleLatestPeriod() {
    if (baseLoading) return;
    setRequestedBaseline(null);
    setRequestedCurrent(null);
  }

  function handleBack() {
    if (cameFromWorkspace && router.history.canGoBack()) {
      router.history.back();
      return;
    }
    void navigate({ to: "/", replace: true });
  }

  const datasetLabel = baseAnalysis?.label ?? workspace.analysis?.label ?? "NO DATA";
  const synthetic = baseAnalysis?.synthetic ?? workspace.analysis?.synthetic ?? false;
  const periodText =
    resolvedBaseline && resolvedCurrent
      ? `${resolvedBaseline} → ${resolvedCurrent}`
      : "No complete period";
  const errorMessage = workspaceFailed ? (workspace.error ?? "The dataset could not be loaded.") : baseError;
  const showSkeleton = !errorMessage && (workspace.booting || baseLoading);
  const showNoComparison = !errorMessage && !baseLoading && baseAnalysis !== null && !baseComparison;
  const showDashboard = !errorMessage && !baseLoading && Boolean(baseAnalysis && baseComparison);

  return (
    <div className="min-h-dvh bg-bg">
      <header className="dashboard-header-surface relative overflow-hidden text-white">
        <DashboardHeaderArt />

        <div className="relative z-10 mx-auto flex w-full max-w-[1560px] flex-col gap-5 px-4 py-5 sm:px-6 lg:px-10 lg:py-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="dashboard-enter flex min-w-0 items-start gap-3.5">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#b4efe1] via-[#8fe0ce] to-[#62c2ad] text-sidebar shadow-[0_14px_34px_-16px_rgba(143,224,206,0.9)] ring-1 ring-white/25">
                <ChartSpline className="h-5 w-5" strokeWidth={2.1} />
              </span>
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-[10px] font-semibold tracking-[0.2em] text-[#8fe0ce] uppercase">
                  <span className="h-px w-5 bg-[#8fe0ce]/50" />
                  Ledgerline
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <h1 className="text-[2rem] leading-[1.05] text-white sm:text-[2.4rem] lg:text-[2.6rem]">
                    Revenue Intelligence
                  </h1>
                  <span className="rounded-full border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[10px] font-semibold tracking-[0.12em] text-white/70 uppercase">
                    Dashboard
                  </span>
                </div>
                <p className="mt-2.5 max-w-2xl text-sm leading-6 text-white/60">
                  A dedicated view of performance, trends and contribution for the active reporting period.
                </p>
              </div>
            </div>

            <div
              className="dashboard-enter flex flex-wrap items-center gap-2"
              style={{ animationDelay: "90ms" }}
            >
              <span
                className="inline-flex max-w-[240px] items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[11px] font-semibold text-white/80 backdrop-blur-sm"
                title={datasetLabel}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    datasetLabel === "NO DATA" ? "bg-white/30" : "bg-[#8fe0ce]"
                  } ${baseLoading ? "animate-soft-pulse" : ""}`}
                />
                <span className="truncate">{datasetLabel}</span>
              </span>
              {synthetic ? (
                <span className="rounded-full border border-[#f3c98b]/25 bg-[#f3c98b]/10 px-2.5 py-1.5 text-[10px] font-semibold text-[#f3c98b]">
                  Synthetic demo data — not real customers
                </span>
              ) : null}
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/15 bg-white/[0.06] px-3.5 text-sm font-semibold text-white transition duration-200 hover:border-white/25 hover:bg-white/[0.12] active:scale-[0.98]"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to Workspace
              </button>
            </div>
          </div>

          <section
            aria-label="Shared reporting controls"
            className="dashboard-controls dashboard-enter rounded-2xl border border-white/10 bg-surface p-3.5 text-ink shadow-float sm:p-4"
            style={{ animationDelay: "150ms" }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 pb-3">
              <div className="flex items-center gap-2 text-[10px] font-semibold tracking-[0.14em] text-muted uppercase">
                <CalendarRange className="h-3.5 w-3.5 text-accent" />
                Shared reporting period
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  role="status"
                  className="inline-flex items-center gap-1.5 rounded-full border border-accent/20 bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent-strong"
                >
                  {baseLoading ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                  )}
                  {baseLoading ? "Updating reporting period…" : `Active ${periodText}`}
                </span>
                <span className="rounded-full bg-bg px-2.5 py-1 text-[11px] font-semibold text-muted">
                  {periodIsPinned ? "Custom" : "Latest complete"}
                </span>
                <button
                  type="button"
                  onClick={handleLatestPeriod}
                  disabled={!periodIsPinned || baseLoading || !hasMonthPair}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-ink transition hover:border-line-strong hover:bg-surface-soft disabled:cursor-default disabled:opacity-40"
                  title="Reset to the latest two complete months"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Use latest
                </button>
              </div>
            </div>

            <div className="grid gap-3 pt-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,0.72fr)] xl:items-end">
              <HeaderSelect
                id="dashboard-baseline-month"
                label="Baseline month"
                value={selectBaselineValue}
                onChange={handleBaselineChange}
                disabled={!monthsSelectable || baseLoading}
              >
                {selectBaselineValue === "" ? (
                  <option value="">{hasMonthPair ? "Select baseline month" : "No complete months"}</option>
                ) : null}
                {baselineOptions.map((month) => (
                  <option key={month} value={month} disabled={month === selectCurrentValue}>
                    {month}
                  </option>
                ))}
              </HeaderSelect>

              <div className="hidden items-end justify-center pb-2.5 text-muted md:flex">
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </div>

              <HeaderSelect
                id="dashboard-comparison-month"
                label="Comparison month"
                value={selectCurrentValue}
                onChange={handleCurrentChange}
                disabled={!monthsSelectable || baseLoading}
              >
                {selectCurrentValue === "" ? (
                  <option value="">{hasMonthPair ? "Select comparison month" : "No complete months"}</option>
                ) : null}
                {currentOptions.map((month) => (
                  <option key={month} value={month} disabled={month === selectBaselineValue}>
                    {month}
                  </option>
                ))}
              </HeaderSelect>

              <div className="hidden h-10 w-px self-end bg-line xl:block" />

              <div className="md:col-span-3 xl:col-span-1">
                <HeaderSelect
                  id="dashboard-order-status"
                  label="Order status"
                  value={status}
                  onChange={setStatus}
                  disabled={baseLoading || workspace.booting}
                >
                  {statusOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </HeaderSelect>
              </div>
            </div>
          </section>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1560px] flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        {showSkeleton ? (
          <>
            <p role="status" className="sr-only">
              Loading the Revenue Intelligence dashboard…
            </p>
            <DashboardLoadingSkeleton />
          </>
        ) : null}

        {errorMessage ? (
          <section
            role="alert"
            className="card-surface flex flex-wrap items-center justify-between gap-4 p-6 text-sm text-down"
          >
            <span className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {errorMessage}
            </span>
            <button
              type="button"
              onClick={() => {
                if (workspaceFailed) {
                  void workspace.reloadDataset();
                } else {
                  setBaseRetryNonce((value) => value + 1);
                }
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-down/20 bg-surface px-3 text-xs font-semibold text-down transition hover:bg-down-soft"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </section>
        ) : null}

        {showNoComparison && baseAnalysis ? (
          <section className="card-surface flex items-start gap-3 p-6 text-sm leading-6 text-muted">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
            <div>
              <h2 className="text-lg text-ink">No comparison available</h2>
              <p className="mt-1">
                {baseAnalysis.error ??
                  "Not enough complete months are available for the current reporting scope. The header controls still reflect the loaded dataset."}
              </p>
            </div>
          </section>
        ) : null}

        {showDashboard && baseAnalysis && baseComparison ? (
          <>
            <DashboardKpis comparison={baseComparison} months={baseAnalysis.months} />

            <DashboardRevenueChart
              months={baseAnalysis.months}
              baselineMonth={baseComparison.baseline_month}
              currentMonth={baseComparison.current_month}
              reducedMotion={reducedMotion}
            />

            <section aria-label="Supporting monthly trends" className="flex flex-col gap-4">
              <div
                className="dashboard-enter flex flex-wrap items-end justify-between gap-3"
                style={{ animationDelay: "340ms" }}
              >
                <div>
                  <p className="eyebrow flex items-center gap-2 text-accent">
                    <span className="h-px w-4 bg-accent/50" />
                    Supporting trends
                  </p>
                  <h2 className="mt-1.5 text-[1.65rem] leading-tight text-ink sm:text-[1.85rem]">
                    How the period moved
                  </h2>
                </div>
                <p className="max-w-xl text-xs leading-5 text-muted">
                  Orders, average order value and shipping use the same shared reporting period and order status as the
                  headline KPIs.
                </p>
              </div>
              <div className="grid gap-4 lg:grid-cols-3">
                <DashboardMetricTrendCard
                  index={0}
                  reducedMotion={reducedMotion}
                  title="Monthly orders"
                  hint="Monthly distinct orders for the shared scope. Incomplete calendar months remain visible but are never compared."
                  months={baseAnalysis.months}
                  dataKey="orders"
                  valueLabel="Orders"
                  formatValue={(value) => Math.round(value).toLocaleString("en-US")}
                  yTickFormatter={(value) => Number(value).toLocaleString("en-US")}
                  color={DASHBOARD_CHART_COLORS.accent}
                />
                <DashboardMetricTrendCard
                  index={1}
                  reducedMotion={reducedMotion}
                  title="Monthly AOV"
                  hint="Monthly average order value (GMV ÷ orders) returned by the API for the shared scope."
                  months={baseAnalysis.months}
                  dataKey="aov"
                  valueLabel="AOV"
                  formatValue={money}
                  yTickFormatter={compactMoneyAxisTick}
                  color={DASHBOARD_CHART_COLORS.sand}
                />
                <DashboardMetricTrendCard
                  index={2}
                  reducedMotion={reducedMotion}
                  title="Monthly shipping"
                  hint="Monthly freight on the same line items, reported separately from merchandise GMV."
                  months={baseAnalysis.months}
                  dataKey="shipping"
                  valueLabel="Shipping"
                  formatValue={money}
                  yTickFormatter={compactMoneyAxisTick}
                  color={DASHBOARD_CHART_COLORS.slate}
                />
              </div>
            </section>

            <section aria-label="Contribution analysis" className="flex flex-col gap-4">
              <div
                className="dashboard-enter flex flex-wrap items-end justify-between gap-3"
                style={{ animationDelay: "400ms" }}
              >
                <div>
                  <p className="eyebrow flex items-center gap-2 text-accent">
                    <span className="h-px w-4 bg-accent/50" />
                    Contribution
                  </p>
                  <h2 className="mt-1.5 text-[1.65rem] leading-tight text-ink sm:text-[1.85rem]">
                    Where current GMV sits
                  </h2>
                </div>
                <p className="max-w-xl text-xs leading-5 text-muted">
                  Category and state slicers are local to their own chart. Selecting a slice asks the API for that
                  slice only, while the shared period and every other visualization stay unchanged.
                </p>
              </div>
              <div className="grid gap-4 xl:grid-cols-2">
                <ContributionSlicerCard
                  index={0}
                  reducedMotion={reducedMotion}
                  title="Category GMV contribution"
                  hint="Current-month GMV by category for the shared period. Use the left slicer to inspect one category or rank the largest slices."
                  filterLabel="Category"
                  allLabel="All categories"
                  filterId="dashboard-category-slicer"
                  options={filterOptions.categories}
                  selected={categorySlicer}
                  onSelectedChange={setCategorySlicer}
                  rows={categoryRows}
                  baselineMonth={baseComparison.baseline_month}
                  currentMonth={baseComparison.current_month}
                  accentColor={DASHBOARD_CHART_COLORS.accent}
                  loading={categoryLoading}
                  error={categoryError}
                  emptyText="No category contribution data is available for this comparison."
                  onRetry={() => setCategoryRetryNonce((value) => value + 1)}
                />
                <ContributionSlicerCard
                  index={1}
                  reducedMotion={reducedMotion}
                  title="State GMV contribution"
                  hint="Current-month GMV by customer state for the shared period. Use the left slicer to inspect one state or rank the largest slices."
                  filterLabel="State"
                  allLabel="All states"
                  filterId="dashboard-state-slicer"
                  options={filterOptions.states}
                  selected={stateSlicer}
                  onSelectedChange={setStateSlicer}
                  rows={regionRows}
                  baselineMonth={baseComparison.baseline_month}
                  currentMonth={baseComparison.current_month}
                  accentColor={DASHBOARD_CHART_COLORS.sand}
                  loading={regionLoading}
                  error={regionError}
                  emptyText="No state contribution data is available for this comparison."
                  onRetry={() => setRegionRetryNonce((value) => value + 1)}
                />
              </div>
            </section>

            <ChangeDecomposition comparison={baseComparison} />

            <footer className="border-t border-line pt-4 text-xs leading-5 text-muted">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <p>
                  All figures are computed by the local Python API from DuckDB-stored order data. Shared period{" "}
                  {baseComparison.baseline_month} → {baseComparison.current_month}; order status {status}. Category and
                  state slicers are chart-local and request their own backend analysis. Freight is reported separately
                  from merchandise GMV.
                </p>
                <p className="shrink-0 text-[11px] text-muted/80">
                  Charts display API results only · no client-side metric calculations
                </p>
              </div>
            </footer>
          </>
        ) : null}

        {!showSkeleton && !errorMessage && !showNoComparison && !showDashboard ? (
          <p className="card-surface flex items-center gap-3 p-6 text-sm text-muted">
            <Database className="h-4 w-4 text-accent" />
            Waiting for the analytical dataset…
          </p>
        ) : null}
      </main>
    </div>
  );
}
