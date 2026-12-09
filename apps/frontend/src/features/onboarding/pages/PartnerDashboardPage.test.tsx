import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiRequestError } from "@/api/client";
import PartnerDashboardPage from "./PartnerDashboardPage";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/stores/auth", () => ({ useAuth: vi.fn(), getAccessToken: () => null }));
vi.mock("@tanstack/react-query", () => ({ useQuery: mocks.query, useQueryClient: () => ({ removeQueries: vi.fn() }) }));
vi.mock("../metadata", () => ({ useOnboardingMetadata: vi.fn() }));
const data = { name: "Mitra Uji", code: "NEX-TEST", commissionRate: "0.2", commissionMonths: 12, referredTenants: 0, commissionPaid: "0", commissionOutstanding: "0", referrals: [], commissions: [], payouts: [] };
beforeEach(() => { vi.stubGlobal("window", { location: { origin: "https://portal.example" } }); mocks.query.mockReturnValue({ data, isPending: false, isError: false }); });
afterEach(() => { vi.unstubAllGlobals(); });
const render = () => renderToString(<MemoryRouter><PartnerDashboardPage /></MemoryRouter>);
it("offers the existing registration path with the authenticated partner's code", () => {
  const html = render();
  expect(html).toContain('href="/register?ref=NEX-TEST"');
  expect(html).toContain("https://portal.example/register?ref=NEX-TEST");
  expect(html).toContain("Selamat datang, Mitra Uji");
  expect(html).toContain("Belum ada koperasi referensi");
  expect(mocks.query.mock.calls.at(-1)![0]).toMatchObject({ queryKey: ["mitra", "dashboard"], gcTime: 0 });
});
it("shows a loading state without inventing financial totals", () => {
  mocks.query.mockReturnValue({ isPending: true });
  const html = render();
  expect(html).toContain("Memuat data mitra");
  expect(html).not.toContain("Rp");
});
it("offers retry after a transient failure", () => {
  mocks.query.mockReturnValue({ isError: true });
  expect(render()).toContain("Coba lagi");
});
it("does not render stale partner data after an unauthorized response", () => {
  mocks.query.mockReturnValue({ data, error: new ApiRequestError("expired", "UNAUTHORIZED", 401) });
  expect(render()).not.toContain("NEX-TEST");
});
