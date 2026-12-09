import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KOL_ORDER } from "@/components/shared/KOLBadge";
import { DashboardPage } from "./DashboardPage";

const mocks = vi.hoisted(() => ({ can: vi.fn(() => true) }));
vi.mock("@/api/client", () => ({ apiFetch: vi.fn(), apiFetchPage: vi.fn(), ApiRequestError: class extends Error {} }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ can: mocks.can }) }));
vi.mock("@/hooks/useEntitlements", () => ({
  useEntitlements: () => ({ isLocked: () => false, isLoading: false }),
  useSubscription: () => ({ data: undefined })
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    isPending: false,
    data: queryKey[1] === "loan-quality" ? {
      byKol: [{ category: "LANCAR", count: 1, outstanding: "1000000" }],
      totalOutstanding: "1000000", nplRatio: "0", ldr: null, topOverdue: []
    } : undefined
  })
}));

afterEach(() => { mocks.can.mockReturnValue(true); });
const render = () => renderToString(<MemoryRouter><DashboardPage /></MemoryRouter>);

describe("KOL dashboard drill-down", () => {
  it("links all five categories to active member loans, including empty categories", () => {
    const html = render();
    for (const category of KOL_ORDER) {
      expect(html).toContain(`href="/loans?kolCategory=${category}&amp;status=ACTIVE"`);
    }
  });

  it("does not offer loan drill-down without permission to read loans", () => {
    mocks.can.mockReturnValue(false);
    expect(render()).not.toContain('href="/loans?kolCategory=');
  });
});
