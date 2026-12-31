import { useMemo, useState } from "react";
import {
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
import { topSlicesByCurrent } from "@/lib/revenue/dashboard";
import {
  money,
  pct,
  signedMoney,
  type Analysis,
  type Comparison,
  type Slice,
} from "@/lib/revenue/api";
import {
  ChartLegend,
  ChartTooltip,
  Panel,
  SegmentedControl,
  type ChartTooltipItem,
} from "./ui";

export const CHART_COLORS = {
  accent: "#0f6b5c",
  sand: "#b58a4a",
  down: "#b42318",
  neutral: "#c9c2b5",
  axis: "#d8d2c6",
  tick: "#6b746f",
};

const AXIS_TICK = { fill: CHART_COLORS.tick, fontSize: 11 };
const BAR_CURSOR = { fill: "rgba(15, 107, 92, 0.055)" };
const LINE_CURSOR = { stroke: "rgba(15, 107, 92, 0.22)", strokeWidth: 1, strokeDasharray: "3 4" };

export function compactMoneyTick(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Math.abs(value) >= 1000) return `$${Math.round(value / 1000)}k`;
  return `$${Math.round(value)}`;
}

export function compactMoneyAxisTick(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Math.abs(value) >= 1000) {
    const body = `$${Math.abs(value / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}k`;
    return value < 0 ? `\u2212${body}` : body;
  }
  return value < 0 ? `\u2212$${Math.abs(Math.round(value))}` : `$${Math.round(value)}`;
}

function compactSignedTick(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Math.abs(value) >= 1000) {
    const body = `$${Math.round(Math.abs(value) / 1000)}k`;
    return value < 0 ? `\u2212${body}` : `+${body}`;
  }
  return signedMoney(value);
}

export function shortSliceLabel(value: string): string {
  return value.length > 18 ? `${value.slice(0, 17)}…` : value;
}

function formatInt(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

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
      />
    );
  };
}

export function OverviewTrendChart({
  months,
  incompleteHint,
  reducedMotion,
}: {
  months: Analysis["months"];
  incompleteHint: string;
  reducedMotion: boolean;
}) {
  const [series, setSeries] = useState<"both" | "gmv" | "shipping">("both");
  const chartData = useMemo(
    () => months.map((m) => ({ ...m, label: m.month, incomplete: !m.complete })),
    [months],
  );
  const showGmv = series !== "shipping";
  const showShipping = series !== "gmv";

  return (
    <Panel
      title="Monthly merchandise GMV"
      hint={incompleteHint}
      actions={
        <SegmentedControl
          ariaLabel="Monthly GMV chart series"
          value={series}
          onChange={setSeries}
          options={[
            { value: "both", label: "Both" },
            { value: "gmv", label: "GMV" },
            { value: "shipping", label: "Shipping" },
          ]}
        />
      }
    >
      <ChartLegend
        items={[
          { label: "Merchandise GMV", color: CHART_COLORS.accent, dimmed: !showGmv },
          { label: "Shipping (separate)", color: CHART_COLORS.sand, dimmed: !showShipping },
        ]}
      />
      <div className="h-72 w-full min-w-0 sm:h-80">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
            <XAxis
              dataKey="label"
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: CHART_COLORS.axis }}
              tickMargin={8}
              minTickGap={20}
            />
            <YAxis
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={58}
              tickFormatter={(v) => compactMoneyAxisTick(Number(v))}
            />
            <Tooltip
              cursor={LINE_CURSOR}
              content={tooltipContent((value) => money(value), {
                gmv: "Merchandise GMV",
                shipping: "Shipping",
              })}
            />
            {showGmv ? (
              <Line
                type="monotone"
                dataKey="gmv"
                stroke={CHART_COLORS.accent}
                strokeWidth={2.4}
                dot={{ r: 2.5, strokeWidth: 0, fill: CHART_COLORS.accent }}
                activeDot={{ r: 5, strokeWidth: 2, stroke: "#ffffff", fill: CHART_COLORS.accent }}
                isAnimationActive={!reducedMotion}
                animationDuration={550}
              />
            ) : null}
            {showShipping ? (
              <Line
                type="monotone"
                dataKey="shipping"
                stroke={CHART_COLORS.sand}
                strokeWidth={2}
                dot={{ r: 2.5, strokeWidth: 0, fill: CHART_COLORS.sand }}
                activeDot={{ r: 5, strokeWidth: 2, stroke: "#ffffff", fill: CHART_COLORS.sand }}
                isAnimationActive={!reducedMotion}
                animationDuration={550}
              />
            ) : null}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="text-[11px] text-muted">Chart-only series toggle. The table and global analysis are unchanged.</p>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <thead className="bg-surface-soft text-[11px] tracking-[0.1em] text-muted uppercase">
            <tr>
              <th className="px-3 py-2.5 font-semibold">Month</th>
              <th className="px-3 py-2.5 font-semibold">GMV</th>
              <th className="px-3 py-2.5 font-semibold">Orders</th>
              <th className="px-3 py-2.5 font-semibold">AOV</th>
              <th className="px-3 py-2.5 font-semibold">Growth</th>
              <th
                className="px-3 py-2.5 font-semibold"
                title="Indicates whether the overall dataset covers the full calendar month, independent of the selected order-status filter."
              >
                Month Coverage
              </th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month} className="border-t border-line transition-colors hover:bg-surface-soft/70">
                <td className="px-3 py-2.5 font-medium">{m.month}</td>
                <td className="tabular px-3 py-2.5">{money(m.gmv)}</td>
                <td className="tabular px-3 py-2.5">{m.orders.toLocaleString("en-US")}</td>
                <td className="tabular px-3 py-2.5">{money(m.aov)}</td>
                <td
                  className={`tabular px-3 py-2.5 font-medium ${
                    m.growth_pct && m.growth_pct < 0
                      ? "text-down"
                      : m.growth_pct && m.growth_pct > 0
                        ? "text-up"
                        : "text-muted"
                  }`}
                >
                  {pct(m.growth_pct)}
                </td>
                <td className="px-3 py-2.5">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      m.complete ? "bg-accent-soft text-accent" : "bg-warn-soft text-warn"
                    }`}
                  >
                    {m.complete ? "Complete" : "Incomplete"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export function TrendChart({
  title,
  hint,
  months,
  dataKey,
  valueLabel,
  formatValue,
  yTickFormatter,
  featured = false,
  reducedMotion,
  index = 0,
}: {
  title: string;
  hint: string;
  months: Analysis["months"];
  dataKey: "gmv" | "orders" | "aov" | "shipping";
  valueLabel: string;
  formatValue: (value: number) => string;
  yTickFormatter: (value: number) => string;
  featured?: boolean;
  reducedMotion: boolean;
  index?: number;
}) {
  const [coverage, setCoverage] = useState<"all" | "complete">("all");
  const allData = useMemo(
    () => months.map((m) => ({ month: m.month, value: m[dataKey], complete: m.complete })),
    [months, dataKey],
  );
  const data = coverage === "all" ? allData : allData.filter((point) => point.complete);

  return (
    <div className="animate-rise min-w-0" style={{ animationDelay: `${Math.min(index * 55, 220)}ms` }}>
      <Panel
        title={title}
        hint={hint}
        className="h-full"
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
            <div className={`${featured ? "h-72 sm:h-80" : "h-60 sm:h-64"} w-full min-w-0`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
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
                    tickFormatter={(v) => yTickFormatter(Number(v))}
                  />
                  <Tooltip
                    cursor={LINE_CURSOR}
                    content={tooltipContent((value) => formatValue(value), { value: valueLabel })}
                  />
                  <Line
                    type="monotone"
                    dataKey="value"
                    stroke={CHART_COLORS.accent}
                    strokeWidth={2.4}
                    dot={{ r: 2.5, strokeWidth: 0, fill: CHART_COLORS.accent }}
                    activeDot={{ r: 5, strokeWidth: 2, stroke: "#ffffff", fill: CHART_COLORS.accent }}
                    isAnimationActive={!reducedMotion}
                    animationDuration={550}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="text-[11px] text-muted">
              Chart-only display control. Showing {data.length} of {allData.length} monthly points; global filters and
              KPIs are unchanged.
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">
            {coverage === "complete"
              ? "No complete months are available for the current filters."
              : "No monthly data is available for the current filters."}
          </p>
        )}
      </Panel>
    </div>
  );
}

export function ContributionChart({
  title,
  hint,
  rows,
  currentMonth,
  emptyText,
  accentColor = CHART_COLORS.accent,
  reducedMotion,
  index = 0,
}: {
  title: string;
  hint: string;
  rows: Slice[];
  currentMonth: string;
  emptyText: string;
  accentColor?: string;
  reducedMotion: boolean;
  index?: number;
}) {
  const [limit, setLimit] = useState<"5" | "10">("10");
  const data = topSlicesByCurrent(rows, Number(limit)).map((row) => ({
    name: row.key,
    gmv: row.current,
  }));

  return (
    <div className="animate-rise min-w-0" style={{ animationDelay: `${Math.min(index * 55, 220)}ms` }}>
      <Panel
        title={title}
        hint={hint}
        className="h-full"
        actions={
          <SegmentedControl
            ariaLabel={`${title} bar count`}
            value={limit}
            onChange={setLimit}
            options={[
              { value: "5", label: "Top 5" },
              { value: "10", label: "Top 10" },
            ]}
          />
        }
      >
        {data.length ? (
          <>
            <div className="h-72 w-full min-w-0 sm:h-80">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data} layout="vertical" margin={{ top: 4, right: 18, left: 0, bottom: 0 }}>
                  <XAxis
                    type="number"
                    tick={AXIS_TICK}
                    tickLine={false}
                    axisLine={{ stroke: CHART_COLORS.axis }}
                    tickFormatter={(v) => compactMoneyAxisTick(Number(v))}
                    tickMargin={6}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={128}
                    tick={{ fill: "#17211d", fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(value) => shortSliceLabel(String(value))}
                  />
                  <Tooltip
                    cursor={BAR_CURSOR}
                    content={tooltipContent((value) => money(value), { gmv: "Current GMV" })}
                  />
                  <ReferenceLine x={0} stroke={CHART_COLORS.axis} />
                  <Bar
                    dataKey="gmv"
                    fill={accentColor}
                    radius={[0, 6, 6, 0]}
                    maxBarSize={18}
                    isAnimationActive={!reducedMotion}
                    animationDuration={500}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="text-[11px] leading-5 text-muted">
              Showing {data.length} of {rows.length} by {currentMonth} GMV. Chart-only Top 5/Top 10 toggle; values come
              from the analysis API and a contribution is not proof of cause.
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">{emptyText}</p>
        )}
      </Panel>
    </div>
  );
}

export function DecompositionBarChart({
  comparison,
  reducedMotion,
}: {
  comparison: Comparison;
  reducedMotion: boolean;
}) {
  const effectData = [
    { name: "Volume effect (orders)", value: comparison.volume_effect },
    { name: "Ticket effect (AOV)", value: comparison.ticket_effect },
  ];
  return (
    <div className="h-64 w-full min-w-0 sm:h-72">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={effectData} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
          <XAxis
            dataKey="name"
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: CHART_COLORS.axis }}
            tickMargin={8}
            interval={0}
          />
          <YAxis
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            width={62}
            tickFormatter={(v) => compactMoneyAxisTick(Number(v))}
          />
          <Tooltip
            cursor={BAR_CURSOR}
            content={tooltipContent((value) => signedMoney(value), { value: "Effect on GMV" })}
          />
          <ReferenceLine y={0} stroke={CHART_COLORS.axis} />
          <Bar
            dataKey="value"
            radius={[6, 6, 0, 0]}
            maxBarSize={64}
            isAnimationActive={!reducedMotion}
            animationDuration={500}
          >
            {effectData.map((d) => (
              <Cell key={d.name} fill={d.value < 0 ? CHART_COLORS.down : CHART_COLORS.accent} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RevenueMonthlyChart({
  months,
  reducedMotion,
}: {
  months: Analysis["months"];
  reducedMotion: boolean;
}) {
  const [metric, setMetric] = useState<"gmv" | "orders">("gmv");
  const data = useMemo(
    () =>
      months.map((m) => ({
        month: m.month,
        label: m.month,
        value: metric === "gmv" ? m.gmv : m.orders,
        complete: m.complete,
      })),
    [months, metric],
  );
  const isMoney = metric === "gmv";

  return (
    <Panel
      title="Monthly trend behind the comparison"
      hint="The two compared months are the last two complete months unless you choose others."
      actions={
        <SegmentedControl
          ariaLabel="Monthly trend chart metric"
          value={metric}
          onChange={setMetric}
          options={[
            { value: "gmv", label: "GMV" },
            { value: "orders", label: "Orders" },
          ]}
        />
      }
    >
      <div className="h-60 w-full min-w-0 sm:h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
            <XAxis
              dataKey="label"
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: CHART_COLORS.axis }}
              tickMargin={8}
              minTickGap={16}
            />
            <YAxis
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={58}
              tickFormatter={(v) =>
                isMoney ? compactMoneyAxisTick(Number(v)) : Math.round(Number(v)).toLocaleString("en-US")
              }
            />
            <Tooltip
              cursor={BAR_CURSOR}
              content={tooltipContent(
                (value) => (isMoney ? money(value) : formatInt(value)),
                { value: isMoney ? "Merchandise GMV" : "Orders" },
              )}
            />
            <ReferenceLine y={0} stroke={CHART_COLORS.axis} />
            <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={42} isAnimationActive={!reducedMotion} animationDuration={500}>
              {data.map((m) => (
                <Cell key={m.month} fill={m.complete ? CHART_COLORS.accent : CHART_COLORS.neutral} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ChartLegend
          items={[
            { label: "Complete month", color: CHART_COLORS.accent },
            { label: "Incomplete calendar month", color: CHART_COLORS.neutral },
          ]}
        />
        <p className="text-[11px] text-muted">Chart-only metric toggle. Lighter bars are incomplete calendar months and are excluded from comparisons.</p>
      </div>
    </Panel>
  );
}

export function SliceDeltaChart({
  title,
  hint,
  rows,
  reducedMotion,
}: {
  title: string;
  hint: string;
  rows: Slice[];
  reducedMotion: boolean;
}) {
  const data = rows.map((r) => ({ name: r.key, delta: r.delta }));
  const chartHeight = Math.max(280, rows.length * 26);
  return (
    <Panel title={title} hint={hint}>
      <div className="chart-scroll max-h-[420px] overflow-auto pr-1">
        <div style={{ height: chartHeight, minWidth: 320 }} className="w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ top: 4, right: 20, left: 0, bottom: 0 }}>
              <XAxis
                type="number"
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={{ stroke: CHART_COLORS.axis }}
                tickFormatter={(v) => compactSignedTick(Number(v))}
                tickMargin={6}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={124}
                tick={{ fill: "#17211d", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value) => shortSliceLabel(String(value))}
              />
              <Tooltip
                cursor={BAR_CURSOR}
                content={tooltipContent((value) => signedMoney(value), { delta: "GMV change" })}
              />
              <ReferenceLine x={0} stroke={CHART_COLORS.axis} />
              <Bar
                dataKey="delta"
                radius={[0, 5, 5, 0]}
                maxBarSize={16}
                isAnimationActive={!reducedMotion}
                animationDuration={500}
              >
                {data.map((d) => (
                  <Cell
                    key={d.name}
                    fill={d.delta < 0 ? CHART_COLORS.down : d.delta > 0 ? CHART_COLORS.accent : CHART_COLORS.neutral}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead className="bg-surface-soft text-[11px] tracking-[0.1em] text-muted uppercase">
            <tr>
              <th className="px-3 py-2.5 font-semibold">Slice</th>
              <th className="px-3 py-2.5 font-semibold">Baseline</th>
              <th className="px-3 py-2.5 font-semibold">Current</th>
              <th className="px-3 py-2.5 font-semibold">Delta</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-line transition-colors hover:bg-surface-soft/70">
                <td className="px-3 py-2.5 font-medium">{r.key}</td>
                <td className="tabular px-3 py-2.5">{money(r.baseline)}</td>
                <td className="tabular px-3 py-2.5">{money(r.current)}</td>
                <td
                  className={`tabular px-3 py-2.5 font-medium ${
                    r.delta < 0 ? "text-down" : r.delta > 0 ? "text-up" : "text-muted"
                  }`}
                >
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
