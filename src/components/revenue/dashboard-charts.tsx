import { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle, ChevronDown, Loader2, RotateCcw } from "lucide-react";
import { topSlicesByCurrent } from "@/lib/revenue/dashboard";
import {
  money,
  signedMoney,
  type Analysis,
  type Slice,
} from "@/lib/revenue/api";
import { CHART_COLORS, compactMoneyAxisTick, shortSliceLabel } from "./charts";
import {
  ChartLegend,
  ChartTooltip,
  Panel,
  SegmentedControl,
  type ChartTooltipItem,
} from "./ui";

export const DASHBOARD_CHART_COLORS = {
  ...CHART_COLORS,
  slate: "#4d6f7c",
};

const AXIS_TICK = { fill: CHART_COLORS.tick, fontSize: 11, fontWeight: 500 };
const BAR_CURSOR = { fill: "rgba(15, 107, 92, 0.06)" };
const LINE_CURSOR = { stroke: "rgba(15, 107, 92, 0.26)", strokeWidth: 1, strokeDasharray: "3 4" };
const TOOLTIP_WRAPPER = {
  outline: "none",
  zIndex: 30,
  pointerEvents: "none" as const,
  transition: "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)",
};

function tooltipContent(
  valueFormatter: (value: number, item: ChartTooltipItem) => string,
  seriesLabels?: Record<string, string>,
) {
  return function TooltipContent(props: {
    active?: boolean;
    payload?: readonly unknown[];
    label?: string | number;
  }) {
    return (
      <ChartTooltip
        active={props.active}
        payload={props.payload as ChartTooltipItem[] | undefined}
        label={props.label}
        valueFormatter={valueFormatter}
        seriesLabels={seriesLabels}
        variant="dark"
      />
    );
  };
}

type DotProps = {
  cx?: number;
  cy?: number;
  payload?: { month?: string };
};

function highlightDot(months: string[], color: string) {
  return function Dot(props: DotProps) {
    const { cx, cy, payload } = props;
    if (cx == null || cy == null || !payload?.month || !months.includes(payload.month)) {
      return <g />;
    }
    return (
      <g>
        <circle cx={cx} cy={cy} r={5.5} fill="#ffffff" />
        <circle cx={cx} cy={cy} r={3.4} fill={color} />
      </g>
    );
  };
}

function ChartLoading({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="flex h-64 flex-col justify-center gap-3 rounded-xl border border-line bg-surface-soft p-5 sm:h-72"
    >
      <div className="flex items-center gap-2 text-sm font-medium text-muted">
        <Loader2 className="h-4 w-4 animate-spin text-accent" />
        {label}
      </div>
      <div className="flex flex-col gap-3" aria-hidden="true">
        {[72, 54, 44, 32, 22].map((width, index) => (
          <div key={width} className="flex items-center gap-3">
            <div className="skeleton-shimmer h-2.5 w-20 rounded-full" />
            <div
              className="skeleton-shimmer h-3.5 rounded-full"
              style={{ width: `${width}%`, animationDelay: `${index * 80}ms` }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Main revenue performance chart                                             */
/* -------------------------------------------------------------------------- */

export function DashboardRevenueChart({
  months,
  baselineMonth,
  currentMonth,
  reducedMotion,
}: {
  months: Analysis["months"];
  baselineMonth: string;
  currentMonth: string;
  reducedMotion: boolean;
}) {
  const [coverage, setCoverage] = useState<"all" | "complete">("all");
  const allData = useMemo(
    () => months.map((month) => ({ month: month.month, gmv: month.gmv, complete: month.complete })),
    [months],
  );
  const data = coverage === "all" ? allData : allData.filter((point) => point.complete);
  const guides = useMemo(() => [baselineMonth, currentMonth], [baselineMonth, currentMonth]);
  const HighlightDot = useMemo(() => highlightDot(guides, CHART_COLORS.accent), [guides]);

  return (
    <section
      className="card-surface dashboard-card dashboard-enter flex min-w-0 flex-col gap-5 p-5 sm:p-6"
      style={{ animationDelay: "300ms" }}
      aria-label="Revenue performance"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow flex items-center gap-2 text-accent">
            <span className="h-1.5 w-1.5 rounded-full bg-accent" />
            Revenue trend
          </p>
          <h2 className="mt-1.5 text-[1.45rem] leading-tight text-ink sm:text-[1.6rem]">Revenue performance</h2>
          <p className="mt-1 max-w-3xl text-[13px] leading-5 text-muted">
            Monthly merchandise GMV across the shared reporting scope. Incomplete calendar months stay visible in the
            full history but are never compared.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-soft px-2.5 py-1 text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">
          <span className="h-1.5 w-1.5 rounded-full bg-accent" />
          Merchandise GMV
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-stretch">
        <aside
          aria-label="Revenue chart display controls"
          className="dashboard-panel flex w-full shrink-0 flex-col gap-4 rounded-xl p-3.5 lg:w-[172px] 2xl:w-[184px]"
        >
          <div>
            <p className="eyebrow text-muted">Display</p>
            <div
              role="group"
              aria-label="Revenue chart month coverage"
              className="mt-2 flex flex-col gap-1.5"
            >
              {(
                [
                  { value: "all", label: "All months" },
                  { value: "complete", label: "Complete" },
                ] as const
              ).map((option) => {
                const active = coverage === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCoverage(option.value)}
                    className={`inline-flex h-9 items-center justify-between gap-2 rounded-lg border px-2.5 text-left text-[11px] font-semibold transition-all duration-200 ${
                      active
                        ? "border-line bg-surface text-ink shadow-[0_1px_2px_rgba(23,33,29,0.08)]"
                        : "border-transparent text-muted hover:bg-surface/70 hover:text-ink"
                    }`}
                  >
                    {option.label}
                    <span
                      className={`h-1.5 w-1.5 rounded-full bg-accent transition-all duration-200 ${
                        active ? "scale-100 opacity-100" : "scale-0 opacity-0"
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="eyebrow text-muted">Shared period</p>
            <div className="mt-2 flex flex-col gap-1.5 text-xs leading-5 text-muted">
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full" style={{ background: CHART_COLORS.sand }} />
                Baseline <span className="font-semibold text-ink">{baselineMonth}</span>
              </span>
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full" style={{ background: CHART_COLORS.accent }} />
                Comparison <span className="font-semibold text-ink">{currentMonth}</span>
              </span>
            </div>
            <p className="mt-2 text-xs leading-5 text-muted">
              Both months are marked with vertical guides on the shared history.
            </p>
          </div>

          <p className="mt-auto rounded-lg border border-line/70 bg-surface px-2.5 py-2 text-[11px] leading-4 text-muted">
            Chart-only display control. The reporting period and KPI cards are unchanged.
          </p>
        </aside>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ChartLegend
              items={[
                { label: "Merchandise GMV", color: CHART_COLORS.accent },
                { label: `Baseline ${baselineMonth}`, color: CHART_COLORS.sand },
                { label: `Comparison ${currentMonth}`, color: CHART_COLORS.accent },
              ]}
            />
            <span className="rounded-full border border-line bg-surface-soft px-2.5 py-0.5 text-[11px] font-semibold text-muted">
              {data.length} of {allData.length} months
            </span>
          </div>

          {data.length ? (
            <>
              <div className="mt-2 h-[300px] w-full min-w-0 sm:h-[360px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    key={coverage}
                    data={data}
                    margin={{ top: 14, right: 16, left: 0, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="dashboard-gmv-fill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={CHART_COLORS.accent} stopOpacity={0.26} />
                        <stop offset="55%" stopColor={CHART_COLORS.accent} stopOpacity={0.08} />
                        <stop offset="100%" stopColor={CHART_COLORS.accent} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <XAxis
                      dataKey="month"
                      tick={AXIS_TICK}
                      tickLine={false}
                      axisLine={{ stroke: CHART_COLORS.axis }}
                      tickMargin={8}
                      minTickGap={22}
                    />
                    <YAxis
                      tick={AXIS_TICK}
                      tickLine={false}
                      axisLine={false}
                      width={58}
                      tickFormatter={(value) => compactMoneyAxisTick(Number(value))}
                    />
                    <Tooltip
                      cursor={LINE_CURSOR}
                      content={tooltipContent((value) => money(value), { gmv: "Merchandise GMV" })}
                      wrapperStyle={TOOLTIP_WRAPPER}
                      animationDuration={140}
                      offset={12}
                    />
                    <ReferenceLine
                      x={baselineMonth}
                      stroke={CHART_COLORS.sand}
                      strokeDasharray="4 5"
                      strokeWidth={1.3}
                      strokeOpacity={0.85}
                    />
                    <ReferenceLine
                      x={currentMonth}
                      stroke={CHART_COLORS.accent}
                      strokeDasharray="4 5"
                      strokeWidth={1.3}
                      strokeOpacity={0.85}
                    />
                    <Area
                      type="monotone"
                      dataKey="gmv"
                      stroke={CHART_COLORS.accent}
                      strokeWidth={2.6}
                      fill="url(#dashboard-gmv-fill)"
                      dot={<HighlightDot />}
                      activeDot={{ r: 5.5, strokeWidth: 2.5, stroke: "#ffffff", fill: CHART_COLORS.accent }}
                      isAnimationActive={!reducedMotion}
                      animationDuration={900}
                      animationBegin={140}
                      animationEasing="ease-out"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-2 text-[11px] leading-5 text-muted">
                {coverage === "complete"
                  ? "Showing complete calendar months only. Incomplete months are excluded from this display, not from the underlying analysis."
                  : "Incomplete calendar months are shown in a lighter history context but are never used as a comparison month."}{" "}
                Vertical guides mark the shared baseline and comparison months.
              </p>
            </>
          ) : (
            <p className="flex h-[300px] items-center justify-center rounded-xl border border-dashed border-line-strong bg-surface-soft p-6 text-sm text-muted">
              {coverage === "complete"
                ? "No complete months are available for the current scope."
                : "No monthly data is available for the current scope."}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Supporting trend charts                                                    */
/* -------------------------------------------------------------------------- */

export function DashboardMetricTrendCard({
  title,
  hint,
  months,
  dataKey,
  valueLabel,
  formatValue,
  yTickFormatter,
  color,
  baselineMonth,
  currentMonth,
  headlineLabel,
  headlineValue,
  reducedMotion,
  index = 0,
}: {
  title: string;
  hint: string;
  months: Analysis["months"];
  dataKey: "orders" | "aov" | "shipping";
  valueLabel: string;
  formatValue: (value: number) => string;
  yTickFormatter: (value: number) => string;
  color: string;
  baselineMonth?: string;
  currentMonth?: string;
  headlineLabel?: string;
  headlineValue?: string;
  reducedMotion: boolean;
  index?: number;
}) {
  const [coverage, setCoverage] = useState<"all" | "complete">("all");
  const allData = useMemo(
    () => months.map((month) => ({ month: month.month, value: month[dataKey], complete: month.complete })),
    [months, dataKey],
  );
  const data = coverage === "all" ? allData : allData.filter((point) => point.complete);
  const guides = useMemo(
    () => [baselineMonth, currentMonth].filter((month): month is string => Boolean(month)),
    [baselineMonth, currentMonth],
  );
  const HighlightDot = useMemo(() => highlightDot(guides, color), [guides, color]);

  return (
    <div
      className="dashboard-enter min-w-0"
      style={{ animationDelay: `${Math.min(380 + index * 70, 560)}ms` }}
    >
      <Panel
        title={title}
        hint={hint}
        className="dashboard-card h-full"
        bodyClassName="flex flex-col gap-3"
        actions={
          <SegmentedControl
            ariaLabel={`${title} month coverage`}
            value={coverage}
            onChange={setCoverage}
            options={[
              { value: "all", label: "All months" },
              { value: "complete", label: "Complete" },
            ]}
          />
        }
      >
        {data.length ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted">
                <span className="h-2 w-2 rounded-full" style={{ background: color }} />
                {valueLabel} · {headlineLabel ?? currentMonth ?? "monthly"}
              </span>
              {headlineValue ? (
                <span className="tabular text-sm font-semibold tracking-[-0.02em] text-ink">
                  {headlineValue}
                </span>
              ) : null}
            </div>
            <div className="h-52 w-full min-w-0 sm:h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  key={coverage}
                  data={data}
                  margin={{ top: 10, right: 14, left: 0, bottom: 0 }}
                >
                  <XAxis
                    dataKey="month"
                    tick={AXIS_TICK}
                    tickLine={false}
                    axisLine={{ stroke: CHART_COLORS.axis }}
                    tickMargin={8}
                    minTickGap={22}
                  />
                  <YAxis
                    tick={AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                    width={58}
                    tickFormatter={(value) => yTickFormatter(Number(value))}
                  />
                  <Tooltip
                    cursor={LINE_CURSOR}
                    content={tooltipContent((value) => formatValue(value), { value: valueLabel })}
                    wrapperStyle={TOOLTIP_WRAPPER}
                    animationDuration={140}
                    offset={12}
                  />
                  {baselineMonth ? (
                    <ReferenceLine
                      x={baselineMonth}
                      stroke={CHART_COLORS.sand}
                      strokeDasharray="3 5"
                      strokeWidth={1}
                      strokeOpacity={0.55}
                    />
                  ) : null}
                  {currentMonth ? (
                    <ReferenceLine
                      x={currentMonth}
                      stroke={color}
                      strokeDasharray="3 5"
                      strokeWidth={1}
                      strokeOpacity={0.55}
                    />
                  ) : null}
                  <Line
                    type="monotone"
                    dataKey="value"
                    stroke={color}
                    strokeWidth={2.4}
                    dot={<HighlightDot />}
                    activeDot={{ r: 5.5, strokeWidth: 2.5, stroke: "#ffffff", fill: color }}
                    isAnimationActive={!reducedMotion}
                    animationDuration={850}
                    animationBegin={120 + index * 90}
                    animationEasing="ease-out"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="text-[11px] leading-5 text-muted">
              Showing {data.length} of {allData.length} monthly points. Chart-only coverage control; shared period and
              KPI cards are unchanged.
            </p>
          </>
        ) : (
          <p className="flex h-52 items-center justify-center rounded-xl border border-dashed border-line-strong bg-surface-soft p-4 text-sm text-muted">
            {coverage === "complete"
              ? "No complete months are available for this scope."
              : "No monthly data is available for this scope."}
          </p>
        )}
      </Panel>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Contribution chart with a left-hand local slicer panel                     */
/* -------------------------------------------------------------------------- */

export function ContributionSlicerCard({
  title,
  hint,
  filterLabel,
  allLabel,
  filterId,
  options,
  selected,
  onSelectedChange,
  rows,
  baselineMonth,
  currentMonth,
  accentColor,
  activeColor = "#0b5046",
  reducedMotion,
  index = 0,
  loading,
  error,
  emptyText,
  onRetry,
}: {
  title: string;
  hint: string;
  filterLabel: string;
  allLabel: string;
  filterId: string;
  options: string[];
  selected: string;
  onSelectedChange: (value: string) => void;
  rows: Slice[];
  baselineMonth: string;
  currentMonth: string;
  accentColor: string;
  activeColor?: string;
  reducedMotion: boolean;
  index?: number;
  loading: boolean;
  error: string | null;
  emptyText: string;
  onRetry?: () => void;
}) {
  const [limit, setLimit] = useState<"5" | "10">("10");
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const isSliceSelected = selected !== "all";
  const selectedRow = isSliceSelected ? rows[0] : undefined;
  const displayRows = isSliceSelected ? rows : topSlicesByCurrent(rows, Number(limit));
  const chartData = isSliceSelected
    ? displayRows.map((row) => ({ name: row.key, baseline: row.baseline, current: row.current }))
    : displayRows.map((row) => ({ name: row.key, current: row.current }));
  const hasData = chartData.length > 0;
  const selectOptions =
    selected !== "all" && !options.includes(selected) ? [selected, ...options] : options;
  const barGradientId = `dashboard-bar-${filterId}`;
  const neutralGradientId = `dashboard-bar-neutral-${filterId}`;

  useEffect(() => {
    setActiveIndex(null);
  }, [selected, limit, baselineMonth, currentMonth]);

  function handleChartMove(state: { activeTooltipIndex?: number | string | null } | null) {
    const raw = state?.activeTooltipIndex;
    const next = raw == null || raw === "" ? null : Number(raw);
    setActiveIndex(next != null && Number.isFinite(next) ? next : null);
  }

  return (
    <div
      className="dashboard-enter min-w-0"
      style={{ animationDelay: `${Math.min(440 + index * 70, 620)}ms` }}
    >
      <Panel
        title={title}
        hint={hint}
        className="dashboard-card h-full"
        bodyClassName="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-stretch"
        actions={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-soft px-2.5 py-1 text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: accentColor }} />
            Local slicer
          </span>
        }
      >
        <aside
          aria-label={`${filterLabel} contribution slicers`}
          className="dashboard-panel flex w-full shrink-0 flex-col gap-4 rounded-xl p-3.5 lg:w-[172px] 2xl:w-[184px]"
        >
          <div className="min-w-0">
            <label htmlFor={filterId} className="eyebrow text-muted">
              {filterLabel}
            </label>
            <div className="relative mt-2">
              <select
                id={filterId}
                value={selected}
                title={selected === "all" ? allLabel : selected}
                onChange={(event) => onSelectedChange(event.target.value)}
                className="h-10 w-full min-w-0 appearance-none rounded-xl border border-line bg-surface pr-8 pl-2.5 text-sm font-medium text-ink outline-none transition hover:border-line-strong focus:border-accent focus:ring-2 focus:ring-accent/10"
              >
                <option value="all">{allLabel}</option>
                {selectOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 h-4 w-4 -translate-y-1/2 text-muted" />
            </div>
          </div>

          <div>
            <p className="eyebrow text-muted">Show</p>
            <div
              role="group"
              aria-label={`${title} bar count`}
              className="mt-2 flex flex-col gap-1.5"
            >
              {(["5", "10"] as const).map((value) => {
                const active = !isSliceSelected && limit === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    disabled={isSliceSelected}
                    onClick={() => setLimit(value)}
                    className={`inline-flex h-9 items-center justify-between gap-2 rounded-lg border px-2.5 text-left text-[11px] font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-45 ${
                      active
                        ? "border-line bg-surface text-ink shadow-[0_1px_2px_rgba(23,33,29,0.08)]"
                        : "border-transparent text-muted hover:bg-surface/70 hover:text-ink"
                    }`}
                  >
                    Top {value}
                    <span
                      className={`h-1.5 w-1.5 rounded-full transition-all duration-200 ${
                        active ? "scale-100 opacity-100" : "scale-0 opacity-0"
                      }`}
                      style={{ background: accentColor }}
                    />
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] leading-4 text-muted">
              {isSliceSelected
                ? `Top N applies when viewing all ${filterLabel.toLowerCase()}s.`
                : "Chart-only display: ranks the largest slices by current GMV."}
            </p>
          </div>

          <p className="mt-auto rounded-lg border border-line/70 bg-surface px-2.5 py-2 text-[11px] leading-4 text-muted">
            Local to this chart only. Other charts and KPI cards stay on the shared reporting period.
          </p>
        </aside>

        <div className="min-w-0 flex-1">
          {loading ? (
            <ChartLoading label={`Loading ${filterLabel.toLowerCase()} contribution…`} />
          ) : error ? (
            <div
              role="alert"
              className="flex h-64 flex-col items-center justify-center gap-3 rounded-xl border border-down/20 bg-down-soft p-5 text-center text-sm text-down sm:h-72"
            >
              <AlertTriangle className="h-5 w-5" />
              <p>{error}</p>
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-down/20 bg-surface px-3 py-1.5 text-xs font-semibold text-down transition hover:bg-down-soft"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry
                </button>
              ) : null}
            </div>
          ) : !hasData ? (
            <p className="flex h-64 items-center justify-center rounded-xl border border-dashed border-line-strong bg-surface-soft p-6 text-center text-sm text-muted sm:h-72">
              {emptyText}
            </p>
          ) : (
            <>
              {isSliceSelected && selectedRow ? (
                <div key={selected} className="dashboard-enter mb-3 grid gap-2 sm:grid-cols-3">
                  <div className="rounded-lg border border-line bg-surface-soft px-3 py-2">
                    <p className="text-[10px] font-semibold tracking-[0.1em] text-muted uppercase">Baseline GMV</p>
                    <p className="tabular mt-1 text-sm font-semibold text-ink">{money(selectedRow.baseline)}</p>
                  </div>
                  <div className="rounded-lg border border-line bg-surface-soft px-3 py-2">
                    <p className="text-[10px] font-semibold tracking-[0.1em] text-muted uppercase">Current GMV</p>
                    <p className="tabular mt-1 text-sm font-semibold text-ink">{money(selectedRow.current)}</p>
                  </div>
                  <div className="rounded-lg border border-line bg-surface-soft px-3 py-2">
                    <p className="text-[10px] font-semibold tracking-[0.1em] text-muted uppercase">Change</p>
                    <p
                      className={`tabular mt-1 text-sm font-semibold ${
                        selectedRow.delta < 0
                          ? "text-down"
                          : selectedRow.delta > 0
                            ? "text-up"
                            : "text-ink"
                      }`}
                    >
                      {signedMoney(selectedRow.delta)}
                    </p>
                  </div>
                </div>
              ) : null}

              <ChartLegend
                items={
                  isSliceSelected
                    ? [
                        { label: "Baseline GMV", color: CHART_COLORS.neutral },
                        { label: "Current GMV", color: accentColor },
                      ]
                    : [{ label: "Current GMV", color: accentColor }]
                }
              />

              <div
                key={`${selected}-${limit}-${baselineMonth}-${currentMonth}`}
                className={`${reducedMotion ? "" : "dashboard-bar-chart"} mt-2 h-64 w-full min-w-0 sm:h-72`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    layout="vertical"
                    barGap={isSliceSelected ? 4 : 0}
                    margin={{ top: 4, right: 24, left: 0, bottom: 0 }}
                    onMouseMove={handleChartMove}
                    onMouseLeave={() => setActiveIndex(null)}
                  >
                    <defs>
                      <linearGradient id={barGradientId} x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0%" stopColor={accentColor} stopOpacity={1} />
                        <stop offset="100%" stopColor={accentColor} stopOpacity={0.72} />
                      </linearGradient>
                      <linearGradient id={neutralGradientId} x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0%" stopColor="#c9c2b5" stopOpacity={1} />
                        <stop offset="100%" stopColor="#ddd7cb" stopOpacity={0.85} />
                      </linearGradient>
                    </defs>
                    <XAxis
                      type="number"
                      tick={AXIS_TICK}
                      tickLine={false}
                      axisLine={{ stroke: CHART_COLORS.axis }}
                      tickFormatter={(value) => compactMoneyAxisTick(Number(value))}
                      tickMargin={6}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={112}
                      tick={{ fill: "#17211d", fontSize: 11, fontWeight: 500 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(value) => shortSliceLabel(String(value))}
                    />
                    <Tooltip
                      cursor={BAR_CURSOR}
                      content={tooltipContent(
                        (value) => money(value),
                        isSliceSelected
                          ? { baseline: "Baseline GMV", current: "Current GMV" }
                          : { current: "Current GMV" },
                      )}
                      wrapperStyle={TOOLTIP_WRAPPER}
                      animationDuration={140}
                      offset={12}
                    />
                    <ReferenceLine x={0} stroke={CHART_COLORS.axis} />
                    {isSliceSelected ? (
                      [
                        <Bar
                          key="baseline"
                          dataKey="baseline"
                          fill={`url(#${neutralGradientId})`}
                          radius={[0, 5, 5, 0]}
                          maxBarSize={22}
                          isAnimationActive={false}
                        >
                          {chartData.map((entry, entryIndex) => (
                            <Cell
                              key={entry.name}
                              fill={
                                activeIndex === entryIndex
                                  ? "#b1a999"
                                  : `url(#${neutralGradientId})`
                              }
                            />
                          ))}
                        </Bar>,
                        <Bar
                          key="current"
                          dataKey="current"
                          fill={`url(#${barGradientId})`}
                          radius={[0, 5, 5, 0]}
                          maxBarSize={22}
                          isAnimationActive={false}
                        >
                          {chartData.map((entry, entryIndex) => (
                            <Cell
                              key={entry.name}
                              fill={activeIndex === entryIndex ? activeColor : `url(#${barGradientId})`}
                            />
                          ))}
                        </Bar>,
                      ]
                    ) : (
                      <Bar
                        key="current"
                        dataKey="current"
                        fill={`url(#${barGradientId})`}
                        radius={[0, 6, 6, 0]}
                        maxBarSize={20}
                        isAnimationActive={false}
                      >
                        {chartData.map((entry, entryIndex) => (
                          <Cell
                            key={entry.name}
                            fill={activeIndex === entryIndex ? activeColor : `url(#${barGradientId})`}
                          />
                        ))}
                      </Bar>
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <p className="mt-2 text-[11px] leading-5 text-muted">
                {isSliceSelected && selectedRow
                  ? `Showing ${selectedRow.key} from ${baselineMonth} to ${currentMonth}. Baseline and current values come from the analysis API; a contribution is an accounting fact, not proof of cause.`
                  : `Showing ${displayRows.length} of ${rows.length} ${filterLabel.toLowerCase()} slices by ${currentMonth} GMV. Chart-only Top 5/Top 10 control; a contribution is not proof of cause.`}
              </p>
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}
