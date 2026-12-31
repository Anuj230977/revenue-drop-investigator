import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  coverageMonths,
  incompleteMonthLabel,
  topSlicesByCurrent,
  trendCoverageNote,
  visibleGuideMonths,
} from "./dashboard.ts";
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

const month = (month: string, complete: boolean) => ({ month, complete });

describe("coverageMonths", () => {
  const months = [month("2016-09", false), month("2016-10", true), month("2016-12", true)];

  it("returns the full API history for all-months coverage without mutating input", () => {
    const result = coverageMonths(months, "all");
    assert.deepEqual(result.map((item) => item.month), ["2016-09", "2016-10", "2016-12"]);
    assert.equal(result, months);
  });

  it("returns only backend-complete months for complete coverage", () => {
    const result = coverageMonths(months, "complete");
    assert.deepEqual(result.map((item) => item.month), ["2016-10", "2016-12"]);
    assert.ok(result.every((item) => item.complete));
    // Original series is untouched.
    assert.equal(months.length, 3);
  });

  it("handles empty or all-incomplete series", () => {
    assert.deepEqual(coverageMonths([], "all"), []);
    assert.deepEqual(coverageMonths([], "complete"), []);
    assert.deepEqual(coverageMonths([month("2016-09", false)], "complete"), []);
  });
});

describe("visibleGuideMonths", () => {
  const displayed = [{ month: "2016-10" }, { month: "2016-12" }, { month: "2017-01" }];

  it("marks guides only when the selected month exists in the displayed range", () => {
    assert.deepEqual(visibleGuideMonths(displayed, "2016-10", "2017-01"), {
      baseline: true,
      current: true,
    });
    assert.deepEqual(visibleGuideMonths(displayed, "2016-09", "2017-01"), {
      baseline: false,
      current: true,
    });
    assert.deepEqual(visibleGuideMonths(displayed, "2016-10", "2018-08"), {
      baseline: true,
      current: false,
    });
  });

  it("omits missing or empty guide months instead of inventing a position", () => {
    assert.deepEqual(visibleGuideMonths(displayed, undefined, undefined), {
      baseline: false,
      current: false,
    });
    assert.deepEqual(visibleGuideMonths([], "2016-10", "2017-01"), {
      baseline: false,
      current: false,
    });
  });
});

describe("incompleteMonthLabel", () => {
  it("joins up to three months and summarises longer lists", () => {
    assert.equal(incompleteMonthLabel(["2016-09"]), "2016-09");
    assert.equal(incompleteMonthLabel(["2016-09", "2016-11"]), "2016-09, 2016-11");
    assert.equal(
      incompleteMonthLabel(["2016-09", "2016-11", "2017-03"]),
      "2016-09, 2016-11, 2017-03",
    );
    assert.equal(
      incompleteMonthLabel(["2016-09", "2016-11", "2017-03", "2017-05", "2017-07"]),
      "2016-09, 2016-11, 2017-03 and 2 more",
    );
  });
});

describe("trendCoverageNote", () => {
  it("explains the incomplete month derived from API flags under each coverage", () => {
    const all = trendCoverageNote({
      coverage: "all",
      totalMonths: 23,
      shownMonths: 23,
      incompleteMonths: ["2016-09"],
    });
    assert.match(all, /Showing all 23 months/);
    assert.match(all, /2016-09 is marked incomplete/);
    assert.match(all, /never used for comparison/);

    const complete = trendCoverageNote({
      coverage: "complete",
      totalMonths: 23,
      shownMonths: 22,
      incompleteMonths: ["2016-09"],
    });
    assert.match(complete, /Showing 22 of 23 months/);
    assert.match(complete, /2016-09 is excluded/);
    assert.match(complete, /never used for comparison/);
  });

  it("uses plural wording for multiple incomplete months and omits the note when none exist", () => {
    const multiple = trendCoverageNote({
      coverage: "all",
      totalMonths: 12,
      shownMonths: 12,
      incompleteMonths: ["2016-09", "2017-05"],
    });
    assert.match(multiple, /2016-09, 2017-05 are marked incomplete/);
    assert.match(multiple, /they are shown in history/);

    const cleanComplete = trendCoverageNote({
      coverage: "complete",
      totalMonths: 22,
      shownMonths: 22,
      incompleteMonths: [],
    });
    assert.equal(cleanComplete, "Showing 22 of 22 months — all complete calendar months.");

    const cleanAll = trendCoverageNote({
      coverage: "all",
      totalMonths: 22,
      shownMonths: 22,
      incompleteMonths: [],
    });
    assert.match(cleanAll, /Every returned month is a complete calendar month/);
  });
});
