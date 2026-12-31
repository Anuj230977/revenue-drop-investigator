import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  activateImport,
  askAnalyst,
  ensureDemo,
  fetchGroqStatus,
  loadDemo,
  loadImports,
  loadQuality,
  runAnalysis,
  uploadCsvs,
  type Analysis,
  type ExplainResult,
  type ImportRecord,
  type Quality,
} from "@/lib/revenue/api";
import type { WorkspaceTab } from "./sidebar";

export type RevenueWorkspaceContextValue = {
  tab: WorkspaceTab;
  setTab: Dispatch<SetStateAction<WorkspaceTab>>;
  analysis: Analysis | null;
  quality: Quality | null;
  imports: ImportRecord[];
  error: string | null;
  analystError: string | null;
  loading: boolean;
  booting: boolean;
  baseline: string | null;
  current: string | null;
  category: string;
  stateName: string;
  status: string;
  question: string;
  setQuestion: Dispatch<SetStateAction<string>>;
  answer: ExplainResult | null;
  asking: boolean;
  busy: string | null;
  groqConfigured: boolean | null;
  collapsed: boolean;
  toggleCollapsed: () => void;
  mobileOpen: boolean;
  setMobileOpen: Dispatch<SetStateAction<boolean>>;
  monthsPinned: boolean;
  handleResetFilters: () => void;
  reloadDataset: () => Promise<void>;
  handleBaselineChange: (value: string) => void;
  handleCurrentChange: (value: string) => void;
  handleCategoryChange: (value: string) => void;
  handleStateChange: (value: string) => void;
  handleStatusChange: (value: string) => void;
  askAi: () => Promise<void>;
  askRule: () => Promise<void>;
  handleUpload: (files: File[]) => Promise<void>;
  handleLoadDemo: () => Promise<void>;
  handleActivateImport: (id: string) => Promise<void>;
};

const RevenueWorkspaceContext = createContext<RevenueWorkspaceContextValue | null>(null);

function message(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function RevenueWorkspaceProvider({ children }: { children: ReactNode }) {
  const [tab, setTab] = useState<WorkspaceTab>("overview");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [quality, setQuality] = useState<Quality | null>(null);
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [analystError, setAnalystError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [booting, setBooting] = useState(true);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [category, setCategory] = useState("all");
  const [stateName, setStateName] = useState("all");
  const [status, setStatus] = useState("delivered");
  const [question, setQuestion] = useState(
    "Why did revenue change compared with the previous month?",
  );
  const [answer, setAnswer] = useState<ExplainResult | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [groqConfigured, setGroqConfigured] = useState<boolean | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const requestSeq = useRef(0);
  const bootSeq = useRef(0);
  // True only after the user explicitly picks a month. Filter changes while
  // months are on auto must send null months so the backend picks the last two
  // complete months for the new filter instead of reusing stale months.
  const monthsPinned = useRef(false);

  async function refresh(next?: {
    baseline?: string | null;
    current?: string | null;
    category?: string;
    state?: string;
    status?: string;
  }) {
    const monthArgsProvided = next?.baseline !== undefined || next?.current !== undefined;
    const keepMonths = monthArgsProvided || monthsPinned.current;
    const body = {
      baseline_month:
        next?.baseline === undefined ? (keepMonths ? baseline : null) : next.baseline,
      current_month:
        next?.current === undefined ? (keepMonths ? current : null) : next.current,
      category: next?.category ?? category,
      state: next?.state ?? stateName,
      statuses: [next?.status ?? status],
    };
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    setAnalystError(null);
    setAnswer(null);
    setAsking(false);
    try {
      const result = await runAnalysis(body);
      if (seq !== requestSeq.current) return;
      setAnalysis(result);
      if (result.comparison) {
        setBaseline(result.comparison.baseline_month);
        setCurrent(result.comparison.current_month);
      } else if (!monthsPinned.current) {
        setBaseline(null);
        setCurrent(null);
      }
      try {
        const [nextQuality, history] = await Promise.all([loadQuality(), loadImports()]);
        if (seq !== requestSeq.current) return;
        setQuality(nextQuality);
        setImports(history.imports);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        setError(
          `Analysis loaded, but data quality and import history failed to load. ${message(err, "")}`.trim(),
        );
      }
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(message(err, "The analysis service is unavailable."));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }

  function resetFilters() {
    monthsPinned.current = false;
    setCategory("all");
    setStateName("all");
    setStatus("delivered");
    setBaseline(null);
    setCurrent(null);
    setAnalystError(null);
  }

  function handleResetFilters() {
    resetFilters();
    void refresh({ baseline: null, current: null, category: "all", state: "all", status: "delivered" });
  }

  async function reloadDataset() {
    setBooting(true);
    setError(null);
    const bSeq = ++bootSeq.current;
    try {
      await ensureDemo();
      resetFilters();
      await refresh({ baseline: null, current: null, category: "all", state: "all", status: "delivered" });
      if (bSeq !== bootSeq.current) return;
      try {
        const groqStatus = await fetchGroqStatus();
        if (bSeq !== bootSeq.current) return;
        setGroqConfigured(groqStatus.configured);
      } catch {
        // Groq status is informational; default to not configured on failure.
        if (bSeq !== bootSeq.current) return;
        setGroqConfigured(false);
      }
    } catch (err) {
      setError(message(err, "The analysis service is unavailable."));
    } finally {
      if (bSeq === bootSeq.current) setBooting(false);
      if (bSeq === bootSeq.current) setLoading(false);
    }
  }

  async function ask(mode: "ai" | "rule") {
    if (!analysis?.comparison) return;
    const activeComparison = analysis.comparison;
    const seq = ++requestSeq.current;
    setAsking(true);
    setAnswer(null);
    setAnalystError(null);
    try {
      const result = await askAnalyst({
        question: mode === "rule" ? `rule: ${question}` : question,
        baseline_month: activeComparison.baseline_month,
        current_month: activeComparison.current_month,
        statuses: [status],
        category,
        state: stateName,
      });
      if (seq !== requestSeq.current) return;
      setAnswer(result);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setAnalystError(
        err instanceof Error
          ? err.message
          : mode === "rule"
            ? "Rule-based analysis failed."
            : "AI Analyst request failed.",
      );
    } finally {
      if (seq === requestSeq.current) setAsking(false);
    }
  }

  useEffect(() => {
    void reloadDataset();
    return () => {
      // Invalidate any in-flight response when the app shell unmounts.
      requestSeq.current += 1;
    };
    // Initial load only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileOpen]);

  function handleBaselineChange(value: string) {
    monthsPinned.current = true;
    setBaseline(value);
    void refresh({ baseline: value });
  }

  function handleCurrentChange(value: string) {
    monthsPinned.current = true;
    setCurrent(value);
    void refresh({ current: value });
  }

  function handleCategoryChange(value: string) {
    setCategory(value);
    void refresh({ category: value });
  }

  function handleStateChange(value: string) {
    setStateName(value);
    void refresh({ state: value });
  }

  function handleStatusChange(value: string) {
    setStatus(value);
    void refresh({ status: value });
  }

  async function handleUpload(files: File[]) {
    setBusy("upload");
    setError(null);
    try {
      await uploadCsvs(files);
      resetFilters();
      await refresh({ baseline: null, current: null, category: "all", state: "all", status: "delivered" });
    } catch (err) {
      setError(message(err, "Upload failed."));
    } finally {
      setBusy(null);
    }
  }

  async function handleLoadDemo() {
    setBusy("demo");
    setError(null);
    try {
      await loadDemo();
      resetFilters();
      await refresh({ baseline: null, current: null, category: "all", state: "all", status: "delivered" });
    } catch (err) {
      setError(message(err, "Could not load demo data."));
    } finally {
      setBusy(null);
    }
  }

  async function handleActivateImport(id: string) {
    setBusy(id);
    setError(null);
    try {
      await activateImport(id);
      resetFilters();
      await refresh({ baseline: null, current: null, category: "all", state: "all", status: "delivered" });
    } catch (err) {
      setError(message(err, "Could not switch dataset."));
    } finally {
      setBusy(null);
    }
  }

  const value: RevenueWorkspaceContextValue = {
    tab,
    setTab,
    analysis,
    quality,
    imports,
    error,
    analystError,
    loading,
    booting,
    baseline,
    current,
    category,
    stateName,
    status,
    question,
    setQuestion,
    answer,
    asking,
    busy,
    groqConfigured,
    collapsed,
    toggleCollapsed: () => setCollapsed((previous) => !previous),
    mobileOpen,
    setMobileOpen,
    monthsPinned: monthsPinned.current,
    handleResetFilters,
    reloadDataset,
    handleBaselineChange,
    handleCurrentChange,
    handleCategoryChange,
    handleStateChange,
    handleStatusChange,
    askAi: () => ask("ai"),
    askRule: () => ask("rule"),
    handleUpload,
    handleLoadDemo,
    handleActivateImport,
  };

  return <RevenueWorkspaceContext.Provider value={value}>{children}</RevenueWorkspaceContext.Provider>;
}

export function useRevenueWorkspace(): RevenueWorkspaceContextValue {
  const context = useContext(RevenueWorkspaceContext);
  if (!context) {
    throw new Error("useRevenueWorkspace must be used inside RevenueWorkspaceProvider.");
  }
  return context;
}
