import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ChartSpline,
  CircleDollarSign,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  MapPin,
  MessageSquareText,
  ReceiptText,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Table2,
  Tags,
  Truck,
  Upload,
} from "lucide-react";
import { MarkdownReport } from "@/components/markdown-report";
import {
  answerNotice,
  estimateQuestionTokens,
  isTruncatedAnswer,
  totalTokensLabel,
  usageMetadataMissing,
  usageRows,
} from "@/lib/revenue/analyst";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import {
  money,
  pct,
  queryString,
  signedMoney,
  topMover,
  type Analysis,
  type Comparison,
  type ExplainResult,
  type ImportRecord,
  type Quality,
} from "@/lib/revenue/api";
import {
  DecompositionBarChart,
  OverviewTrendChart,
  RevenueMonthlyChart,
  SliceDeltaChart,
} from "./charts";
import { Kpi, Panel } from "./ui";

function directionOf(value: number): "up" | "down" | "flat" {
  return value > 0 ? "up" : value < 0 ? "down" : "flat";
}

function toneOf(value: number): "up" | "down" | undefined {
  return value > 0 ? "up" : value < 0 ? "down" : undefined;
}

function deltaOrdersText(delta: number): string {
  return `${delta >= 0 ? "+" : "\u2212"}${Math.abs(delta).toLocaleString("en-US")} orders`;
}

/* -------------------------------------------------------------------------- */
/* Overview                                                                   */
/* -------------------------------------------------------------------------- */

export function Overview({ analysis }: { analysis: Analysis }) {
  const c = analysis.comparison!;
  const reducedMotion = useReducedMotion();
  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Overview KPIs" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          index={0}
          icon={CircleDollarSign}
          label="Merchandise GMV"
          value={money(c.current_gmv)}
          hint={`${c.current_month}, freight excluded`}
        />
        <Kpi
          index={1}
          icon={ChartSpline}
          label="Change"
          value={signedMoney(c.delta_gmv)}
          trend={{ value: pct(c.delta_pct), direction: directionOf(c.delta_gmv) }}
          hint={`vs ${c.baseline_month}`}
          tone={toneOf(c.delta_gmv)}
        />
        <Kpi
          index={2}
          icon={ShoppingBag}
          label="Orders"
          value={c.current_orders.toLocaleString("en-US")}
          trend={{ value: deltaOrdersText(c.delta_orders), direction: directionOf(c.delta_orders) }}
          hint={`vs ${c.baseline_month}`}
        />
        <Kpi
          index={3}
          icon={ReceiptText}
          label="Average order value"
          value={money(c.current_aov)}
          hint={`Shipping ${money(c.current_shipping)} is excluded`}
        />
      </section>

      <OverviewTrendChart
        months={analysis.months}
        incompleteHint={analysis.definitions.incomplete_month}
        reducedMotion={reducedMotion}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Revenue                                                                    */
/* -------------------------------------------------------------------------- */

export function RevenueView({ comparison, months }: { comparison: Comparison; months: Analysis["months"] }) {
  const reducedMotion = useReducedMotion();
  const biggest =
    Math.abs(comparison.volume_effect) >= Math.abs(comparison.ticket_effect)
      ? "the change in order count"
      : "the change in average order value";
  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Decomposition effects" className="grid gap-4 sm:grid-cols-2">
        <Kpi
          index={0}
          icon={ChartSpline}
          label="Volume effect"
          value={signedMoney(comparison.volume_effect)}
          hint="(N1−N0) × (A0+A1)/2"
          tone={toneOf(comparison.volume_effect)}
        />
        <Kpi
          index={1}
          icon={ReceiptText}
          label="Ticket effect"
          value={signedMoney(comparison.ticket_effect)}
          hint="(A1−A0) × (N0+N1)/2"
          tone={toneOf(comparison.ticket_effect)}
        />
      </section>

      <Panel
        title="Order volume and AOV decomposition"
        hint="For R = N × A the two effects are a symmetric split of the GMV change. They always add up to ΔR."
        bodyClassName="flex flex-col gap-4"
      >
        <DecompositionBarChart comparison={comparison} reducedMotion={reducedMotion} />
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-xl border border-line bg-surface-soft p-4">
            <dt className="text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Total GMV change</dt>
            <dd className="tabular mt-1.5 text-2xl font-semibold tracking-[-0.03em] text-ink">
              {signedMoney(comparison.delta_gmv)}
            </dd>
          </div>
          <div className="rounded-xl border border-line bg-surface-soft p-4">
            <dt className="text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Sum of effects</dt>
            <dd className="tabular mt-1.5 flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-[-0.03em] text-ink">
              {signedMoney(comparison.volume_effect + comparison.ticket_effect)}
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  comparison.reconciles ? "bg-up-soft text-up" : "bg-down-soft text-down"
                }`}
              >
                {comparison.reconciles ? "reconciles" : "does not reconcile"}
              </span>
            </dd>
          </div>
        </dl>
        <p className="text-sm leading-6 text-muted">
          The larger accounting piece is {biggest}. That is an identity, not a causal finding: it does not show why
          customers ordered fewer or cheaper baskets.
        </p>
      </Panel>

      <section aria-label="Revenue comparison details" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          index={0}
          icon={ShoppingBag}
          label="Orders"
          value={`${comparison.baseline_orders.toLocaleString("en-US")} → ${comparison.current_orders.toLocaleString("en-US")}`}
          hint={deltaOrdersText(comparison.delta_orders)}
        />
        <Kpi
          index={1}
          icon={ReceiptText}
          label="Average order value"
          value={`${money(comparison.baseline_aov)} → ${money(comparison.current_aov)}`}
          hint={signedMoney(comparison.delta_aov)}
        />
        <Kpi
          index={2}
          icon={Truck}
          label="Shipping (separate)"
          value={`${money(comparison.baseline_shipping)} → ${money(comparison.current_shipping)}`}
          hint={signedMoney(comparison.delta_shipping)}
        />
        <Kpi
          index={3}
          icon={CircleDollarSign}
          label="Payments on included orders"
          value={
            comparison.payments_available === false ? "n/a" : money(comparison.payment_total_on_included_orders)
          }
          hint={
            comparison.payments_available === false
              ? "No payments file in this import — reconciliation unavailable"
              : "Reconciliation only, never joined into GMV"
          }
        />
      </section>

      <RevenueMonthlyChart months={months} reducedMotion={reducedMotion} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Categories and Regions                                                     */
/* -------------------------------------------------------------------------- */

export function CategoriesView({ comparison }: { comparison: Comparison }) {
  const reducedMotion = useReducedMotion();
  const worst = topMover(comparison.categories, "negative");
  const best = topMover(comparison.categories, "positive");
  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Category KPIs" className="grid gap-4 sm:grid-cols-3">
        <Kpi
          index={0}
          icon={Tags}
          label="Categories in scope"
          value={String(comparison.categories.length)}
          hint="Baseline and comparison months"
        />
        <Kpi
          index={1}
          icon={ArrowDownRight}
          label="Largest negative contribution"
          value={worst ? signedMoney(worst.delta) : "n/a"}
          hint={worst ? `${worst.key} · ${pct(worst.share_of_delta)} of the change` : "No category fell"}
          tone={worst ? "down" : undefined}
        />
        <Kpi
          index={2}
          icon={ArrowUpRight}
          label="Largest positive contribution"
          value={best ? signedMoney(best.delta) : "n/a"}
          hint={best ? `${best.key} · ${pct(best.share_of_delta)} of the change` : "No category rose"}
          tone={best ? "up" : undefined}
        />
      </section>
      <SliceDeltaChart
        title="Category contribution to the GMV change"
        hint="Category deltas add up to the total GMV change. A contribution is an accounting fact, not a cause."
        rows={comparison.categories}
        reducedMotion={reducedMotion}
      />
    </div>
  );
}

export function RegionsView({ comparison }: { comparison: Comparison }) {
  const reducedMotion = useReducedMotion();
  const worst = topMover(comparison.regions, "negative");
  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Regional KPIs" className="grid gap-4 sm:grid-cols-2">
        <Kpi
          index={0}
          icon={MapPin}
          label="States in scope"
          value={String(comparison.regions.length)}
          hint="UNASSIGNED keeps totals reconciled"
        />
        <Kpi
          index={1}
          icon={ArrowDownRight}
          label="Largest negative state contribution"
          value={worst ? signedMoney(worst.delta) : "n/a"}
          hint={worst ? `${worst.key} · ${pct(worst.share_of_delta)} of the change` : "No state fell"}
          tone={worst ? "down" : undefined}
        />
      </section>
      <SliceDeltaChart
        title="State contribution to the GMV change"
        hint="State deltas add up to the total GMV change. Attribution uses the customer state."
        rows={comparison.regions}
        reducedMotion={reducedMotion}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* AI Analyst                                                                 */
/* -------------------------------------------------------------------------- */

const QUESTIONS = [
  "Why did revenue change compared with the previous month?",
  "Which product categories contributed most to the change?",
  "Which states drove the change in GMV?",
  "Was the change driven by fewer orders or a lower average order value?",
];

function answerBadgeClass(answer: ExplainResult): string {
  if (answer.mode === "rule-based") return "border-accent/20 bg-accent-soft text-accent";
  if (answer.mode === "error") return "border-down/20 bg-down-soft text-down";
  if (isTruncatedAnswer(answer)) return "border-warn/25 bg-warn-soft text-warn";
  return "border-[#c8dde6] bg-[#eef5f8] text-[#24546b]";
}

export function AnalystView({
  comparison,
  disabled,
  groqConfigured,
  question,
  setQuestion,
  answer,
  asking,
  error,
  category,
  stateName,
  status,
  onAskAi,
  onAskRule,
}: {
  comparison: Comparison | null;
  disabled: boolean;
  groqConfigured: boolean | null;
  question: string;
  setQuestion: (value: string) => void;
  answer: ExplainResult | null;
  asking: boolean;
  error: string | null;
  category: string;
  stateName: string;
  status: string;
  onAskAi: () => Promise<void>;
  onAskRule: () => Promise<void>;
}) {
  const aiDisabled = disabled || asking || groqConfigured === false;
  const questionTokens = estimateQuestionTokens(question);
  const notice = answer ? answerNotice(answer) : null;
  const rows = answer ? usageRows(answer) : [];
  const truncated = answer ? isTruncatedAnswer(answer) : false;
  const missingUsage = answer ? usageMetadataMissing(answer) : false;
  const scope = comparison
    ? [
        { label: "Period", value: `${comparison.baseline_month} → ${comparison.current_month}` },
        { label: "Category", value: category === "all" ? "All categories" : category },
        { label: "State", value: stateName === "all" ? "All states" : stateName },
        { label: "Status", value: status },
      ]
    : [];

  return (
    <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
      <Panel
        title="Ask about this comparison"
        hint="Ask a question about the active comparison. Nothing is sent until you click a button; AI and rule-based modes are clearly labelled and never silently swapped."
        bodyClassName="flex flex-col gap-4"
      >
        {comparison ? (
          <div className="rounded-xl border border-line bg-surface-soft p-3.5">
            <div className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">
              <Lock className="h-3.5 w-3.5 text-accent" />
              Active analysis scope
            </div>
            <dl className="mt-2.5 grid grid-cols-2 gap-2.5 text-xs">
              {scope.map((item) => (
                <div key={item.label} className="min-w-0">
                  <dt className="text-[10px] font-medium tracking-wide text-muted uppercase">{item.label}</dt>
                  <dd className="mt-0.5 truncate font-medium text-ink" title={item.value}>
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}

        <div>
          <p className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Suggested questions</p>
          <div className="flex flex-wrap gap-2">
            {QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                aria-pressed={question === q}
                onClick={() => setQuestion(q)}
                className={`rounded-full border px-3 py-1.5 text-left text-xs leading-4 font-medium transition-colors ${
                  question === q
                    ? "border-accent bg-accent text-surface"
                    : "border-line bg-surface-soft text-ink hover:border-line-strong hover:bg-bg"
                }`}
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        <label htmlFor="analyst-question" className="flex flex-col gap-1.5 text-xs font-semibold text-ink">
          Your question
          <textarea
            id="analyst-question"
            className="min-h-28 w-full resize-y rounded-xl border border-line bg-surface-soft p-3.5 text-sm leading-6 text-ink outline-none transition placeholder:text-muted/70 focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/10"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask why revenue or GMV changed in the active comparison…"
          />
        </label>
        {question.trim() ? (
          <p className="text-[11px] leading-5 text-muted" data-testid="question-token-estimate">
            Approximate question size: <span className="font-medium text-ink">{totalTokensLabel(questionTokens)}</span>{" "}
            (local character estimate, no API call). This estimates your typed question only; the final Groq prompt also
            includes the system instructions and the aggregated analytics context. Actual usage appears with the response.
          </p>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button
            type="button"
            disabled={aiDisabled}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-surface transition hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-55"
            onClick={() => void onAskAi()}
          >
            {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {asking ? "Working…" : "Ask AI Analyst (Groq)"}
          </button>
          <button
            type="button"
            disabled={asking || disabled}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-semibold text-ink transition hover:border-line-strong hover:bg-surface-soft disabled:cursor-not-allowed disabled:opacity-55"
            onClick={() => void onAskRule()}
          >
            {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            {asking ? "Working…" : "Generate Rule-Based Analysis"}
          </button>
        </div>

        {!comparison ? (
          <p className="rounded-xl border border-line bg-surface-soft p-3.5 text-sm leading-6 text-muted">
            Load a dataset with at least two complete months to ask about a change.
          </p>
        ) : null}
        {groqConfigured === false && comparison ? (
          <p className="rounded-xl border border-warn/20 bg-warn-soft p-3.5 text-sm leading-6 text-warn">
            Groq is not configured on the backend. Set GROQ_API_KEY to use the AI Analyst. Rule-based analysis is still
            available.
          </p>
        ) : null}

        <div className="flex items-start gap-3 rounded-xl border border-accent/15 bg-accent-soft/60 p-3.5 text-xs leading-5 text-muted">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <p>
            <span className="font-semibold text-ink">Privacy boundary.</span> Only aggregate comparison facts are sent.
            No customer-level rows, customer IDs, order IDs or uploaded CSV files leave this machine.
          </p>
        </div>
      </Panel>

      <Panel
        title="Analyst response"
        hint="Reports use only the active comparison and its aggregate facts. Check the label to see whether an external model was called."
        actions={
          answer ? (
            <span
              className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-[0.06em] uppercase ${answerBadgeClass(answer)}`}
            >
              {answer.mode === "rule-based" ? (
                <ShieldCheck className="h-3 w-3 shrink-0" />
              ) : answer.mode === "error" || truncated ? (
                <AlertTriangle className="h-3 w-3 shrink-0" />
              ) : (
                <Sparkles className="h-3 w-3 shrink-0" />
              )}
              <span className="break-words">{answer.label}</span>
            </span>
          ) : undefined
        }
        bodyClassName="flex flex-col gap-4"
      >
        {error ? (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-down/20 bg-down-soft p-4 text-sm leading-6 text-down"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{error}</p>
          </div>
        ) : null}

        {asking ? (
          <div role="status" className="flex flex-col gap-4">
            <div className="flex items-center gap-2 text-sm font-medium text-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              Analysing the current comparison…
            </div>
            <div className="flex flex-col gap-2.5" aria-hidden="true">
              <div className="skeleton-shimmer h-4 w-2/5 rounded-full" />
              <div className="skeleton-shimmer h-3 w-full rounded-full" />
              <div className="skeleton-shimmer h-3 w-11/12 rounded-full" />
              <div className="skeleton-shimmer h-3 w-4/5 rounded-full" />
              <div className="skeleton-shimmer mt-2 h-4 w-1/3 rounded-full" />
              <div className="skeleton-shimmer h-3 w-10/12 rounded-full" />
            </div>
          </div>
        ) : !answer ? (
          <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-line-strong bg-surface-soft p-6 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
              <MessageSquareText className="h-5 w-5" />
            </span>
            <div>
              <p className="font-serif text-xl text-ink">No answer yet</p>
              <p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-muted">
                Choose a suggested question or write your own, then run the AI or rule-based analyst. Responses appear
                here with their generation label and Markdown formatting.
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {notice ? (
              <div
                role={notice.tone === "error" ? "alert" : "status"}
                className={`flex items-start gap-3 rounded-xl border p-4 text-sm leading-6 ${
                  notice.tone === "error"
                    ? "border-down/20 bg-down-soft text-down"
                    : "border-warn/25 bg-warn-soft text-warn"
                }`}
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>{notice.text}</p>
              </div>
            ) : null}

            {rows.length ? (
              <section
                aria-label="Groq token usage"
                data-testid="groq-usage"
                className="rounded-xl border border-line bg-surface-soft p-3.5 sm:p-4"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h3 className="text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">
                    Groq token usage
                  </h3>
                  <span className="text-[10px] font-medium tracking-wide text-muted uppercase">
                    Actual, not estimated
                  </span>
                </div>
                {missingUsage ? (
                  <p className="mt-2 text-xs leading-5 text-muted" data-testid="groq-usage-missing">
                    Groq did not return token usage metadata for this response. Counts are shown as “Not reported”
                    rather than estimated; the question-size estimate above is separate and approximate.
                  </p>
                ) : (
                  <p className="mt-1 text-xs leading-5 text-muted">
                    Token counts reported by Groq for this request. The question-size estimate above is separate and
                    approximate.
                  </p>
                )}
                <dl className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {rows.map((row) => (
                    <div key={row.label} className="min-w-0 rounded-lg border border-line/70 bg-surface px-2.5 py-2">
                      <dt className="text-[10px] leading-4 font-medium tracking-wide text-muted uppercase">
                        {row.label}
                      </dt>
                      <dd className="mt-0.5 text-sm font-semibold break-words text-ink tabular-nums">{row.value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-2.5 text-[11px] leading-5 text-muted">
                  Remaining completion budget = configured max completion tokens minus actual output tokens for this
                  reply. It is not remaining context-window capacity.
                </p>
              </section>
            ) : null}

            {answer.answer ? (
              <div
                className={`rounded-xl border bg-surface-soft p-4 sm:p-5 ${
                  truncated ? "border-warn/30" : "border-line"
                }`}
              >
                {truncated ? (
                  <p className="mb-3 text-[11px] font-semibold tracking-[0.12em] text-warn uppercase">
                    Partial report — truncated, may be incomplete
                  </p>
                ) : null}
                <MarkdownReport text={answer.answer} />
              </div>
            ) : null}

            {answer.observed?.length ? (
              <section>
                <h3 className="text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Observed in the data</h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-ink marker:text-accent">
                  {answer.observed.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </section>
            ) : null}

            {answer.possible_explanations?.length ? (
              <section className="rounded-xl border border-line bg-surface-soft p-4">
                <h3 className="text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">
                  Possible explanations
                </h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-ink marker:text-accent">
                  {answer.possible_explanations.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </section>
            ) : null}

            {answer.limitations?.length ? (
              <section className="rounded-xl border border-line bg-surface-soft p-4">
                <h3 className="text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Limitations</h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-muted marker:text-line-strong">
                  {answer.limitations.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </section>
            ) : null}

            {answer.note ? <p className="text-xs leading-5 text-muted">{answer.note}</p> : null}
            {answer.rejected_claims?.length ? (
              <p className="rounded-xl border border-down/15 bg-down-soft/60 p-3 text-xs leading-5 text-down">
                Rejected unsupported claims: {answer.rejected_claims.join(", ")}
              </p>
            ) : null}
          </div>
        )}
      </Panel>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Data quality                                                               */
/* -------------------------------------------------------------------------- */

export function QualityView({
  quality,
  imports,
  analysis,
  busy,
  onUpload,
  onDemo,
  onActivate,
}: {
  quality: Quality | null;
  imports: ImportRecord[];
  analysis: Analysis | null;
  busy: string | null;
  onUpload: (files: File[]) => Promise<void>;
  onDemo: () => Promise<void>;
  onActivate: (id: string) => Promise<void>;
}) {
  const summary = quality?.summary;
  const paymentGapAvailable = Boolean(
    summary && summary.payments_available !== false && summary.payment_gap !== null,
  );
  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Data quality KPIs" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          index={0}
          icon={Database}
          label="Stored orders"
          value={summary ? summary.orders.toLocaleString("en-US") : "n/a"}
          hint="After validation"
        />
        <Kpi
          index={1}
          icon={Table2}
          label="Line items"
          value={summary ? summary.items.toLocaleString("en-US") : "n/a"}
          hint="Valid rows only"
        />
        <Kpi
          index={2}
          icon={ReceiptText}
          label="Payment gap"
          value={paymentGapAvailable ? money(summary?.payment_gap) : "n/a"}
          hint={
            summary && !paymentGapAvailable
              ? "No payments file imported — gap unavailable"
              : "Payments minus GMV and shipping"
          }
        />
        <Kpi
          index={3}
          icon={MapPin}
          label="Unassigned"
          value={
            summary
              ? `${summary.unassigned_states.toLocaleString("en-US")} states · ${summary.unassigned_categories.toLocaleString("en-US")} items`
              : "n/a"
          }
          hint="Kept and reported, never dropped"
        />
      </section>

      <Panel
        title="Import Olist CSVs"
        hint="Select the orders and items files together, plus customers, products, payments and the category translation if you have them. Files stay on this machine; originals are preserved under backend/data/uploads."
        bodyClassName="flex flex-col gap-3"
      >
        <div className="rounded-xl border border-dashed border-line-strong bg-surface-soft p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg bg-ink px-4 text-sm font-semibold text-surface transition hover:bg-accent-strong">
              {busy === "upload" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {busy === "upload" ? "Importing…" : "Upload CSVs"}
              <input
                type="file"
                accept=".csv,text/csv"
                multiple
                className="sr-only"
                disabled={busy !== null}
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  if (files.length) void onUpload(files);
                  e.target.value = "";
                }}
              />
            </label>
            <button
              type="button"
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-semibold text-ink transition hover:border-line-strong hover:bg-bg disabled:cursor-not-allowed disabled:opacity-55"
              disabled={busy !== null}
              onClick={() => void onDemo()}
            >
              {busy === "demo" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
              {busy === "demo" ? "Loading…" : "Restore demo data"}
            </button>
          </div>
          <p className="mt-3 text-xs leading-5 text-muted">
            Duplicate order ids, duplicate item rows, orphan items and orphan payments are counted in the report below
            instead of inflating revenue.
          </p>
        </div>
      </Panel>

      <Panel
        title="Quality report"
        hint="Every exclusion is counted. Excluded rows stay in the preserved CSV files."
      >
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="bg-surface-soft text-[11px] tracking-[0.1em] text-muted uppercase">
              <tr>
                <th className="px-4 py-3 font-semibold">Issue</th>
                <th className="px-4 py-3 font-semibold">Severity</th>
                <th className="px-4 py-3 font-semibold">Count</th>
                <th className="px-4 py-3 font-semibold">What happened</th>
              </tr>
            </thead>
            <tbody>
              {(quality?.issues ?? []).map((issue) => (
                <tr key={issue.code} className="border-t border-line transition-colors hover:bg-surface-soft/70">
                  <td className="px-4 py-3 font-medium whitespace-nowrap">{issue.code.replaceAll("_", " ")}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        issue.severity === "excluded" ? "bg-down-soft text-down" : "bg-bg text-muted"
                      }`}
                    >
                      {issue.severity}
                    </span>
                  </td>
                  <td className="tabular px-4 py-3 font-medium">{issue.count}</td>
                  <td className="px-4 py-3 text-muted">{issue.detail}</td>
                </tr>
              ))}
              {quality && quality.issues.length === 0 ? (
                <tr>
                  <td className="px-4 py-3 text-muted" colSpan={4}>
                    No quality issues recorded.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Files and import history"
        hint="Each upload is stored with its checksum so the original data stays auditable."
        bodyClassName="flex flex-col gap-5"
      >
        <div>
          <h3 className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Imported files</h3>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[30rem] text-left text-sm">
              <thead className="bg-surface-soft text-[11px] tracking-[0.1em] text-muted uppercase">
                <tr>
                  <th className="px-4 py-3 font-semibold">File</th>
                  <th className="px-4 py-3 font-semibold">Kind</th>
                  <th className="px-4 py-3 font-semibold">Rows</th>
                  <th className="px-4 py-3 font-semibold">Checksum</th>
                </tr>
              </thead>
              <tbody>
                {(quality?.files ?? []).map((file) => (
                  <tr key={file.name} className="border-t border-line transition-colors hover:bg-surface-soft/70">
                    <td className="px-4 py-3 font-medium">{file.name}</td>
                    <td className="px-4 py-3">{file.kind}</td>
                    <td className="tabular px-4 py-3">{file.rows.toLocaleString("en-US")}</td>
                    <td className="px-4 py-3 font-mono text-xs text-muted">{file.sha256.slice(0, 16)}…</td>
                  </tr>
                ))}
                {quality && quality.files.length === 0 ? (
                  <tr>
                    <td className="px-4 py-3 text-muted" colSpan={4}>
                      No files recorded for this dataset.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <h3 className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Import history</h3>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="bg-surface-soft text-[11px] tracking-[0.1em] text-muted uppercase">
                <tr>
                  <th className="px-4 py-3 font-semibold">Dataset</th>
                  <th className="px-4 py-3 font-semibold">Created</th>
                  <th className="px-4 py-3 font-semibold">Orders</th>
                  <th className="px-4 py-3 font-semibold">Issues</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {imports.map((record) => (
                  <tr key={record.import_id} className="border-t border-line transition-colors hover:bg-surface-soft/70">
                    <td className="px-4 py-3 font-medium">{record.label}</td>
                    <td className="px-4 py-3 text-muted">{new Date(record.created_at).toLocaleString()}</td>
                    <td className="tabular px-4 py-3">{record.orders.toLocaleString("en-US")}</td>
                    <td className="tabular px-4 py-3">{record.issue_count}</td>
                    <td className="px-4 py-3">
                      {record.active ? (
                        <span className="inline-flex rounded-full bg-up-soft px-2 py-0.5 text-[11px] font-semibold text-up">
                          Active
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="text-sm font-semibold text-accent underline decoration-accent/30 underline-offset-4 transition hover:decoration-accent disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={busy !== null}
                          onClick={() => void onActivate(record.import_id)}
                        >
                          Activate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {imports.length === 0 ? (
                  <tr>
                    <td className="px-4 py-3 text-muted" colSpan={5}>
                      No imports recorded yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </Panel>

      <Panel
        title="Metric definitions"
        hint="The same definitions are returned by the API and printed on every export."
      >
        <ul className="grid gap-2.5 text-sm leading-6 text-muted sm:grid-cols-2">
          {Object.entries(analysis?.definitions ?? {}).map(([key, value]) => (
            <li key={key} className="rounded-xl border border-line bg-surface-soft p-3.5">
              <span className="font-semibold text-ink">{key}. </span>
              {value}
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Exports                                                                    */
/* -------------------------------------------------------------------------- */

function ExportCard({
  href,
  title,
  description,
  icon: Icon,
  disabled,
  primary = false,
}: {
  href: string;
  title: string;
  description: string;
  icon: typeof Download;
  disabled: boolean;
  primary?: boolean;
}) {
  return (
    <a
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : undefined}
      onClick={(e) => {
        if (disabled) e.preventDefault();
      }}
      className={`group flex items-start gap-3 rounded-xl border p-4 transition ${
        primary
          ? "border-accent bg-accent text-surface hover:bg-accent-strong"
          : "border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-soft"
      } ${disabled ? "pointer-events-none opacity-50" : ""}`}
      href={href}
    >
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
          primary ? "bg-white/15 text-white" : "bg-accent-soft text-accent"
        }`}
      >
        <Icon className="h-4 w-4" strokeWidth={1.9} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2 text-sm font-semibold">
          {title}
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-60 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100" />
        </span>
        <span className={`mt-1 block text-xs leading-5 ${primary ? "text-white/75" : "text-muted"}`}>
          {description}
        </span>
      </span>
    </a>
  );
}

export function ExportsView({
  comparison,
  baseline,
  current,
  status,
  category,
  state,
}: {
  comparison: Comparison | null;
  baseline: string | null;
  current: string | null;
  status: string;
  category: string;
  state: string;
}) {
  const params = queryString({
    baseline_month: baseline,
    current_month: current,
    statuses: status,
    category,
    state,
  });
  const disabled = !comparison;
  return (
    <Panel
      title="Report exports"
      hint="Downloads are generated by the API from the same calculations shown on screen. Nothing is exported that was not computed."
      bodyClassName="flex flex-col gap-4"
    >
      {!comparison ? (
        <p className="rounded-xl border border-line bg-surface-soft p-4 text-sm leading-6 text-muted">
          Load a dataset with two complete months to enable the report, bundle and contributions exports. The quality
          CSV stays available.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-surface-soft px-4 py-3 text-xs text-muted">
          <span>
            <span className="font-semibold text-ink">Period:</span> {comparison.baseline_month} → {comparison.current_month}
          </span>
          <span>
            <span className="font-semibold text-ink">Category:</span> {category === "all" ? "All categories" : category}
          </span>
          <span>
            <span className="font-semibold text-ink">State:</span> {state === "all" ? "All states" : state}
          </span>
          <span>
            <span className="font-semibold text-ink">Status:</span> {status}
          </span>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <ExportCard
          href={`/api/export/report.md${params}`}
          title="Markdown report"
          description="Headline metrics, decomposition, category and state tables, quality notes and definitions."
          icon={FileText}
          disabled={disabled}
          primary
        />
        <ExportCard
          href={`/api/export/bundle${params}`}
          title="JSON bundle"
          description="The full analysis payload plus the quality report and import history."
          icon={FileJson}
          disabled={disabled}
        />
        <ExportCard
          href={`/api/export/analysis.csv${params}`}
          title="Contributions CSV"
          description="One row per category and state with baseline, current, delta and share of the change."
          icon={FileSpreadsheet}
          disabled={disabled}
        />
        <ExportCard
          href="/api/export/quality"
          title="Quality CSV"
          description="Every recorded issue with severity and count; stays available without a comparison."
          icon={ShieldCheck}
          disabled={false}
        />
      </div>

      <div className="rounded-xl border border-line bg-surface-soft p-4 text-xs leading-5 text-muted">
        <p className="text-sm font-semibold text-ink">What each export contains</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 marker:text-accent">
          <li>
            Markdown report: active filters, headline metrics, symmetric decomposition, category and state tables,
            payment reconciliation (or a missing-payments notice), quality issues and metric definitions.
          </li>
          <li>JSON bundle: the full analysis payload plus the quality report and import history.</li>
          <li>Contributions CSV: one row per category and state with baseline, current, delta and share of the change.</li>
          <li>Quality CSV: every recorded issue with severity and count.</li>
        </ul>
      </div>
    </Panel>
  );
}
