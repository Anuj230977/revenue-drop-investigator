import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  activateImport,
  ensureDemo,
  errorDetail,
  fetchHealth,
  money,
  parse,
  pct,
  queryString,
  signedMoney,
  topMover,
} from "./api.ts";
import type { Slice } from "./api.ts";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("errorDetail", () => {
  it("reads FastAPI string details", () => {
    assert.equal(errorDetail({ detail: "Bad CSV" }, "fallback"), "Bad CSV");
  });

  it("flattens FastAPI 422 validation arrays into one message", () => {
    const body = {
      detail: [
        { loc: ["body", "statuses"], msg: "Field required" },
        { loc: ["body", "files", 0], msg: "Input should be a valid string" },
        { loc: ["body"], msg: "" },
      ],
    };
    assert.equal(
      errorDetail(body, "fallback"),
      "body.statuses: Field required; body.files.0: Input should be a valid string",
    );
  });

  it("falls back when the payload has no usable message", () => {
    assert.equal(errorDetail(null, "Request failed (500)"), "Request failed (500)");
    assert.equal(errorDetail({ detail: [] }, "Request failed (500)"), "Request failed (500)");
  });
});

describe("parse", () => {
  it("parses a successful JSON response", async () => {
    const res = new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    assert.deepEqual(await parse<{ ok: boolean }>(res), { ok: true });
  });

  it("reports array details from a 422 response", async () => {
    const res = new Response(
      JSON.stringify({ detail: [{ loc: ["body", "question"], msg: "Field required" }] }),
      { status: 422, headers: { "content-type": "application/json" } },
    );
    await assert.rejects(() => parse(res), /body\.question: Field required/);
  });

  it("reports a plain-text error body", async () => {
    const res = new Response("Not Found", { status: 404 });
    await assert.rejects(() => parse(res), /Not Found/);
  });

  it("does not dump an HTML error page", async () => {
    const res = new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", {
      status: 502,
      headers: { "content-type": "text/html" },
    });
    await assert.rejects(
      () => parse(res),
      (err: unknown) =>
        err instanceof Error && /502 Bad Gateway/.test(err.message) && !err.message.includes("<"),
    );
  });

  it("drops inline script and style blocks from an HTML error page", async () => {
    const res = new Response(
      '<!doctype html><html><head><style>.x{color:red}</style></head><body><h1>Not Found</h1><script>self.$R=self.$R||{};alert("secret")</script></body></html>',
      { status: 404, headers: { "content-type": "text/html" } },
    );
    await assert.rejects(
      () => parse(res),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes("Not Found") &&
        !err.message.includes("self.$R") &&
        !err.message.includes("color:red"),
    );
  });

  it("handles empty success bodies", async () => {
    assert.equal(await parse<void>(new Response(null, { status: 204 })), undefined);
  });

  it("rejects an unreadable success body", async () => {
    const res = new Response("{not json", { status: 200 });
    await assert.rejects(() => parse(res), /could not be read/);
  });
});

describe("ensureDemo dedupe", () => {
  it("shares one in-flight demo load between concurrent callers", async () => {
    let healthCalls = 0;
    let demoCalls = 0;
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/health") {
        healthCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return new Response(JSON.stringify({ ok: true, dataset_loaded: false, import_id: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === "/api/demo/load") {
        demoCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return new Response(JSON.stringify({ import_id: "x", label: "SYNTHETIC DEMO DATA" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    await Promise.all([ensureDemo(), ensureDemo(), ensureDemo()]);
    assert.equal(healthCalls, 1);
    assert.equal(demoCalls, 1);
    assert.deepEqual(calls, ["GET /api/health", "POST /api/demo/load"]);
  });

  it("does not reload the demo when a dataset is already active", async () => {
    let demoCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/health") {
        return new Response(JSON.stringify({ ok: true, dataset_loaded: true, import_id: "a" }), {
          status: 200,
        });
      }
      demoCalls += 1;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    await ensureDemo();
    assert.equal(demoCalls, 0);
  });
});

describe("fetch wrappers", () => {
  it("turns network failures into a readable message", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    await assert.rejects(() => fetchHealth(), /Cannot reach the analysis service/);
  });

  it("encodes import ids when activating", async () => {
    let seen = "";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      seen = String(input);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    await activateImport("abc/../def");
    assert.equal(seen, "/api/imports/abc%2F..%2Fdef/activate");
  });
});

describe("formatting and query strings", () => {
  it("formats currency, signed currency and percentages", () => {
    assert.equal(money(1234.4), "$1,234");
    assert.equal(money(-50), "−$50");
    assert.equal(money(null), "n/a");
    assert.equal(signedMoney(25), "+$25");
    assert.equal(signedMoney(-25), "−$25");
    assert.equal(pct(-0.139), "−13.9%");
    assert.equal(pct(null), "n/a");
  });

  it("drops empty values and encodes parameters", () => {
    assert.equal(
      queryString({ baseline_month: "2025-04", current_month: "", state: null, statuses: "delivered" }),
      "?baseline_month=2025-04&statuses=delivered",
    );
    assert.equal(queryString({ a: undefined, b: "" }), "");
  });
});

describe("topMover", () => {
  const row = (key: string, delta: number): Slice => ({
    key,
    baseline: 0,
    current: delta,
    delta,
    share_of_delta: null,
  });

  it("returns the largest mover that matches the requested sign", () => {
    const rows = [row("a", 50), row("b", -20), row("c", -90), row("d", 130)];
    assert.equal(topMover(rows, "negative")?.key, "c");
    assert.equal(topMover(rows, "positive")?.key, "d");
    // Input order is not mutated by the sort.
    assert.deepEqual(rows.map((r) => r.key), ["a", "b", "c", "d"]);
  });

  it("returns undefined when nothing moved in that direction", () => {
    const allRising = [row("a", 50), row("b", 130), row("flat", 0)];
    assert.equal(topMover(allRising, "negative"), undefined);
    assert.equal(topMover(allRising, "positive")?.key, "b");
    const allFalling = [row("a", -50), row("b", -130), row("flat", 0)];
    assert.equal(topMover(allFalling, "positive"), undefined);
    assert.equal(topMover(allFalling, "negative")?.key, "b");
    assert.equal(topMover([row("flat", 0)], "positive"), undefined);
    assert.equal(topMover([], "negative"), undefined);
  });
});
