import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ALL_UNITS } from "@/lib/unit";
import { LoansDashboardPage } from "./LoansDashboardPage";

const mocks = vi.hoisted(() => ({ query: vi.fn(), page: vi.fn(), unit: "" }));
vi.mock("@/stores/unit-scope", () => ({
  useUnitScope: (select: (state: { unitId: string }) => unknown) => select({ unitId: mocks.unit })
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => { mocks.query(options); return { data: undefined, isPending: false }; },
  useQueryClient: () => ({}), keepPreviousData: (value: unknown) => value
}));
vi.mock("@/api/client", () => ({ apiFetch: vi.fn(), apiFetchPage: mocks.page }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ can: () => false }) }));
vi.mock("@/features/financial-approval/FinancialApprovalList", () => ({
  FinancialApprovalList: () => null, useApprovalQueue: () => ({ data: undefined })
}));

afterEach(() => { vi.clearAllMocks(); });

describe("KOL loan list filters", () => {
  it.each([ALL_UNITS, "selected-unit"])("sends the KOL, active status and unit scope (%s) to the API", async (unitId) => {
    mocks.unit = unitId;
    renderToString(<MemoryRouter initialEntries={[`/loans?kolCategory=MACET&status=ACTIVE${unitId === ALL_UNITS ? "" : `&unitId=${encodeURIComponent(unitId)}`}`]}><LoansDashboardPage /></MemoryRouter>);
    const query = mocks.query.mock.calls.map(([options]) => options).find((options) => typeof options.queryKey[1] === "object");
    await query.queryFn();
    const params = new URL(mocks.page.mock.calls[0]![0], "https://example.test").searchParams;
    expect(params.get("kolCategory")).toBe("MACET");
    expect(params.get("status")).toBe("ACTIVE");
    expect(params.get("unitId")).toBe(unitId === ALL_UNITS ? null : unitId);
  });
});
