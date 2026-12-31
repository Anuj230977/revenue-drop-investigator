import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  answerNotice,
  estimateQuestionTokens,
  formatTokenCount,
  isTruncatedAnswer,
  totalTokensLabel,
  usageMetadataMissing,
  usageRows,
} from "./analyst.ts";
import type { ExplainResult } from "./api.ts";

function groqAnswer(overrides: Partial<ExplainResult> = {}): ExplainResult {
  return {
    mode: "groq",
    label: "AI-GENERATED (Groq · openai/gpt-oss-120b)",
    answer: "## Executive Summary\nRevenue changed.",
    error: null,
    warning: null,
    truncated: false,
    usage: {
      prompt_tokens: 1234,
      completion_tokens: 567,
      total_tokens: 1801,
      remaining_completion_tokens: 7625,
    },
    model: "openai/gpt-oss-120b",
    max_completion_tokens: 8192,
    ...overrides,
  };
}

describe("local question token estimate", () => {
  it("returns zero for blank input and a clearly approximate character estimate", () => {
    assert.equal(estimateQuestionTokens("   "), 0);
    assert.equal(estimateQuestionTokens("12345678"), 2);
    assert.equal(totalTokensLabel(1500), "~1,500 tokens");
    assert.match(totalTokensLabel(2), /^~/);
  });
});

describe("Groq token usage display helpers", () => {
  it("shows actual prompt, completion, total, configured cap and remaining budget", () => {
    const rows = usageRows(groqAnswer());
    assert.deepEqual(rows, [
      { label: "Input tokens (prompt)", value: "1,234" },
      { label: "Output tokens (completion)", value: "567" },
      { label: "Total tokens", value: "1,801" },
      { label: "Configured max completion tokens", value: "8,192" },
      { label: "Remaining completion budget", value: "7,625" },
    ]);
    assert.equal(usageMetadataMissing(groqAnswer()), false);
    assert.equal(formatTokenCount(0), "0");
  });

  it("handles missing usage metadata without inventing counts", () => {
    const answer = groqAnswer({ usage: null });
    assert.equal(usageMetadataMissing(answer), true);
    const rows = usageRows(answer);
    assert.deepEqual(
      rows.map((row) => row.value),
      ["Not reported", "Not reported", "Not reported", "8,192", "Not reported"],
    );
    assert.equal(formatTokenCount(undefined), "Not reported");
    assert.equal(formatTokenCount(null), "Not reported");
    assert.equal(formatTokenCount(Number.NaN), "Not reported");
    assert.equal(formatTokenCount(-1), "Not reported");
  });

  it("keeps partial metadata missing fields as Not reported", () => {
    const answer = groqAnswer({
      usage: {
        prompt_tokens: 100,
        completion_tokens: null,
        total_tokens: null,
        remaining_completion_tokens: null,
      },
    });
    assert.equal(usageMetadataMissing(answer), false);
    assert.deepEqual(
      usageRows(answer).map((row) => row.value),
      ["100", "Not reported", "Not reported", "8,192", "Not reported"],
    );
  });

  it("does not show Groq usage for rule-based or error responses", () => {
    assert.deepEqual(
      usageRows({
        mode: "rule-based",
        label: "RULE-BASED (no model called)",
        answer: "Rule report",
        error: null,
      }),
      [],
    );
    assert.deepEqual(
      usageRows({
        mode: "error",
        label: "AI-GENERATED (Groq)",
        answer: null,
        error: "Groq rate limit exceeded (HTTP 429).",
        max_completion_tokens: 8192,
      }),
      [],
    );
  });
});

describe("analyst response notices and truncation", () => {
  it("identifies truncated replies and surfaces the warning, not a complete report", () => {
    const answer = groqAnswer({
      mode: "truncated",
      label: "AI-GENERATED (Groq · openai/gpt-oss-120b) · TRUNCATED",
      answer: "## Executive Summary\nPartial",
      truncated: true,
      truncation_reason: "length",
      warning:
        "Groq response was truncated at the 8,192-token completion limit and may be incomplete. Actual completion tokens: 8,192.",
      usage: {
        prompt_tokens: 1000,
        completion_tokens: 8192,
        total_tokens: 9192,
        remaining_completion_tokens: 0,
      },
    });
    assert.equal(isTruncatedAnswer(answer), true);
    assert.equal(isTruncatedAnswer(groqAnswer()), false);
    const notice = answerNotice(answer);
    assert.equal(notice?.tone, "warning");
    assert.match(notice?.text ?? "", /truncated/i);
    assert.match(notice?.text ?? "", /Actual completion tokens: 8,192/);
    assert.equal(usageRows(answer).at(-1)?.value, "0");
  });

  it("falls back to a clear incomplete warning when backend warning text is absent", () => {
    const notice = answerNotice({
      mode: "truncated",
      label: "AI-GENERATED (Groq) · TRUNCATED",
      answer: "Partial",
      error: null,
      truncated: true,
    });
    assert.equal(notice?.tone, "warning");
    assert.match(notice?.text ?? "", /truncated/i);
    assert.match(notice?.text ?? "", /incomplete/i);
  });

  it("keeps API errors visible and leaves successful replies quiet", () => {
    const errorNotice = answerNotice({
      mode: "error",
      label: "AI-GENERATED (Groq)",
      answer: null,
      error: "Groq authentication failed (HTTP 401). Check GROQ_API_KEY on the backend.",
    });
    assert.deepEqual(errorNotice, {
      tone: "error",
      text: "Groq authentication failed (HTTP 401). Check GROQ_API_KEY on the backend.",
    });
    assert.equal(answerNotice(groqAnswer()), null);
    assert.equal(
      answerNotice({
        mode: "rule-based",
        label: "RULE-BASED (no model called)",
        answer: "Rule report",
        error: null,
      }),
      null,
    );
  });
});
