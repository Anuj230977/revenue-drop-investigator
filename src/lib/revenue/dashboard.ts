import type { Slice } from "./api.ts";

/**
 * Order Slice rows for a contribution bar chart by their current-period value.
 * Bars still display the API's `current` value directly; this helper only
 * selects the largest rows for a readable summary chart.
 */
export function topSlicesByCurrent(rows: Slice[], limit = 10): Slice[] {
  return [...rows]
    .sort((a, b) => b.current - a.current || a.key.localeCompare(b.key))
    .slice(0, Math.max(0, limit));
}

export type TrendCoverage = "all" | "complete";

export type CoverageMonth = {
  month: string;
  complete: boolean;
};

/**
 * Apply the shared trend-coverage display setting to the API's monthly series.
 * Completeness is classified by the backend (`complete` flag); this only
 * selects which returned months are displayed, preserving API order and values.
 */
export function coverageMonths<T extends CoverageMonth>(months: T[], coverage: TrendCoverage): T[] {
  return coverage === "complete" ? months.filter((month) => month.complete) : months;
}

/**
 * Which shared-period guide markers can be drawn on a monthly chart.
 * A month outside the displayed series is omitted rather than placed at an
 * invented position.
 */
export function visibleGuideMonths(
  months: { month: string }[],
  baselineMonth?: string,
  currentMonth?: string,
): { baseline: boolean; current: boolean } {
  const available = new Set(months.map((point) => point.month));
  return {
    baseline: Boolean(baselineMonth && available.has(baselineMonth)),
    current: Boolean(currentMonth && available.has(currentMonth)),
  };
}

export function incompleteMonthLabel(months: string[]): string {
  if (months.length <= 3) return months.join(", ");
  return `${months.slice(0, 3).join(", ")} and ${months.length - 3} more`;
}

/**
 * Concise helper text explaining the shared trend coverage and any months the
 * backend marked incomplete for this scope (derived from API flags, never
 * hardcoded month names).
 */
export function trendCoverageNote({
  coverage,
  totalMonths,
  shownMonths,
  incompleteMonths,
}: {
  coverage: TrendCoverage;
  totalMonths: number;
  shownMonths: number;
  incompleteMonths: string[];
}): string {
  if (!incompleteMonths.length) {
    return coverage === "complete"
      ? `Showing ${shownMonths} of ${totalMonths} months — all complete calendar months.`
      : `Showing all ${totalMonths} months. Every returned month is a complete calendar month.`;
  }
  const label = incompleteMonthLabel(incompleteMonths);
  const single = incompleteMonths.length === 1;
  if (coverage === "complete") {
    return `Showing ${shownMonths} of ${totalMonths} months — complete calendar months only. ${label} ${
      single ? "is" : "are"
    } excluded because the dataset does not cover the full calendar month; ${
      single ? "it is" : "they are"
    } never used for comparison.`;
  }
  return `Showing all ${totalMonths} months. ${label} ${
    single ? "is" : "are"
  } marked incomplete because the dataset does not cover the full calendar month, so ${
    single ? "it is" : "they are"
  } shown in history but never used for comparison.`;
}
