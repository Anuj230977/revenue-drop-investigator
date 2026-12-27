import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { topSlicesByCurrent } from "./dashboard.ts";
import type { Slice } from "./api.ts";

const row = (key: string, current: number): Slice => ({
  key,
  baseline: current,
  current,
  delta: 0,
  share_of_delta: null,
});

describe("topSlicesByCurrent", () => {
  it("orders rows by current GMV and limits the chart result", () => {
    const rows = [row("b", 50), row("a", 120), row("c", 75), row("d", 20)];
    const top = topSlicesByCurrent(rows, 2);
    assert.deepEqual(top.map((item) => item.key), ["a", "c"]);
    // The API payload rows are not mutated by chart ordering.
    assert.deepEqual(rows.map((item) => item.key), ["b", "a", "c", "d"]);
  });

  it("breaks ties by key and handles empty input or zero limit", () => {
    const rows = [row("z", 10), row("a", 10)];
    assert.deepEqual(topSlicesByCurrent(rows).map((item) => item.key), ["a", "z"]);
    assert.deepEqual(topSlicesByCurrent([], 5), []);
    assert.deepEqual(topSlicesByCurrent(rows, 0), []);
  });
});
