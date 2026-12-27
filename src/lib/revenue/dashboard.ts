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
