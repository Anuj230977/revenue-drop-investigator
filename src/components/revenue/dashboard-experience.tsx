import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ChartSpline,
  ChevronDown,
  CircleDollarSign,
  Database,
  Gauge,
  Layers,
  Loader2,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Scale,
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
import type { TrendCoverage } from "@/lib/revenue/dashboard";
import { compactMoneyAxisTick } from "./charts";
import {
  ContributionSlicerCard,
  DASHBOARD_CHART_COLORS,
  DashboardMetricTrendCard,
  DashboardRevenueChart,
} from "./dashboard-charts";
import { DashboardHeaderArt } from "./dashboard-header-art";
import { DashboardKpiCard, DashboardKpiSkeletons } from "./dashboard-kpis";
import {
  DashboardAnchorRail,
  DashboardScrollProgress,
  Reveal,
  useInView,
  type DashboardAnchorSection,
} from "./dashboard-motion";
import { SegmentedControl } from "./ui";
import { useRevenueWorkspace } from "./workspace-context";

const DASHBOARD_SECTIONS: DashboardAnchorSection[] = [
  { id: "dashboard-kpis", label: "Overview", icon: Gauge },
  { id: "revenue-performance", label: "Revenue trend", icon: ChartSpline },
  { id: "supporting-trends", label: "Supporting trends", icon: Activity },
  { id: "contribution", label: "Contribution", icon: Layers },
  { id: "accounting-bridge", label: "Accounting bridge", icon: Scale },
];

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

function DisplaySelect({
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
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-[10px] font-semibold tracking-[0.1em] text-muted uppercase">
        {label}
      </label>
      <div className="relative min-w-0">
        <select
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          className="h-9 w-full min-w-0 appearance-none rounded-lg border border-line bg-surface pr-7 pl-2.5 text-xs font-medium text-ink outline-none transition hover:border-line-strong focus:border-accent focus:ring-2 focus:ring-accent/10 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {children}
        </select>
        <ChevronDown className="pointer-events-none absolute top-1/2 right-2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
      </div>
    </div>
  );
}

function DashboardDisplayPanel({
  coverage,
  onCoverageChange,
  baselineValue,
  currentValue,
  baselineOptions,
  currentOptions,
  onBaselineChange,
  onCurrentChange,
  status,
  statusOptions,
  onStatusChange,
  monthsSelectable,
  hasMonthPair,
  periodText,
  periodIsPinned,
  busy,
  statusDisabled,
  onUseLatest,
}: {
  coverage: TrendCoverage;
  onCoverageChange: (value: TrendCoverage) => void;
  baselineValue: string;
  currentValue: string;
  baselineOptions: string[];
  currentOptions: string[];
  onBaselineChange: (value: string) => void;
  onCurrentChange: (value: string) => void;
  status: string;
  statusOptions: string[];
  onStatusChange: (value: string) => void;
  monthsSelectable: boolean;
  hasMonthPair: boolean;
  periodText: string;
  periodIsPinned: boolean;
  busy: boolean;
  statusDisabled: boolean;
  onUseLatest: () => void;
}) {
  return (
    <>
      <div className="min-w-0">
        <p className="eyebrow text-muted">Display</p>
        <div className="mt-2">
          <SegmentedControl
            ariaLabel="Trend coverage for all four trend charts"
            value={coverage}
            onChange={onCoverageChange}
            options={[
              {
                value: "all",
                label: "All months",
                title:
                  "Full monthly history returned by the API, including months the dataset does not fully cover.",
              },
              {
                value: "complete",
                label: "Complete",
                title:
                  "Only calendar months fully covered by the dataset, from the first day through the last day.",
              },
            ]}
          />
        </div>
        <p className="mt-1.5 text-[10px] leading-4 text-muted">
          Trend coverage for Revenue performance, Monthly orders, Monthly AOV and Monthly shipping.
        </p>
      </div>

      <div className="h-px bg-line/80" aria-hidden="true" />

      <div role="group" aria-label="Shared reporting controls" className="flex min-w-0 flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <p className="eyebrow text-muted">Shared period</p>
          <span className="text-[10px] font-semibold text-muted">
            {periodIsPinned ? "Custom" : "Latest complete"}
          </span>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
          <DisplaySelect
            id="dashboard-baseline-month"
            label="Baseline month"
            value={baselineValue}
            onChange={onBaselineChange}
            disabled={!monthsSelectable || busy}
          >
            {baselineValue === "" ? (
              <option value="">{hasMonthPair ? "Select baseline month" : "No complete months"}</option>
            ) : null}
            {baselineOptions.map((month) => (
              <option key={month} value={month} disabled={month === currentValue}>
                {month}
              </option>
            ))}
          </DisplaySelect>

          <DisplaySelect
            id="dashboard-comparison-month"
            label="Comparison month"
            value={currentValue}
            onChange={onCurrentChange}
            disabled={!monthsSelectable || busy}
          >
            {currentValue === "" ? (
              <option value="">{hasMonthPair ? "Select comparison month" : "No complete months"}</option>
            ) : null}
            {currentOptions.map((month) => (
              <option key={month} value={month} disabled={month === baselineValue}>
                {month}
              </option>
            ))}
          </DisplaySelect>
        </div>

        <DisplaySelect
          id="dashboard-order-status"
          label="Order status"
          value={status}
          onChange={onStatusChange}
          disabled={statusDisabled}
        >
          {statusOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </DisplaySelect>

        <span
          role="status"
          title={`Active ${periodText}`}
          className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-lg border border-accent/20 bg-accent-soft px-2.5 py-1.5 text-[10.5px] font-semibold text-accent-strong"
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
          <span className="truncate">Active {periodText}</span>
        </span>

        <button
          type="button"
          onClick={onUseLatest}
          disabled={!periodIsPinned || !hasMonthPair || busy}
          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-ink transition hover:border-line-strong hover:bg-surface-soft disabled:cursor-default disabled:opacity-40"
          title="Reset to the latest two complete months"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Use latest
        </button>
      </div>
    </>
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
          <div className="skeleton-shimmer h-56 w-full rounded-xl lg:h-auto lg:w-[204px] xl:w-[216px]" />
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
    <section
      id="dashboard-kpis"
      aria-label="Revenue Intelligence KPIs"
      className="grid scroll-mt-4 gap-4 sm:grid-cols-2 xl:grid-cols-5"
    >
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

const BRIDGE_STEPS = [
  { number: "01", label: "Period", short: "Period" },
  { number: "02", label: "Volume effect", short: "Volume" },
  { number: "03", label: "Ticket effect", short: "Ticket" },
  { number: "04", label: "Reconcile", short: "Reconcile" },
] as const;

const BRIDGE_ACTIVE_COLUMNS: Record<number, number[]> = {
  0: [0, 3],
  1: [1],
  2: [2],
  3: [0, 1, 2, 3],
};

function ChangeDecomposition({
  comparison,
  reducedMotion,
}: {
  comparison: Comparison;
  reducedMotion: boolean;
}) {
  const c = comparison;
  const periodKey = `${c.baseline_month}|${c.current_month}|${c.reconciles ? "1" : "0"}|${c.delta_gmv}`;
  const { ref, inView } = useInView<HTMLElement>({
    once: true,
    rootMargin: "0px 0px -12% 0px",
    threshold: 0.2,
  });
  const [step, setStep] = useState(reducedMotion ? 3 : 0);
  const [playing, setPlaying] = useState(false);
  const [runId, setRunId] = useState(0);

  // Start the one-shot investigation sequence when the bridge scrolls into view.
  useEffect(() => {
    if (reducedMotion) {
      setPlaying(false);
      setStep(3);
      return;
    }
    if (!inView) return;
    setStep(0);
    setPlaying(true);
    setRunId((value) => value + 1);
  }, [inView, reducedMotion, periodKey]);

  // Advance one step at a time, then rest on the reconciliation step.
  useEffect(() => {
    if (!playing || reducedMotion) return;
    if (step >= BRIDGE_STEPS.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setStep((value) => Math.min(3, value + 1)), 900);
    return () => window.clearTimeout(timer);
  }, [playing, step, reducedMotion]);

  function selectStep(index: number) {
    setPlaying(false);
    setStep(index);
  }

  function replay() {
    setRunId((value) => value + 1);
    if (reducedMotion) {
      setStep(3);
      return;
    }
    setStep(0);
    setPlaying(true);
  }

  /*
   * Chart geometry only: the waterfall plots the API-returned identity
   * baseline_gmv + volume_effect + ticket_effect = current_gmv. No new business
   * metrics are derived here; every label uses an API field directly.
   */
  const baseline = c.baseline_gmv;
  const afterVolume = c.baseline_gmv + c.volume_effect;
  const afterTicket = c.baseline_gmv + c.volume_effect + c.ticket_effect;
  const current = c.current_gmv;
  const levels = [baseline, afterVolume, afterTicket, current];
  const lo = Math.min(...levels);
  const hi = Math.max(...levels);
  const span = hi - lo || Math.max(1, Math.abs(hi) * 0.1);
  const domainMax = hi + span * 0.22;
  const domainMin = lo - span * 0.22;

  const W = 560;
  const H = 236;
  const padL = 12;
  const padR = 12;
  const padT = 38;
  const padB = 50;
  const colW = (W - padL - padR) / 4;
  const plotH = H - padT - padB;
  const barW = 48;
  const y = (value: number) => padT + ((domainMax - value) / (domainMax - domainMin)) * plotH;
  const cx = (index: number) => padL + colW * index + colW / 2;

  function barRect(from: number, to: number) {
    const y1 = y(from);
    const y2 = y(to);
    const rawTop = Math.min(y1, y2);
    const rawHeight = Math.abs(y2 - y1);
    const height = Math.max(3, rawHeight);
    return {
      top: height === rawHeight ? rawTop : rawTop - (height - rawHeight) / 2,
      height,
      direction: to >= from ? "up" : "down",
    };
  }

  const baselineY = y(baseline);
  const currentY = y(current);
  const volumeBar = barRect(baseline, afterVolume);
  const ticketBar = barRect(afterVolume, afterTicket);
  const activeColumns = BRIDGE_ACTIVE_COLUMNS[step] ?? BRIDGE_ACTIVE_COLUMNS[3];
  const allActive = step === BRIDGE_STEPS.length - 1;
  const columnOpacity = (index: number) =>
    allActive || activeColumns.includes(index) ? 1 : 0.38;

  const details = [
    {
      label: BRIDGE_STEPS[0].label,
      value: `${c.baseline_month} → ${c.current_month}`,
      tone: "text-white",
      formula: `Baseline ${money(c.baseline_gmv)} · Comparison ${money(c.current_gmv)}`,
      note: "Shared reporting period chosen in the Display panel. Both months are complete calendar months for the same order scope and status.",
    },
    {
      label: BRIDGE_STEPS[1].label,
      value: signedMoney(c.volume_effect),
      tone: darkEffectTone(c.volume_effect),
      formula: "(N1 − N0) × (A0 + A1) / 2",
      note: "Order-volume effect valued at the midpoint average order value (N = orders, A = AOV returned by the API).",
    },
    {
      label: BRIDGE_STEPS[2].label,
      value: signedMoney(c.ticket_effect),
      tone: darkEffectTone(c.ticket_effect),
      formula: "(A1 − A0) × (N0 + N1) / 2",
      note: "Average-order-value effect at the midpoint order count. Negative means lower AOV reduced GMV; positive means higher AOV raised it.",
    },
    {
      label: BRIDGE_STEPS[3].label,
      value: signedMoney(c.delta_gmv),
      tone: darkEffectTone(c.delta_gmv),
      formula: `Volume effect ${signedMoney(c.volume_effect)} + ticket effect ${signedMoney(c.ticket_effect)} vs ΔGMV ${signedMoney(c.delta_gmv)}`,
      note: c.reconciles
        ? "The API reports that the volume and ticket effects reconcile exactly to the GMV change. This is an accounting identity, not a causal finding."
        : "The API reports that the volume and ticket effects do not reconcile to the GMV change. Treat this split with caution.",
    },
  ];
  const detail = details[step] ?? details[3];

  const insightRows = [
    { label: `Baseline GMV · ${c.baseline_month}`, value: money(c.baseline_gmv), step: 0, tone: "text-white" },
    { label: "Volume effect (orders)", value: signedMoney(c.volume_effect), step: 1, tone: darkEffectTone(c.volume_effect) },
    { label: "Ticket effect (AOV)", value: signedMoney(c.ticket_effect), step: 2, tone: darkEffectTone(c.ticket_effect) },
    { label: `Comparison GMV · ${c.current_month}`, value: money(c.current_gmv), step: 3, tone: "text-white" },
  ];

  return (
    <section
      ref={ref}
      id="accounting-bridge"
      aria-label="GMV change decomposition"
      data-revealed={reducedMotion || inView ? "true" : "false"}
      className="dashboard-reveal dashboard-decomp relative min-w-0 scroll-mt-4 overflow-hidden rounded-2xl border border-white/10 p-5 text-white sm:p-6"
    >
      <div className="relative z-10 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow flex items-center gap-2 text-[#8fe0ce]">
            <span className="h-px w-4 bg-[#8fe0ce]/50" />
            Accounting bridge
          </p>
          <h2 className="mt-1.5 text-[1.45rem] leading-tight text-white sm:text-[1.6rem]">Change decomposition</h2>
          <p className="mt-1 max-w-3xl text-[13px] leading-5 text-white/60">
            A step-by-step accounting walk from baseline to comparison GMV. It is an identity, not a causal finding.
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

      <div className="relative z-10 mt-5 flex flex-wrap items-center justify-between gap-3">
        <ol aria-label="Investigation steps" className="grid min-w-0 flex-1 basis-[280px] grid-cols-2 gap-1.5 sm:grid-cols-4">
          {BRIDGE_STEPS.map((item, index) => {
            const active = step === index;
            const done = step > index || allActive;
            return (
              <li key={item.label} className="min-w-0">
                <button
                  type="button"
                  onClick={() => selectStep(index)}
                  aria-pressed={active}
                  data-step-state={active ? "active" : done ? "done" : "pending"}
                  className={`flex w-full flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-left transition-colors duration-200 ${
                    active
                      ? "border-[#8fe0ce]/45 bg-[#8fe0ce]/10 text-white"
                      : "border-white/10 bg-white/[0.035] text-white/55 hover:border-white/20 hover:text-white/85"
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.08em] uppercase">
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold ${
                        active
                          ? "bg-[#8fe0ce] text-[#0c1f1a]"
                          : done
                            ? "bg-[#8fe0ce]/25 text-[#a7ead9]"
                            : "bg-white/10 text-white/55"
                      }`}
                    >
                      {index + 1}
                    </span>
                    <span className="truncate">{item.short}</span>
                  </span>
                  <span className="block h-1 overflow-hidden rounded-full bg-white/10">
                    <span
                      className={`block h-full rounded-full transition-[width] duration-500 ease-out ${
                        done ? "bg-[#8fe0ce]" : active ? "bg-[#8fe0ce]/80" : "bg-transparent"
                      }`}
                      style={{ width: done || active ? "100%" : "0%" }}
                    />
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {reducedMotion ? null : (
          <button
            type="button"
            onClick={replay}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-3 text-[11px] font-semibold text-white/75 transition hover:border-white/30 hover:bg-white/[0.1] hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Replay sequence
          </button>
        )}
      </div>

      <div className="relative z-10 mt-4 grid gap-3 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div className="min-w-0 rounded-xl border border-white/10 bg-white/[0.035] p-3 sm:p-4">
          <svg
            key={runId}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`Waterfall bridge: baseline ${money(baseline)} plus volume effect ${signedMoney(c.volume_effect)} plus ticket effect ${signedMoney(c.ticket_effect)} equals comparison ${money(current)}`}
            className="h-auto w-full"
          >
            {/* connectors */}
            <line
              className="dashboard-wf-connector"
              style={{ "--wf-delay": "340ms" } as CSSProperties}
              x1={cx(0) + barW / 2}
              x2={cx(1) - barW / 2}
              y1={baselineY}
              y2={baselineY}
              stroke="rgba(255,255,255,0.34)"
              strokeWidth="1.2"
              strokeDasharray="4 5"
            />
            <line
              className="dashboard-wf-connector"
              style={{ "--wf-delay": "640ms" } as CSSProperties}
              x1={cx(1) + barW / 2}
              x2={cx(2) - barW / 2}
              y1={y(afterVolume)}
              y2={y(afterVolume)}
              stroke="rgba(255,255,255,0.34)"
              strokeWidth="1.2"
              strokeDasharray="4 5"
            />
            <line
              className="dashboard-wf-connector"
              style={{ "--wf-delay": "940ms" } as CSSProperties}
              x1={cx(2) + barW / 2}
              x2={cx(3) - barW / 2}
              y1={y(afterTicket)}
              y2={currentY}
              stroke="rgba(255,255,255,0.34)"
              strokeWidth="1.2"
              strokeDasharray="4 5"
            />

            {/* 1 · Baseline level */}
            <g style={{ opacity: columnOpacity(0), transition: "opacity 300ms ease" }}>
              <line
                className="dashboard-wf-level"
                style={{ "--wf-delay": "100ms" } as CSSProperties}
                x1={cx(0) - barW / 2 - 8}
                x2={cx(0) + barW / 2 + 8}
                y1={baselineY}
                y2={baselineY}
                stroke="#f3c98b"
                strokeOpacity="0.55"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
              <rect
                className="dashboard-wf-level"
                style={{ "--wf-delay": "160ms" } as CSSProperties}
                x={cx(0) - barW / 2}
                y={baselineY - 5}
                width={barW}
                height={10}
                rx={5}
                fill="#f3c98b"
                fillOpacity="0.92"
              />
              <text
                x={cx(0)}
                y={Math.max(14, baselineY - 18)}
                textAnchor="middle"
                className="tabular dashboard-wf-value"
                fill="#ffffff"
                fontSize="11.5"
                fontWeight="600"
              >
                {money(baseline)}
              </text>
              <text className="dashboard-wf-caption" x={cx(0)} y={H - 20} textAnchor="middle" fill="rgba(255,255,255,0.58)" fontSize="10" fontWeight="600">
                Baseline
              </text>
              <text className="dashboard-wf-sub" x={cx(0)} y={H - 7} textAnchor="middle" fill="rgba(255,255,255,0.36)" fontSize="9">
                {c.baseline_month}
              </text>
            </g>

            {/* 2 · Volume effect floating bar */}
            <g style={{ opacity: columnOpacity(1), transition: "opacity 300ms ease" }}>
              <rect
                className="dashboard-wf-bar"
                data-direction={volumeBar.direction}
                style={{ "--wf-delay": "420ms" } as CSSProperties}
                x={cx(1) - barW / 2}
                y={volumeBar.top}
                width={barW}
                height={volumeBar.height}
                rx={6}
                fill={c.volume_effect < 0 ? "#ffb4a8" : "#8fe0ce"}
                fillOpacity="0.94"
              />
              <text
                x={cx(1)}
                y={Math.max(14, Math.min(y(baseline), y(afterVolume)) - 12)}
                textAnchor="middle"
                className="tabular dashboard-wf-value"
                fill={c.volume_effect < 0 ? "#ffd0c7" : "#c6f7eb"}
                fontSize="11.5"
                fontWeight="600"
              >
                {signedMoney(c.volume_effect)}
              </text>
              <text className="dashboard-wf-caption" x={cx(1)} y={H - 20} textAnchor="middle" fill="rgba(255,255,255,0.58)" fontSize="10" fontWeight="600">
                Volume
              </text>
              <text className="dashboard-wf-sub" x={cx(1)} y={H - 7} textAnchor="middle" fill="rgba(255,255,255,0.36)" fontSize="9">
                orders effect
              </text>
            </g>

            {/* 3 · Ticket effect floating bar */}
            <g style={{ opacity: columnOpacity(2), transition: "opacity 300ms ease" }}>
              <rect
                className="dashboard-wf-bar"
                data-direction={ticketBar.direction}
                style={{ "--wf-delay": "760ms" } as CSSProperties}
                x={cx(2) - barW / 2}
                y={ticketBar.top}
                width={barW}
                height={ticketBar.height}
                rx={6}
                fill={c.ticket_effect < 0 ? "#ffb4a8" : "#8fe0ce"}
                fillOpacity="0.94"
              />
              <text
                x={cx(2)}
                y={Math.max(14, Math.min(y(afterVolume), y(afterTicket)) - 12)}
                textAnchor="middle"
                className="tabular dashboard-wf-value"
                fill={c.ticket_effect < 0 ? "#ffd0c7" : "#c6f7eb"}
                fontSize="11.5"
                fontWeight="600"
              >
                {signedMoney(c.ticket_effect)}
              </text>
              <text className="dashboard-wf-caption" x={cx(2)} y={H - 20} textAnchor="middle" fill="rgba(255,255,255,0.58)" fontSize="10" fontWeight="600">
                Ticket
              </text>
              <text className="dashboard-wf-sub" x={cx(2)} y={H - 7} textAnchor="middle" fill="rgba(255,255,255,0.36)" fontSize="9">
                AOV effect
              </text>
            </g>

            {/* 4 · Comparison level */}
            <g style={{ opacity: columnOpacity(3), transition: "opacity 300ms ease" }}>
              <line
                className="dashboard-wf-level"
                style={{ "--wf-delay": "1040ms" } as CSSProperties}
                x1={cx(3) - barW / 2 - 8}
                x2={cx(3) + barW / 2 + 8}
                y1={currentY}
                y2={currentY}
                stroke="#8fe0ce"
                strokeOpacity="0.55"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
              <rect
                className="dashboard-wf-level"
                style={{ "--wf-delay": "1100ms" } as CSSProperties}
                x={cx(3) - barW / 2}
                y={currentY - 5}
                width={barW}
                height={10}
                rx={5}
                fill="#8fe0ce"
                fillOpacity="0.95"
              />
              <text
                x={cx(3)}
                y={Math.max(14, currentY - 18)}
                textAnchor="middle"
                className="tabular dashboard-wf-value"
                fill="#ffffff"
                fontSize="11.5"
                fontWeight="600"
              >
                {money(current)}
              </text>
              <text className="dashboard-wf-caption" x={cx(3)} y={H - 20} textAnchor="middle" fill="rgba(255,255,255,0.58)" fontSize="10" fontWeight="600">
                Comparison
              </text>
              <text className="dashboard-wf-sub" x={cx(3)} y={H - 7} textAnchor="middle" fill="rgba(255,255,255,0.36)" fontSize="9">
                {c.current_month}
              </text>
            </g>
          </svg>
          <p className="mt-1 text-[10px] leading-4 text-white/40">
            Vertical scale is zoomed to the bridge range so volume and ticket steps stay readable. Floating bars show
            API-returned effects; dashed connectors link each step.
          </p>
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <div
            key={`${step}-${detail.label}`}
            className="animate-rise flex min-w-0 flex-1 flex-col rounded-xl border border-white/10 bg-white/[0.05] p-4"
            aria-label={`Step ${step + 1} detail`}
          >
            <p className="flex items-center gap-2 text-[10px] font-semibold tracking-[0.1em] text-white/50 uppercase">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#8fe0ce]/15 text-[10px] font-bold text-[#a7ead9]">
                {BRIDGE_STEPS[step]?.number ?? "04"}
              </span>
              {detail.label}
            </p>
            <p className={`tabular mt-2 text-[1.7rem] leading-none font-semibold tracking-[-0.03em] ${detail.tone}`}>
              {detail.value}
            </p>
            <p className="mt-2 text-[11px] leading-4 text-white/50">{detail.formula}</p>
            <p className="mt-2 text-xs leading-5 text-white/65">{detail.note}</p>
          </div>

          <ol aria-label="Bridge readout" className="flex flex-col gap-1.5">
            {insightRows.map((row) => {
              const active = step === row.step;
              return (
                <li key={row.label}>
                  <button
                    type="button"
                    onClick={() => selectStep(row.step)}
                    aria-pressed={active}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors duration-200 ${
                      active
                        ? "border-[#8fe0ce]/35 bg-[#8fe0ce]/[0.08]"
                        : "border-white/10 bg-white/[0.025] hover:border-white/20 hover:bg-white/[0.05]"
                    }`}
                  >
                    <span className="min-w-0 truncate text-[11px] font-medium text-white/60">{row.label}</span>
                    <span className={`tabular shrink-0 text-xs font-semibold ${row.tone}`}>{row.value}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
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
  const [coverage, setCoverage] = useState<TrendCoverage>("all");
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
  const gmvDelta = baseComparison?.delta_gmv ?? null;
  const gmvDirection =
    gmvDelta === null ? null : gmvDelta < 0 ? "fell" : gmvDelta > 0 ? "rose" : "flat";
  const gmvMagnitude =
    baseComparison?.delta_pct == null
      ? null
      : pct(Math.abs(baseComparison.delta_pct)).replace(/^[+\u2212]/, "");
  const gmvTone =
    gmvDirection === "fell"
      ? "text-[#ffb4a8]"
      : gmvDirection === "rose"
        ? "text-[#8fe0ce]"
        : "text-white";

  return (
    <div className="min-h-dvh bg-bg">
      <DashboardScrollProgress />
      <header className="dashboard-header-surface relative overflow-hidden text-white">
        <DashboardHeaderArt />

        <div className="relative z-10 mx-auto flex w-full max-w-[1560px] flex-col gap-5 px-4 py-5 sm:px-6 lg:px-10 lg:py-7 xl:pr-[4.75rem]">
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

          {baseComparison && gmvDirection ? (
            <div
              className="dashboard-enter flex flex-col gap-4 border-t border-white/10 pt-4 lg:flex-row lg:items-end lg:justify-between"
              style={{ animationDelay: "170ms" }}
            >
              <div className="min-w-0">
                <p className="eyebrow flex items-center gap-2 text-[#8fe0ce]">
                  <span className="h-px w-4 bg-[#8fe0ce]/50" />
                  Diagnostic headline
                </p>
                <p className="mt-1.5 max-w-3xl font-serif text-[1.35rem] leading-snug text-white/90 sm:text-[1.6rem]">
                  {gmvDirection === "flat" ? (
                    "Revenue was flat"
                  ) : (
                    <>
                      Revenue {gmvDirection}
                      {gmvMagnitude ? <span className={`font-semibold ${gmvTone}`}> {gmvMagnitude}</span> : null}
                    </>
                  )}{" "}
                  from {baseComparison.baseline_month} to {baseComparison.current_month}
                  <span className="text-white/50"> · {signedMoney(baseComparison.delta_gmv)}</span>
                </p>
                <p className="mt-1.5 max-w-3xl text-xs leading-5 text-white/55">
                  Accounting split for the shared period: volume effect {signedMoney(baseComparison.volume_effect)} ·
                  average-order value {signedMoney(baseComparison.ticket_effect)}. Freight{" "}
                  {signedMoney(baseComparison.delta_shipping)} is reported separately from merchandise GMV. This is an
                  accounting identity, not a causal finding.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 lg:justify-end">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[10.5px] text-white/60">
                  Baseline
                  <span className="font-semibold text-white/85">{baseComparison.baseline_month}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[10.5px] text-white/60">
                  Comparison
                  <span className="font-semibold text-white/85">{baseComparison.current_month}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[10.5px] text-white/60">
                  Status
                  <span className="font-semibold text-white/85">{status}</span>
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-[0.08em] uppercase ${
                    baseComparison.reconciles
                      ? "border-[#8fe0ce]/30 bg-[#8fe0ce]/10 text-[#a7ead9]"
                      : "border-[#ffb4a8]/30 bg-[#ffb4a8]/10 text-[#ffd0c7]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      baseComparison.reconciles ? "bg-[#8fe0ce]" : "bg-[#ffb4a8]"
                    }`}
                  />
                  {baseComparison.reconciles ? "Reconciles" : "Does not reconcile"}
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1560px] flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10 lg:py-8 xl:pr-[4.75rem]">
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
                  "Not enough complete months are available for the current reporting scope. The shared reporting controls still reflect the loaded dataset."}
              </p>
            </div>
          </section>
        ) : null}

        {showDashboard && baseAnalysis && baseComparison ? (
          <>
            <DashboardAnchorRail sections={DASHBOARD_SECTIONS} />
            <DashboardKpis comparison={baseComparison} months={baseAnalysis.months} />

            <DashboardRevenueChart
              months={baseAnalysis.months}
              baselineMonth={baseComparison.baseline_month}
              currentMonth={baseComparison.current_month}
              coverage={coverage}
              reducedMotion={reducedMotion}
              displayPanel={
                <DashboardDisplayPanel
                  coverage={coverage}
                  onCoverageChange={setCoverage}
                  baselineValue={selectBaselineValue}
                  currentValue={selectCurrentValue}
                  baselineOptions={baselineOptions}
                  currentOptions={currentOptions}
                  onBaselineChange={handleBaselineChange}
                  onCurrentChange={handleCurrentChange}
                  status={status}
                  statusOptions={statusOptions}
                  onStatusChange={setStatus}
                  monthsSelectable={monthsSelectable}
                  hasMonthPair={hasMonthPair}
                  periodText={periodText}
                  periodIsPinned={periodIsPinned}
                  busy={baseLoading}
                  statusDisabled={baseLoading || workspace.booting}
                  onUseLatest={handleLatestPeriod}
                />
              }
            />

            <section
              id="supporting-trends"
              aria-label="Supporting monthly trends"
              className="flex scroll-mt-4 flex-col gap-4"
            >
              <Reveal className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="eyebrow flex items-center gap-2 text-accent">
                    <span className="h-px w-4 bg-accent/50" />
                    Supporting trends
                  </p>
                  <h2 className="mt-1.5 text-[1.65rem] leading-tight text-ink sm:text-[1.85rem]">
                    How the period moved
                  </h2>
                </div>
                <div className="flex max-w-xl flex-col gap-2 sm:items-end">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                    Trend coverage · {coverage === "all" ? "All months" : "Complete"}
                  </span>
                  <p className="text-xs leading-5 text-muted sm:text-right">
                    Orders, average order value and shipping share the reporting period, order status and coverage
                    selected beside Revenue performance.
                  </p>
                </div>
              </Reveal>
              <div className="grid gap-4 lg:grid-cols-3">
                <DashboardMetricTrendCard
                  index={0}
                  reducedMotion={reducedMotion}
                  coverage={coverage}
                  baselineMonth={baseComparison.baseline_month}
                  currentMonth={baseComparison.current_month}
                  title="Monthly orders"
                  hint="Monthly distinct orders for the shared scope. Incomplete calendar months are never compared."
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
                  coverage={coverage}
                  baselineMonth={baseComparison.baseline_month}
                  currentMonth={baseComparison.current_month}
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
                  coverage={coverage}
                  baselineMonth={baseComparison.baseline_month}
                  currentMonth={baseComparison.current_month}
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

            <section
              id="contribution"
              aria-label="Contribution analysis"
              className="flex scroll-mt-4 flex-col gap-4"
            >
              <Reveal className="flex flex-wrap items-end justify-between gap-3">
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
              </Reveal>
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

            <ChangeDecomposition comparison={baseComparison} reducedMotion={reducedMotion} />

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
