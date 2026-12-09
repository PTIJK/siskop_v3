import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { act, create, type ReactTestRenderer, type ReactTestInstance } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiRequestError } from "@/api/client";
import PartnerDashboardPage from "./PartnerDashboardPage";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/stores/auth", () => ({ useAuth: vi.fn(), getAccessToken: () => null }));
vi.mock("@tanstack/react-query", () => ({ useQuery: mocks.query, useQueryClient: () => ({ removeQueries: vi.fn() }) }));
vi.mock("../metadata", () => ({ useOnboardingMetadata: vi.fn() }));
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ theme: "light", toggle: vi.fn() }) }));
const data = { name: "Mitra Uji", code: "NEX-TEST", commissionRate: "0.2", commissionMonths: 12, referredTenants: 0, commissionPaid: "0", commissionOutstanding: "0", referrals: [], commissions: [], payouts: [] };
beforeEach(() => { vi.stubGlobal("window", { location: { origin: "https://portal.example" } }); mocks.query.mockReturnValue({ data, isPending: false, isError: false }); });
let view: ReactTestRenderer | undefined;
afterEach(() => { if (view) act(() => view!.unmount()); view = undefined; vi.unstubAllGlobals(); });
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

function Destination() { return <p>{useLocation().search}</p>; }
const tree = () => <MemoryRouter initialEntries={["/mitra/dashboard"]}><Routes>
  <Route path="/mitra/dashboard" element={<PartnerDashboardPage />} />
  <Route path="/mitra/login" element={<p>Masuk portal mitra</p>} />
  <Route path="/register" element={<Destination />} />
</Routes></MemoryRouter>;
function content(node: ReactTestInstance): string {
  return node.children.map(child => typeof child === "string" ? child : content(child)).join("");
}
function open(label: string) {
  act(() => { view!.root.findAllByType("button").find(node => content(node).trim().startsWith(label))!.props.onClick(); });
}
it("redirects an already rendered dashboard after session expiry without changing hook order", () => {
  act(() => { view = create(tree()); });
  mocks.query.mockReturnValue({ data, error: new ApiRequestError("expired", "UNAUTHORIZED", 401) });
  expect(() => act(() => { view!.update(tree()); })).not.toThrow();
  expect(JSON.stringify(view!.toJSON())).toContain("Masuk portal mitra");
  expect(JSON.stringify(view!.toJSON())).not.toContain("Mitra Uji");
});
it("uses the complete existing registration flow with the partner code", () => {
  act(() => { view = create(tree()); });
  open("Daftarkan Koperasi");
  expect(JSON.stringify(view!.toJSON())).toContain("?ref=NEX-TEST");
});
it("shows active koperasi as active even when their stored pipeline stage is pending", () => {
  mocks.query.mockReturnValue({ data: { ...data, referrals: [{ id: "a", tenant: { id: "a", name: "Koperasi Aktif", isActive: true }, pipelineStage: "PENDING_CMO", attributedAt: "2026-12-01T00:00:00Z" }] } });
  act(() => { view = create(tree()); });
  open("Koperasi Saya");
  const row = view!.root.findAllByType("tr").find(node => node.props.onClick)!;
  expect(content(row)).toContain("Aktif");
  expect(content(row)).not.toContain("Menunggu Review CMO");
});
it("matches each payout only to commissions carrying its payout ID", () => {
  const tenant = (name: string) => ({ id: name, name });
  const payout = (id: string) => ({ id, number: id, status: "PAID", grossAmount: "100", taxWithheld: "0", netAmount: "100", periodEnd: "2026-12-01T00:00:00Z", paidAt: "2026-12-02T00:00:00Z", createdAt: "2026-12-01T00:00:00Z", commissionCount: 1 });
  mocks.query.mockReturnValue({ data: { ...data, commissions: [
    { id: "ca", tenant: tenant("Koperasi A"), payoutId: "A", status: "PAID" },
    { id: "cb", tenant: tenant("Koperasi B"), payoutId: "B", status: "PAID" }
  ], payouts: [payout("A"), payout("B")] } });
  act(() => { view = create(tree()); });
  open("Komisi & Pembayaran");
  const rows = view!.root.findAllByType("tr").filter(node => node.props.onClick);
  expect(rows).toHaveLength(2);
  expect(content(rows[0]!)).toContain("Koperasi A");
  expect(content(rows[0]!)).not.toContain("Koperasi B");
  expect(content(rows[1]!)).toContain("Koperasi B");
  expect(content(rows[1]!)).not.toContain("Koperasi A");
});
