import { useQuery } from "@tanstack/react-query";
import type { RegistrationApplicationList } from "@siskop/types";
import { apiFetch } from "@/api/client";

/** How many registrations await a decision; drives the sidebar badge. */
export function usePendingRegistrations(enabled: boolean): number {
  const { data } = useQuery({
    // Shares the list's prefix so one invalidation refreshes both after a decision.
    queryKey: ["platform", "registrations", "pending-count"],
    queryFn: () => apiFetch<RegistrationApplicationList>("/platform/registrations?pageSize=1"),
    enabled,
    refetchInterval: 60_000
  });
  return data?.pendingCount ?? 0;
}
