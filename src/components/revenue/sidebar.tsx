import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ChartSpline,
  ChevronDown,
  Download,
  Filter,
  LayoutDashboard,
  LineChart as LineChartIcon,
  Loader2,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tags,
  X,
} from "lucide-react";
import type { Analysis } from "@/lib/revenue/api";
import type { IconComponent } from "./ui";

export type WorkspaceTab =
  | "overview"
  | "revenue"
  | "categories"
  | "regions"
  | "analyst"
  | "quality"
  | "exports";

type NavItem = {
  id: WorkspaceTab | "dashboard";
  label: string;
  description: string;
  icon: IconComponent;
};

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Workspace",
    items: [
      { id: "overview", label: "Overview", description: "Comparison summary and monthly history", icon: LayoutDashboard },
      { id: "dashboard", label: "Dashboard", description: "KPIs, trends and current-month contributions", icon: ChartSpline },
    ],
  },
  {
    label: "Breakdowns",
    items: [
      { id: "revenue", label: "Revenue", description: "Volume and AOV decomposition", icon: LineChartIcon },
      { id: "categories", label: "Categories", description: "Category contribution to the change", icon: Tags },
      { id: "regions", label: "Regions", description: "State contribution to the change", icon: MapPin },
    ],
  },
  {
    label: "Investigate",
    items: [
      { id: "analyst", label: "AI analyst", description: "Ask about the active comparison", icon: Sparkles },
    ],
  },
  {
    label: "Data",
    items: [
      { id: "quality", label: "Data quality", description: "Imports, validation and definitions", icon: ShieldCheck },
      { id: "exports", label: "Exports", description: "Reports, bundles and CSV downloads", icon: Download },
    ],
  },
];

export type SidebarProps = {
  tab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  analysis: Analysis | null;
  baseline: string | null;
  current: string | null;
  category: string;
  stateName: string;
  status: string;
  completeMonths: string[];
  monthsSelectable: boolean;
  monthPlaceholder: string | null;
  activeFilterCount: number;
  hasCustomFilters: boolean;
  loading: boolean;
  onBaselineChange: (value: string) => void;
  onCurrentChange: (value: string) => void;
  onCategoryChange: (value: string) => void;
  onStateChange: (value: string) => void;
  onStatusChange: (value: string) => void;
  onReset: () => void;
};

function SidebarField({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[11px] font-medium text-white/65">
        {label}
      </label>
      {children}
    </div>
  );
}

const selectClass =
  "sidebar-select h-11 w-full min-w-0 rounded-lg border border-white/10 bg-sidebar-soft px-2.5 text-[13px] text-white/90 outline-none transition focus:border-[#8fe0ce]/60 focus:ring-2 focus:ring-[#8fe0ce]/15 disabled:cursor-not-allowed disabled:opacity-45 lg:h-9";

export function Sidebar({
  tab,
  onSelectTab,
  collapsed,
  onToggleCollapsed,
  mobileOpen,
  onCloseMobile,
  analysis,
  baseline,
  current,
  category,
  stateName,
  status,
  completeMonths,
  monthsSelectable,
  monthPlaceholder,
  activeFilterCount,
  hasCustomFilters,
  loading,
  onBaselineChange,
  onCurrentChange,
  onCategoryChange,
  onStateChange,
  onStatusChange,
  onReset,
}: SidebarProps) {
  const [filtersOpen, setFiltersOpen] = useState(true);
  return (
    <>
      {mobileOpen ? (
        <button
          type="button"
          aria-label="Close navigation drawer"
          className="fixed inset-0 z-40 bg-[#081411]/55 backdrop-blur-[2px] lg:hidden"
          onClick={onCloseMobile}
        />
      ) : null}
      <aside
        id="app-sidebar"
        aria-label="Navigation and global filters"
        className={`fixed inset-y-0 left-0 z-50 flex w-[284px] max-w-[88vw] flex-col border-r border-sidebar-line bg-sidebar text-white shadow-2xl transition-[transform,width,visibility] duration-300 ease-out lg:visible lg:translate-x-0 lg:shadow-none ${
          mobileOpen ? "visible translate-x-0" : "invisible -translate-x-full"
        } ${collapsed ? "lg:w-[76px]" : "lg:w-[272px]"}`}
      >
        <div className="flex h-16 shrink-0 items-center gap-3 border-b border-sidebar-line px-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#8fe0ce] text-sidebar shadow-[0_8px_20px_-10px_rgba(143,224,206,0.7)]">
            <ChartSpline className="h-[18px] w-[18px]" strokeWidth={2.1} />
          </span>
          <div className={`min-w-0 flex-1 ${collapsed ? "lg:hidden" : ""}`}>
            <p className="text-[10px] font-semibold tracking-[0.2em] text-[#8fe0ce] uppercase">Ledgerline</p>
            <p className="truncate text-[14px] leading-tight font-semibold text-white">Revenue Drop Investigator</p>
          </div>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={onCloseMobile}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-white/60 transition hover:bg-white/10 hover:text-white lg:hidden"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <nav aria-label="Sections" className="sidebar-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="flex flex-col gap-3">
            {NAV_GROUPS.map((group) => (
              <div key={group.label}>
                <p
                  className={`px-3 pb-1.5 text-[10px] font-semibold tracking-[0.16em] text-white/35 uppercase ${
                    collapsed ? "lg:hidden" : ""
                  }`}
                >
                  {group.label}
                </p>
                <div className="flex flex-col gap-0.5">
                  {group.items.map((item) => {
                    const active = item.id !== "dashboard" && tab === item.id;
                    const Icon = item.icon;
                    const itemClass = `group relative flex h-10 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium transition-colors lg:h-9 ${
                      collapsed ? "lg:justify-center lg:px-0" : ""
                    } ${
                      active
                        ? "bg-white/[0.09] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]"
                        : "text-white/65 hover:bg-white/[0.055] hover:text-white"
                    }`;
                    const content = (
                      <>
                        {active ? (
                          <span className="absolute top-1/2 left-0 h-5 w-0.5 -translate-y-1/2 rounded-full bg-[#8fe0ce]" />
                        ) : null}
                        <Icon
                          className={`h-[18px] w-[18px] shrink-0 ${active ? "text-[#8fe0ce]" : "text-white/55 group-hover:text-white/80"}`}
                          strokeWidth={1.8}
                        />
                        <span className={`truncate ${collapsed ? "lg:hidden" : ""}`}>{item.label}</span>
                      </>
                    );
                    const tabId = item.id;
                    if (tabId === "dashboard") {
                      return (
                        <Link
                          key={item.id}
                          to="/dashboard"
                          search={{ from: "workspace" }}
                          onClick={onCloseMobile}
                          aria-label={item.label}
                          title={collapsed ? `${item.label} — ${item.description}` : item.description}
                          className={itemClass}
                        >
                          {content}
                        </Link>
                      );
                    }
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectTab(tabId)}
                        aria-current={active ? "page" : undefined}
                        aria-label={item.label}
                        title={collapsed ? `${item.label} — ${item.description}` : item.description}
                        className={itemClass}
                      >
                        {content}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </nav>

          <section
            aria-label="Global filters"
            className={`shrink-0 border-t border-sidebar-line px-3 ${filtersOpen ? "py-3" : "py-2"} ${collapsed ? "lg:hidden" : ""}`}
          >
            <div className={`flex items-center justify-between gap-2 px-1 ${filtersOpen ? "mb-2" : ""}`}>
              <h2 className="min-w-0">
                <button
                  type="button"
                  onClick={() => setFiltersOpen((open) => !open)}
                  aria-expanded={filtersOpen}
                  aria-controls="global-filters-panel"
                  title={filtersOpen ? "Collapse global filters" : "Expand global filters"}
                  className="-mx-1.5 flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left outline-none transition-colors hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-[#8fe0ce]/50"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[#8fe0ce]" />
                  <span className="truncate text-[10px] font-semibold tracking-[0.16em] text-white/70 uppercase">
                    Global filters
                  </span>
                  {activeFilterCount > 0 ? (
                    <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[#8fe0ce]/15 px-1 text-[10px] font-semibold text-[#8fe0ce]">
                      {activeFilterCount}
                    </span>
                  ) : null}
                  <ChevronDown
                    aria-hidden="true"
                    className={`h-3.5 w-3.5 shrink-0 text-white/50 transition-transform duration-200 ease-out motion-reduce:transition-none ${
                      filtersOpen ? "rotate-180" : "rotate-0"
                    }`}
                  />
                </button>
              </h2>
              <button
                type="button"
                onClick={onReset}
                disabled={!hasCustomFilters}
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-white/60 transition hover:bg-white/10 hover:text-white disabled:cursor-default disabled:opacity-35"
                title="Reset all global filters"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>

            <div
              id="global-filters-panel"
              aria-hidden={!filtersOpen}
              inert={!filtersOpen}
              className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                filtersOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
              }`}
            >
              <div className="min-h-0 overflow-hidden">
            <div className="rounded-xl border border-sidebar-line bg-white/[0.045] p-2.5">
              <div className="grid gap-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <SidebarField label="Baseline month" htmlFor="filter-baseline-month">
                    <select
                      id="filter-baseline-month"
                      className={selectClass}
                      value={baseline ?? analysis?.comparison?.baseline_month ?? ""}
                      onChange={(e) => onBaselineChange(e.target.value)}
                      disabled={!monthsSelectable}
                    >
                      {monthPlaceholder ? <option value="">{monthPlaceholder}</option> : null}
                      {completeMonths.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </SidebarField>
                  <SidebarField label="Comparison month" htmlFor="filter-comparison-month">
                    <select
                      id="filter-comparison-month"
                      className={selectClass}
                      value={current ?? analysis?.comparison?.current_month ?? ""}
                      onChange={(e) => onCurrentChange(e.target.value)}
                      disabled={!monthsSelectable}
                    >
                      {monthPlaceholder ? <option value="">{monthPlaceholder}</option> : null}
                      {completeMonths.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </SidebarField>
                </div>
                <SidebarField label="Category" htmlFor="filter-category">
                  <select
                    id="filter-category"
                    className={selectClass}
                    value={category}
                    onChange={(e) => onCategoryChange(e.target.value)}
                    disabled={!analysis}
                  >
                    <option value="all">All categories</option>
                    {(analysis?.filter_options.categories ?? []).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </SidebarField>
                <div className="grid grid-cols-2 gap-2">
                  <SidebarField label="State" htmlFor="filter-state">
                    <select
                      id="filter-state"
                      className={selectClass}
                      value={stateName}
                      onChange={(e) => onStateChange(e.target.value)}
                      disabled={!analysis}
                    >
                      <option value="all">All states</option>
                      {(analysis?.filter_options.states ?? []).map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </SidebarField>
                  <SidebarField label="Order status" htmlFor="filter-order-status">
                    <select
                      id="filter-order-status"
                      className={selectClass}
                      value={status}
                      onChange={(e) => onStatusChange(e.target.value)}
                      disabled={!analysis}
                    >
                      {(analysis?.filter_options.statuses ?? ["delivered"]).map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </SidebarField>
                </div>
              </div>

            </div>

            {loading ? (
              <div className="mt-2 flex items-center gap-2 px-1 text-[11px] text-white/55" role="status">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Updating analysis…
              </div>
            ) : null}
              </div>
            </div>
          </section>

          <div
            className={`hidden shrink-0 flex-col items-center gap-2 border-t border-sidebar-line px-3 py-3 ${
              collapsed ? "lg:flex" : ""
            }`}
          >
            <button
              type="button"
              onClick={onToggleCollapsed}
              title="Expand sidebar to edit global filters"
              aria-label="Expand sidebar to edit global filters"
              className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-sidebar-line bg-white/[0.045] text-white/70 transition hover:bg-white/10 hover:text-white"
            >
              <Filter className="h-4 w-4" />
              {activeFilterCount > 0 ? (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#8fe0ce] px-1 text-[9px] font-bold text-sidebar">
                  {activeFilterCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={onReset}
              disabled={!hasCustomFilters}
              title="Reset all global filters"
              aria-label="Reset all global filters"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-white/50 transition hover:bg-white/10 hover:text-white disabled:cursor-default disabled:opacity-30"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>

        <div className="shrink-0 border-t border-sidebar-line p-3">
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="hidden w-full items-center justify-center gap-2 rounded-lg px-2 py-2 text-xs font-medium text-white/55 transition hover:bg-white/[0.06] hover:text-white lg:flex"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <>
                <PanelLeftClose className="h-4 w-4" />
                <span>Collapse sidebar</span>
              </>
            )}
          </button>
        </div>
      </aside>
    </>
  );
}
