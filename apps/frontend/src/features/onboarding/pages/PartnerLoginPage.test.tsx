import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PartnerLoginPage from "./PartnerLoginPage";

const mocks = vi.hoisted(() => ({ api: vi.fn(), token: vi.fn(), clear: vi.fn(), verify: vi.fn(), reset: vi.fn() }));
vi.mock("@/stores/auth", () => ({ useAuth: vi.fn(), getAccessToken: () => null }));
vi.mock("../api", () => ({ partnersApi: mocks.api }));
vi.mock("../metadata", () => ({ useOnboardingMetadata: vi.fn() }));
vi.mock("../components/useAuthenticator", () => ({ useAuthenticator: () => ({ token: mocks.token, dialog: null }), AuthenticatorCancelled: class extends Error {} }));
vi.mock("../firebase", () => ({ clearFirebaseIdentity: mocks.clear, verifyInvitationEmail: mocks.verify, resetPassword: mocks.reset, firebaseError: () => null }));

let view: ReactTestRenderer;
beforeEach(async () => {
  vi.resetAllMocks();
  mocks.clear.mockResolvedValue(undefined);
  mocks.token.mockResolvedValue("firebase-proof");
  vi.stubGlobal("FormData", class { get(key: string) { return key === "password" ? "Test-password-123" : null; } });
  await act(async () => { view = create(<MemoryRouter initialEntries={["/mitra/login"]}><Routes><Route path="/mitra/login" element={<PartnerLoginPage />} /><Route path="/mitra/dashboard" element={<p>Private dashboard</p>} /></Routes></MemoryRouter>); });
  act(() => { view.root.findByProps({ id: "mitra-email" }).props.onChange({ target: { value: "mitra@example.com" } }); });
});
afterEach(() => { act(() => view.unmount()); vi.unstubAllGlobals(); });
async function submit(action?: string) {
  await act(async () => { await view.root.findByType("form").props.onSubmit({ preventDefault() {}, currentTarget: {}, nativeEvent: { submitter: { getAttribute: () => action } } }); });
}

it("exchanges Firebase proof only with the partner endpoint and opens its dashboard", async () => {
  await submit();
  expect(mocks.api).toHaveBeenCalledWith("/login", { idToken: "firebase-proof" });
  expect(mocks.token).toHaveBeenCalledWith("password", "mitra@example.com", "Test-password-123");
  expect(mocks.clear).toHaveBeenCalled();
  expect(JSON.stringify(view.toJSON())).toContain("Private dashboard");
});
it("creates/verifies login credentials without submitting another partner application", async () => {
  await submit("verify");
  expect(mocks.verify).toHaveBeenCalledWith("mitra@example.com", "Test-password-123", true);
  expect(mocks.api).not.toHaveBeenCalled();
  expect(JSON.stringify(view.toJSON())).toContain("Periksa email verifikasi");
});
it("keeps failed login on the form and clears Firebase credentials", async () => {
  mocks.api.mockRejectedValueOnce(new Error("offline"));
  await submit();
  expect(view.root.findByProps({ role: "alert" }).children.join("")).toContain("Belum dapat masuk");
  expect(mocks.clear).toHaveBeenCalled();
  expect(JSON.stringify(view.toJSON())).not.toContain("Private dashboard");
});
it("supports password recovery without a partner session", async () => {
  await submit("reset");
  expect(mocks.reset).toHaveBeenCalledWith("mitra@example.com");
  expect(mocks.api).not.toHaveBeenCalled();
  expect(view.root.findByProps({ role: "status" }).children.join("")).toContain("Tautan atur ulang kata sandi");
});
it("supports Google login with the existing authenticator flow", async () => {
  act(() => { view.root.findAllByType("input").find(n => n.props.value === "google")!.props.onChange(); });
  await submit();
  expect(mocks.token).toHaveBeenCalledWith("google", "mitra@example.com", "Test-password-123");
  expect(mocks.api).toHaveBeenCalledWith("/login", { idToken: "firebase-proof" });
});
