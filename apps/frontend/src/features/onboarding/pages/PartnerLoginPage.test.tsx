import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PartnerLoginPage from "./PartnerLoginPage";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/stores/auth", () => ({ useAuth: vi.fn(), getAccessToken: () => null }));
vi.mock("../api", () => ({ partnersApi: mocks.api }));
vi.mock("../metadata", () => ({ useOnboardingMetadata: vi.fn() }));
vi.mock("../firebase", () => { throw new Error("Mitra login must not load Firebase"); });

let view: ReactTestRenderer;
beforeEach(async () => {
  vi.resetAllMocks();
  mocks.api.mockResolvedValue({ signedIn: true });
  vi.stubGlobal("FormData", class { get(key: string) { return key === "password" ? "Test-password-123" : key === "code" ? "123456" : null; } });
  await act(async () => { view = create(<MemoryRouter initialEntries={["/mitra/login"]}><Routes><Route path="/mitra/login" element={<PartnerLoginPage />} /><Route path="/mitra/dashboard" element={<p>Private dashboard</p>} /></Routes></MemoryRouter>); });
  act(() => { view.root.findByProps({ id: "mitra-email" }).props.onChange({ target: { value: "mitra@example.com" } }); });
});
afterEach(() => { act(() => view.unmount()); vi.unstubAllGlobals(); });
async function submit() {
  await act(async () => { await view.root.findByType("form").props.onSubmit({ preventDefault() {}, currentTarget: {} }); });
}

it("uses only native email and password and opens the Mitra dashboard", async () => {
  const html = JSON.stringify(view.toJSON());
  expect(html).not.toMatch(/Google|Metode masuk|Kirim verifikasi email/);
  expect(view.root.findAllByType("a").some(a => a.props.href === "/mitra/daftar")).toBe(true);
  await submit();
  expect(mocks.api).toHaveBeenCalledWith("/login", { email: "mitra@example.com", password: "Test-password-123" });
  expect(JSON.stringify(view.toJSON())).toContain("Private dashboard");
});
it("keeps failed login on the form", async () => {
  mocks.api.mockRejectedValueOnce(new Error("offline"));
  await submit();
  expect(view.root.findByProps({ role: "alert" }).children.join("")).toContain("Belum dapat masuk");
  expect(JSON.stringify(view.toJSON())).not.toContain("Private dashboard");
});
it("provides an account-support link instead of Firebase password recovery", () => {
  expect(view.root.findAllByType("a").some(a => a.props.href?.startsWith("mailto:") && a.props.href.includes("mitra%40example.com"))).toBe(true);
});
it("requests the existing native authenticator code before completing login", async () => {
  mocks.api.mockResolvedValueOnce({ next: "authenticator_code" });
  await submit();
  expect(view.root.findByProps({ id: "mitra-code" })).toBeTruthy();
  expect(JSON.stringify(view.toJSON())).not.toContain("Private dashboard");
  await submit();
  expect(mocks.api).toHaveBeenLastCalledWith("/login", { email: "mitra@example.com", password: "Test-password-123", code: "123456" });
  expect(JSON.stringify(view.toJSON())).toContain("Private dashboard");
});
it("keeps authenticator recovery codes visible until acknowledged", async () => {
  mocks.api.mockResolvedValueOnce({ signedIn: true, recoveryCodes: ["fixture-recovery-code"] });
  await submit();
  expect(JSON.stringify(view.toJSON())).toContain("fixture-recovery-code");
  expect(JSON.stringify(view.toJSON())).not.toContain("Private dashboard");
  await act(async () => { view.root.findByType("button").props.onClick(); });
  expect(JSON.stringify(view.toJSON())).toContain("Private dashboard");
});
it("submits the native authenticator enrollment challenge with its code", async () => {
  mocks.api.mockResolvedValueOnce({ next: "setup_authenticator", enrollment: {
    challenge: "fixture-challenge", secret: "FIXTUREKEY", url: "otpauth://totp/NexKop?secret=FIXTUREKEY"
  } });
  await submit();
  expect(JSON.stringify(view.toJSON())).toContain("FIXTUREKEY");
  await submit();
  expect(mocks.api).toHaveBeenLastCalledWith("/login", { email: "mitra@example.com", password: "Test-password-123",
    enrollment: { challenge: "fixture-challenge", code: "123456" } });
  expect(JSON.stringify(view.toJSON())).toContain("Private dashboard");
});
