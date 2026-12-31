export type Slice = {
  key: string;
  baseline: number;
  current: number;
  delta: number;
  share_of_delta: number | null;
};

export type Comparison = {
  baseline_month: string;
  current_month: string;
  baseline_incomplete: boolean;
  current_incomplete: boolean;
  baseline_gmv: number;
  current_gmv: number;
  delta_gmv: number;
  delta_pct: number | null;
  baseline_orders: number;
  current_orders: number;
  delta_orders: number;
  baseline_aov: number;
  current_aov: number;
  delta_aov: number;
  baseline_shipping: number;
  current_shipping: number;
  delta_shipping: number;
  volume_effect: number;
  ticket_effect: number;
  reconciles: boolean;
  payments_available: boolean;
  payment_total_on_included_orders: number;
  categories: Slice[];
  regions: Slice[];
};

export type MonthPoint = {
  month: string;
  gmv: number;
  shipping: number;
  orders: number;
  aov: number;
  growth_pct: number | null;
  complete: boolean;
};

export type QualityIssue = {
  code: string;
  severity: string;
  count: number;
  detail: string;
};

export type QualitySummary = {
  orders: number;
  items: number;
  payments: number;
  payments_available: boolean;
  gmv: number;
  shipping: number;
  payment_total: number;
  payment_gap: number | null;
  first_order: string | null;
  last_order: string | null;
  months: { month: string; orders: number }[];
  unassigned_states: number;
  unassigned_categories: number;
};

export type Quality = {
  import_id: string | null;
  label: string | null;
  synthetic: boolean;
  issues: QualityIssue[];
  summary: QualitySummary | null;
  files: { name: string; kind: string; rows: number; sha256: string }[];
};

export type Analysis = {
  import_id: string;
  label: string | null;
  synthetic: boolean;
  statuses: string[];
  filters: { category: string; state: string; statuses: string[] };
  definitions: Record<string, string>;
  filter_options: { categories: string[]; states: string[]; statuses: string[] };
  months: MonthPoint[];
  complete_months: string[];
  comparison: Comparison | null;
  row_count: number;
  error: string | null;
};

export type ImportRecord = {
  import_id: string;
  created_at: string;
  label: string;
  active: boolean;
  file_count: number;
  orders: number;
  items: number;
  issue_count: number;
};

export type ImportResult = {
  import_id: string;
  label: string;
  files: string[];
  unknown_files: string[];
  counts: Record<string, number>;
  file_details: { name: string; kind: string; rows: number; sha256: string }[];
  issues: QualityIssue[];
};

export type ExplainUsage = {
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  remaining_completion_tokens: number | null;
};

export type ExplainResult = {
  mode: string;
  label: string;
  answer: string | null;
  error: string | null;
  warning?: string | null;
  truncated?: boolean;
  truncation_reason?: string | null;
  usage?: ExplainUsage | null;
  model?: string | null;
  max_completion_tokens?: number | null;
  observed?: string[];
  possible_explanations?: string[];
  limitations?: string[];
  note?: string;
  rejected_claims?: string[];
  facts_used?: string[];
};

/** Turn a FastAPI error payload into one readable sentence. */
export function errorDetail(body: unknown, fallback: string): string {
  if (body && typeof body === "object") {
    const detail = (body as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail.trim();
    if (Array.isArray(detail)) {
      const parts = detail
        .map((item) => {
          if (!item || typeof item !== "object") return "";
          const record = item as { msg?: unknown; loc?: unknown };
          const msg = typeof record.msg === "string" ? record.msg.trim() : "";
          if (!msg) return "";
          const loc = Array.isArray(record.loc)
            ? record.loc.filter((part) => typeof part === "string" || typeof part === "number").join(".")
            : "";
          return loc ? `${loc}: ${msg}` : msg;
        })
        .filter(Boolean);
      if (parts.length) return parts.join("; ");
    }
    const message = (body as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return fallback;
}

/** Parse a fetch Response, keeping error messages useful across FastAPI shapes. */
export async function parse<T>(res: Response): Promise<T> {
  let text = "";
  try {
    text = await res.text();
  } catch {
    text = "";
  }
  if (!res.ok) {
    const fallback = `Request failed (${res.status})`;
    if (!text) throw new Error(fallback);
    try {
      const body = JSON.parse(text) as unknown;
      throw new Error(errorDetail(body, fallback));
    } catch (err) {
      if (err instanceof Error && err.message !== "Unexpected end of JSON input") {
        // A JSON parse failure is a SyntaxError; anything else is our message.
        if (!(err instanceof SyntaxError)) throw err;
      }
      // HTML error pages (proxy/Nitro 404s, bad gateways) embed inline scripts
      // and styles; drop those blocks before stripping tags so their source
      // never leaks into the user-facing message.
      const plain = text
        .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
        .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      throw new Error(plain ? plain.slice(0, 160) : fallback);
    }
  }
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("The analysis service returned a response that could not be read.");
  }
}

async function request(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    throw new Error("Cannot reach the analysis service. Check that the local backend is running, then retry.");
  }
}

export async function fetchHealth(): Promise<{ ok: boolean; dataset_loaded: boolean; import_id: string | null }> {
  return parse(await request("/api/health"));
}

export async function fetchGroqStatus(): Promise<{
  configured: boolean;
  model: string | null;
  max_completion_tokens?: number | null;
}> {
  return parse(await request("/api/groq/status"));
}

export async function loadDemo(): Promise<ImportResult> {
  return parse(await request("/api/demo/load", { method: "POST" }));
}

let pendingDemo: Promise<void> | null = null;

export async function ensureDemo(): Promise<void> {
  if (!pendingDemo) {
    pendingDemo = (async () => {
      const health = await fetchHealth();
      if (health.dataset_loaded) return;
      await loadDemo();
    })().finally(() => {
      pendingDemo = null;
    });
  }
  return pendingDemo;
}

export async function runAnalysis(body: {
  baseline_month?: string | null;
  current_month?: string | null;
  statuses: string[];
  category: string;
  state: string;
}): Promise<Analysis> {
  const res = await request("/api/analyze", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return parse(res);
}

export async function loadQuality(): Promise<Quality> {
  return parse(await request("/api/quality"));
}

export async function loadImports(): Promise<{ imports: ImportRecord[]; active_import_id: string | null }> {
  return parse(await request("/api/imports"));
}

export async function activateImport(importId: string): Promise<void> {
  await parse(await request(`/api/imports/${encodeURIComponent(importId)}/activate`, { method: "POST" }));
}

export async function askAnalyst(body: {
  question: string;
  baseline_month?: string | null;
  current_month?: string | null;
  statuses: string[];
  category: string;
  state: string;
}): Promise<ExplainResult> {
  return parse(
    await request("/api/explain", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

export async function uploadCsvs(files: File[]): Promise<ImportResult> {
  const data = new FormData();
  for (const file of files) data.append("files", file);
  return parse(await request("/api/import", { method: "POST", body: data }));
}

export function queryString(params: Record<string, string | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function money(n: number | null | undefined) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  const formatted = Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 });
  return n < 0 ? `\u2212$${formatted}` : `$${formatted}`;
}

export function signedMoney(n: number | null | undefined) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  return n > 0 ? `+${money(n)}` : money(n);
}

export function pct(n: number | null | undefined) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  const body = `${Math.abs(n * 100).toFixed(1)}%`;
  if (n > 0) return `+${body}`;
  if (n < 0) return `\u2212${body}`;
  return body;
}

/**
 * Largest mover that actually matches the label: a positive contribution must
 * be above zero and a negative one below zero. Returns undefined when every
 * slice moved the other way, so the UI shows n/a instead of a mislabelled KPI.
 */
export function topMover(rows: Slice[], direction: "positive" | "negative"): Slice | undefined {
  const matching = rows.filter((row) => (direction === "positive" ? row.delta > 0 : row.delta < 0));
  matching.sort((a, b) =>
    direction === "positive" ? b.delta - a.delta : a.delta - b.delta,
  );
  return matching[0];
}
