import { createFileRoute } from "@tanstack/react-router";
import { DashboardExperience } from "@/components/revenue/dashboard-experience";

type DashboardSearch = { from?: "workspace" };

export const Route = createFileRoute("/dashboard")({
  validateSearch: (search: Record<string, unknown>): DashboardSearch => ({
    from: search.from === "workspace" ? "workspace" : undefined,
  }),
  component: DashboardRoute,
});

function DashboardRoute() {
  const search = Route.useSearch();
  return <DashboardExperience cameFromWorkspace={search.from === "workspace"} />;
}
