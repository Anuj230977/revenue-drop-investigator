import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import type { IconComponent } from "./ui";

export type DashboardKpiTrend = {
  value: string;
  direction: "up" | "down" | "flat";
};

type KpiAccent = "accent" | "sand" | "slate";

const iconTone: Record<KpiAccent, string> = {
  accent: "bg-accent-soft text-accent",
  sand: "bg-warn-soft text-warn",
  slate: "bg-[#eaf0f2] text-[#416272]",
};

const SPARK_WIDTH = 220;
const SPARK_HEIGHT = 56;

function buildSparkline(values: number[]) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 4;
  const pts = values.map((value, index) => ({
    x: pad + (index / (values.length - 1)) * (SPARK_WIDTH - pad * 2),
    y: pad + (1 - (value - min) / span) * (SPARK_HEIGHT - pad * 2),
  }));
  let line = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    line += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  const last = pts[pts.length - 1];
  const area = `${line} L ${last.x.toFixed(2)} ${SPARK_HEIGHT} L ${pts[0].x.toFixed(2)} ${SPARK_HEIGHT} Z`;
  return {
    line,
    area,
    lastLeft: `${((last.x / SPARK_WIDTH) * 100).toFixed(2)}%`,
    lastY: last.y,
  };
}

export function DashboardKpiCard({
  label,
  value,
  hint,
  trend,
  icon: Icon,
  variant = "default",
  tone,
  accent = "accent",
  badge,
  sparkline,
  index = 0,
  className = "",
}: {
  label: string;
  value: string;
  hint: string;
  trend?: DashboardKpiTrend;
  icon?: IconComponent;
  variant?: "hero" | "default";
  tone?: "up" | "down";
  accent?: KpiAccent;
  badge?: string;
  sparkline?: number[];
  index?: number;
  className?: string;
}) {
  const hero = variant === "hero";
  const valueTone = hero
    ? "text-white"
    : tone === "down"
      ? "text-down"
      : tone === "up"
        ? "text-up"
        : "text-ink";
  const trendTone = hero
    ? trend?.direction === "up"
      ? "bg-white/10 text-[#8fe0ce]"
      : trend?.direction === "down"
        ? "bg-[#ffb4a8]/15 text-[#ffd0c7]"
        : "bg-white/10 text-white/65"
    : trend?.direction === "up"
      ? "bg-up-soft text-up"
      : trend?.direction === "down"
        ? "bg-down-soft text-down"
        : "bg-bg text-muted";
  const TrendIcon =
    trend?.direction === "up" ? ArrowUpRight : trend?.direction === "down" ? ArrowDownRight : Minus;
  const spark = sparkline ? buildSparkline(sparkline) : null;
  const sparkKey = sparkline ? sparkline.join("|") : "empty";

  return (
    <article
      className={`dashboard-kpi dashboard-enter group ${hero ? "dashboard-kpi-hero pb-14" : ""} ${className}`}
      style={{ animationDelay: `${Math.min(80 + index * 55, 360)}ms` }}
    >
      <div className="relative z-10 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p
            className={`text-[11px] font-semibold tracking-[0.12em] uppercase ${
              hero ? "text-white/65" : "text-muted"
            }`}
          >
            {label}
          </p>
          {badge ? (
            <span
              className={`mt-1.5 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                hero ? "bg-white/10 text-white/70" : "bg-bg text-muted"
              }`}
            >
              {badge}
            </span>
          ) : null}
        </div>
        {Icon ? (
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-transform duration-300 group-hover:-rotate-3 group-hover:scale-105 ${
              hero
                ? "bg-white/10 text-[#8fe0ce] ring-1 ring-white/10"
                : iconTone[accent]
            }`}
          >
            <Icon className="h-4 w-4" strokeWidth={1.8} />
          </span>
        ) : null}
      </div>

      <div className="relative z-10 mt-3 flex min-w-0 items-end justify-between gap-3">
        <p
          key={value}
          className={`tabular animate-value min-w-0 leading-none font-semibold tracking-[-0.035em] ${
            hero ? "text-[2rem] sm:text-[2.1rem]" : "text-[1.65rem] sm:text-[1.75rem]"
          } ${valueTone}`}
        >
          {value}
        </p>
      </div>

      <div
        className={`relative z-10 mt-3 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs ${
          hero ? "text-white/60" : "text-muted"
        }`}
      >
        {trend ? (
          <span
            key={trend.value}
            className={`tabular animate-value inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${trendTone}`}
          >
            <TrendIcon className="h-3 w-3" strokeWidth={2} />
            {trend.value}
          </span>
        ) : null}
        <span className="leading-5">{hint}</span>
      </div>

      {spark ? (
        <>
          <svg
            key={sparkKey}
            aria-hidden="true"
            viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-14 w-full"
          >
            <defs>
              <linearGradient id="dashboard-kpi-spark-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#8fe0ce" stopOpacity="0.3" />
                <stop offset="100%" stopColor="#8fe0ce" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path className="dashboard-spark-fill" d={spark.area} fill="url(#dashboard-kpi-spark-fill)" />
            <path
              className="dashboard-spark-line"
              d={spark.line}
              fill="none"
              stroke="#8fe0ce"
              strokeOpacity="0.9"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength={1}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <span
            key={`dot-${sparkKey}`}
            aria-hidden="true"
            className="dashboard-spark-dot pointer-events-none absolute z-10 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#8fe0ce] shadow-[0_0_0_3px_rgba(143,224,206,0.22)]"
            style={{ left: spark.lastLeft, bottom: `calc(3.5rem - ${spark.lastY.toFixed(2)}px)` }}
          />
        </>
      ) : null}
    </article>
  );
}

export function DashboardKpiSkeletons() {
  return (
    <section aria-label="Loading dashboard KPIs" aria-hidden="true" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      {Array.from({ length: 5 }).map((_, index) => (
        <div
          key={index}
          className={`dashboard-kpi ${index === 0 ? "dashboard-kpi-hero pb-14 sm:col-span-2 xl:col-span-1" : ""}`}
        >
          <div className="relative z-10 flex items-center justify-between gap-2">
            <div className={`skeleton-shimmer h-3 w-24 rounded-full ${index === 0 ? "opacity-30" : ""}`} />
            <div className={`skeleton-shimmer h-9 w-9 rounded-xl ${index === 0 ? "opacity-30" : ""}`} />
          </div>
          <div className={`skeleton-shimmer relative z-10 mt-5 h-8 w-32 rounded-lg ${index === 0 ? "opacity-30" : ""}`} />
          <div className={`skeleton-shimmer relative z-10 mt-4 h-4 w-40 rounded-full ${index === 0 ? "opacity-30" : ""}`} />
        </div>
      ))}
    </section>
  );
}
