import type { ComponentType, ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";

export type IconComponent = ComponentType<{ className?: string; strokeWidth?: number }>;

export type KpiTrend = {
  value: string;
  direction: "up" | "down" | "flat";
};

export function Panel({
  title,
  hint,
  actions,
  children,
  className = "",
  bodyClassName = "",
}: {
  title: string;
  hint?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`card-surface flex min-w-0 flex-col gap-4 p-5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[1.35rem] leading-tight text-ink">{title}</h2>
          {hint ? <p className="mt-1 max-w-3xl text-[13px] leading-5 text-muted">{hint}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <div className={`min-w-0 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export function Kpi({
  label,
  value,
  hint,
  tone,
  trend,
  icon: Icon,
  index = 0,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "up" | "down";
  trend?: KpiTrend;
  icon?: IconComponent;
  index?: number;
}) {
  const valueTone = tone === "down" ? "text-down" : tone === "up" ? "text-up" : "text-ink";
  const trendTone =
    trend?.direction === "up"
      ? "bg-up-soft text-up"
      : trend?.direction === "down"
        ? "bg-down-soft text-down"
        : "bg-bg text-muted";
  const TrendIcon =
    trend?.direction === "up" ? ArrowUpRight : trend?.direction === "down" ? ArrowDownRight : Minus;

  return (
    <article
      className="kpi-card animate-rise"
      style={{ animationDelay: `${Math.min(index * 45, 225)}ms` }}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">{label}</p>
        {Icon ? (
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              tone === "down"
                ? "bg-down-soft text-down"
                : tone === "up"
                  ? "bg-up-soft text-up"
                  : "bg-accent-soft text-accent"
            }`}
          >
            <Icon className="h-4 w-4" strokeWidth={1.8} />
          </span>
        ) : null}
      </div>
      <p
        key={value}
        className={`tabular animate-value mt-3 text-[1.65rem] leading-none font-semibold tracking-[-0.035em] sm:text-[1.75rem] ${valueTone}`}
      >
        {value}
      </p>
      <div className="mt-3 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        {trend ? (
          <span
            className={`tabular inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${trendTone}`}
          >
            <TrendIcon className="h-3 w-3" strokeWidth={2} />
            {trend.value}
          </span>
        ) : null}
        <span className="leading-5">{hint}</span>
      </div>
    </article>
  );
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  size = "sm",
}: {
  value: T;
  options: { value: T; label: string; icon?: IconComponent; title?: string }[];
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: "sm" | "md";
}) {
  const height = size === "sm" ? "h-8 px-2.5 text-[11px]" : "h-9 px-3 text-xs";
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-line bg-surface-soft p-0.5"
    >
      {options.map((option) => {
        const active = option.value === value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={`inline-flex ${height} items-center gap-1.5 rounded-md font-semibold whitespace-nowrap transition-colors ${
              active
                ? "border border-line bg-surface text-ink shadow-[0_1px_2px_rgba(23,33,29,0.08)]"
                : "border border-transparent text-muted hover:text-ink"
            }`}
          >
            {Icon ? <Icon className="h-3.5 w-3.5" strokeWidth={1.9} /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export type ChartTooltipItem = {
  name?: string | number;
  value?: number | string | Array<number | string>;
  color?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
};

function numericValue(value: ChartTooltipItem["value"]): number {
  if (Array.isArray(value)) return Number(value[0]);
  return Number(value);
}

export function ChartTooltip({
  active,
  payload,
  label,
  valueFormatter,
  labelFormatter,
  seriesLabels,
  variant = "light",
}: {
  active?: boolean;
  payload?: ChartTooltipItem[];
  label?: string | number;
  valueFormatter?: (value: number, item: ChartTooltipItem) => string;
  labelFormatter?: (label: string | number | undefined) => string;
  seriesLabels?: Record<string, string>;
  variant?: "light" | "dark";
}) {
  if (!active || !payload?.length) return null;
  const heading = labelFormatter ? labelFormatter(label) : String(label ?? "");
  const dark = variant === "dark";
  return (
    <div
      className={`min-w-[164px] rounded-xl px-3 py-2.5 text-xs ${
        dark
          ? "dashboard-tooltip border border-white/10 bg-[#0c1f1a]/95 text-white shadow-[0_20px_44px_-18px_rgba(4,12,10,0.85)] backdrop-blur-md"
          : "border border-line bg-surface/95 shadow-[0_16px_38px_-22px_rgba(16,35,30,0.5)] backdrop-blur"
      }`}
    >
      {heading ? (
        <p className={`mb-2 font-semibold ${dark ? "text-white/70" : "text-ink"}`}>{heading}</p>
      ) : null}
      <div className="flex flex-col gap-1.5">
        {payload.map((item, index) => {
          const key = String(item.dataKey ?? item.name ?? index);
          const name = seriesLabels?.[key] ?? String(item.name ?? key);
          const value = numericValue(item.value);
          return (
            <div key={`${key}-${index}`} className="flex items-center justify-between gap-5">
              <span className={`flex items-center gap-1.5 ${dark ? "text-white/65" : "text-muted"}`}>
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{
                    background: item.color ?? "#0f6b5c",
                    boxShadow: dark ? "0 0 0 2px rgba(255,255,255,0.12)" : undefined,
                  }}
                />
                {name}
              </span>
              <span className={`tabular font-semibold ${dark ? "text-white" : "text-ink"}`}>
                {valueFormatter && Number.isFinite(value) ? valueFormatter(value, item) : String(item.value ?? "n/a")}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ChartLegend({ items }: { items: { label: string; color: string; dimmed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-medium text-muted">
      {items.map((item) => (
        <span key={item.label} className={`inline-flex items-center gap-1.5 ${item.dimmed ? "opacity-45" : ""}`}>
          <span className="h-2 w-2 rounded-full" style={{ background: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}
