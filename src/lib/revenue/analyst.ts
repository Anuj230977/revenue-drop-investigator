import type { ExplainResult } from "./api.ts";

/**
 * Local, approximate token estimate for typed question text only.
 * There is no tokenizer dependency and no network call. The real Groq prompt
 * also includes system instructions and the aggregated analytics context.
 */
export function estimateQuestionTokens(text: string): number {
  const compact = text.trim();
  if (!compact) return 0;
  return Math.ceil(compact.length / 4);
}

export function totalTokensLabel(tokens: number): string {
  return `~${tokens.toLocaleString("en-US")} tokens`;
}

export function isGroqMode(mode: string): boolean {
  return mode === "groq" || mode === "truncated";
}

export function isTruncatedAnswer(answer: ExplainResult): boolean {
  return answer.mode === "truncated" || answer.truncated === true;
}

function validTokenCount(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Format actual token counts; never derive or invent a missing value. */
export function formatTokenCount(value: number | null | undefined): string {
  return validTokenCount(value) ? value.toLocaleString("en-US") : "Not reported";
}

export type UsageRow = {
  label: string;
  value: string;
};

/**
 * Token usage rows for Groq responses. Empty for rule-based and error
 * responses, which have no Groq usage metadata to report.
 */
export function usageRows(answer: ExplainResult): UsageRow[] {
  if (!isGroqMode(answer.mode)) return [];
  const usage = answer.usage;
  return [
    { label: "Input tokens (prompt)", value: formatTokenCount(usage?.prompt_tokens) },
    { label: "Output tokens (completion)", value: formatTokenCount(usage?.completion_tokens) },
    { label: "Total tokens", value: formatTokenCount(usage?.total_tokens) },
    {
      label: "Configured max completion tokens",
      value: formatTokenCount(answer.max_completion_tokens),
    },
    {
      label: "Remaining completion budget",
      value: formatTokenCount(usage?.remaining_completion_tokens),
    },
  ];
}

/** True when Groq omitted usage metadata entirely for an otherwise valid reply. */
export function usageMetadataMissing(answer: ExplainResult): boolean {
  return isGroqMode(answer.mode) && !answer.usage;
}

export type AnswerNotice = {
  tone: "error" | "warning";
  text: string;
};

/**
 * The single prominent error/warning message for a response. Errors stay
 * visible; a length-limited reply is clearly marked as incomplete.
 */
export function answerNotice(answer: ExplainResult): AnswerNotice | null {
  if (answer.mode === "error" || answer.error) {
    return {
      tone: "error",
      text: answer.error ?? "AI Analyst request failed.",
    };
  }
  if (isTruncatedAnswer(answer)) {
    return {
      tone: "warning",
      text:
        answer.warning ??
        "The Groq response was truncated at the completion limit and may be incomplete.",
    };
  }
  if (answer.warning) {
    return { tone: "warning", text: answer.warning };
  }
  return null;
}
