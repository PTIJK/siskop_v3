import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import type {
  CapitalDashboard,
  DashboardFinances,
  DashboardSummary,
  GrowthPoint,
  LoanQualityDashboard,
  MemberRegistrationRequest,
  PasarDashboard
} from "@siskop/types";
import { apiFetch, apiFetchPage, ApiRequestError } from "@/api/client";
import { buildAiSuggestions } from "@/lib/aiSuggestions";
import { ALL_UNITS } from "@/lib/unit";
import { useUnitScope } from "@/stores/unit-scope";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UnitSelector } from "@/components/layout/Topbar";
import { useAccessibleUnits } from "@/hooks/useAccessibleUnits";
import { usePermissions } from "@/hooks/usePermissions";
import { useEntitlements, useSubscription } from "@/hooks/useEntitlements";
import { buildAttentionItems } from "./attention";
import { TenantDashboardView } from "./TenantDashboardView";

const OPERATIONS_REFRESH_MS = 30_000;
const MANAGEMENT_STALE_MS = 24 * 60 * 60_000;

export function DashboardPage() {
  const queryClient = useQueryClient();

  const { data: units } = useAccessibleUnits();
  const unitId = useUnitScope((s) => s.unitId);
  const { can } = usePermissions();
  const { isLocked, isLoading: entitlementsLoading } = useEntitlements();
  const subscription = useSubscription();
  const unitQuery = unitId === ALL_UNITS ? "" : `?unitId=${encodeURIComponent(unitId)}`;

  const summaryQuery = useQuery({
    queryKey: ["dashboard", "summary", unitId],
    queryFn: () => apiFetch<DashboardSummary>(`/dashboard/summary${unitQuery}`),
    refetchInterval: OPERATIONS_REFRESH_MS
  });
  const canSeeFinances = can("reports", "read");
  const financesQuery = useQuery({
    queryKey: ["dashboard", "finances", unitId],
    queryFn: () => apiFetch<DashboardFinances>(`/dashboard/finances${unitQuery}`),
    enabled: canSeeFinances,
    refetchInterval: OPERATIONS_REFRESH_MS
  });
  const growthQuery = useQuery({
    queryKey: ["dashboard", "growth", unitId],
    queryFn: () => apiFetch<GrowthPoint[]>(`/dashboard/growth${unitQuery}`),
    staleTime: MANAGEMENT_STALE_MS
  });
  const capitalQuery = useQuery({
    queryKey: ["dashboard", "capital", unitId],
    queryFn: () => apiFetch<CapitalDashboard>(`/dashboard/capital${unitQuery}`),
    staleTime: MANAGEMENT_STALE_MS
  });
  const qualityQuery = useQuery({
    queryKey: ["dashboard", "loan-quality", unitId],
    queryFn: () => apiFetch<LoanQualityDashboard>(`/dashboard/loan-quality${unitQuery}`),
    refetchInterval: OPERATIONS_REFRESH_MS
  });
  const pasarQuery = useQuery({
    queryKey: ["dashboard", "pasar"],
    queryFn: () => apiFetch<PasarDashboard>("/dashboard/pasar"),
    enabled: !entitlementsLoading && !isLocked("unit_pasar"),
    refetchInterval: OPERATIONS_REFRESH_MS,
    retry: (count, err) => (err instanceof ApiRequestError && err.code === "FEATURE_NOT_ENTITLED" ? false : count < 3)
  });
  const registrationsQuery = useQuery({
    queryKey: ["members", "registration-requests", "pending-count"],
    queryFn: () => apiFetchPage<MemberRegistrationRequest[]>("/members/registration-requests?status=PENDING&page=1&limit=1"),
    enabled: can("members", "read") && !entitlementsLoading && !isLocked("self_registration"),
    refetchInterval: OPERATIONS_REFRESH_MS,
    retry: false
  });

  const summary = summaryQuery.data;
  const finances = financesQuery.data;
  const capital = capitalQuery.data;
  const quality = qualityQuery.data;
  const pasar = pasarQuery.data;
  const growth = growthQuery.data ?? [];
  const pendingRegistrations = registrationsQuery.data?.meta.total;
  const canSeeLoans = can("loans", "read");

  const suggestions = buildAiSuggestions(
    summary,
    growth.map((g) => ({ month: g.month, value: parseFloat(g.disbursement) })),
    growth.map((g) => ({ month: g.month, value: parseFloat(g.repayment) })),
    { capital, loanQuality: quality }
  );

  const attentionItems = buildAttentionItems({
    summary,
    quality,
    capital,
    pasar,
    subscription: subscription.data,
    pendingRegistrations,
    canSeeLoans,
    route: (href, feature) => (feature && isLocked(feature) ? `/langganan?fitur=${feature}` : href)
  });

  const selectionLabel = units?.find((unit) => unit.id === unitId)?.name ?? "Semua unit";

  const header = (
    <PageHeader
      title="Beranda"
      description={`Ringkasan eksekutif koperasi (${selectionLabel})`}
      actions={
        <div className="flex items-center gap-2">
          <UnitSelector />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void queryClient.invalidateQueries({ queryKey: ["dashboard"] })}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Perbarui
          </Button>
        </div>
      }
    />
  );

  if (summaryQuery.isPending) {
    return (
      <div className="space-y-5">
        {header}
        <Skeleton className="h-12 w-full" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Skeleton className="h-[340px]" />
          <Skeleton className="h-[340px]" />
        </div>
      </div>
    );
  }

  return (
    <TenantDashboardView
      header={header}
      attention={attentionItems}
      summary={summary}
      finances={finances}
      quality={quality}
      capital={capital}
      pasar={pasar}
      growth={growth}
      suggestions={suggestions}
      canSeeLoans={canSeeLoans}
      unitId={unitId === ALL_UNITS ? undefined : unitId}
    />
  );
}
