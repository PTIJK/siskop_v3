import { afterEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import { registrationToken, registrationUrl, tenantFromRegistrationToken } from "../src/modules/onboarding/cookie.js";
import { TRIAL_MS, trialAccess } from "../src/modules/onboarding/trial.js";

afterEach(() => vi.unstubAllEnvs());
describe("registration links", () => {
  it("carries only a signed status pointer in the URL fragment", () => {
    vi.stubEnv("JWT_SECRET", "test-only-registration-key");
    vi.stubEnv("PUBLIC_APP_URL", "https://nexcoop.example");
    const url = new URL(registrationUrl("tenant-a"));
    expect(url.pathname).toBe("/checkout");
    expect(url.search).toBe("");
    const token = new URLSearchParams(url.hash.slice(1)).get("registration");
    expect(tenantFromRegistrationToken(token)).toBe("tenant-a");
    expect(jwt.decode(token!) as object).not.toHaveProperty("accessToken");
  });
  it("rejects tampering, expired tokens and another token audience", () => {
    vi.stubEnv("JWT_SECRET", "test-only-registration-key");
    expect(() => tenantFromRegistrationToken(registrationToken("tenant-a") + "x")).toThrow();
    expect(() => tenantFromRegistrationToken(jwt.sign({ tenantId: "tenant-a", typ: "onboarding" }, process.env.JWT_SECRET!, { expiresIn: -1, audience: "siskop-onboarding" }))).toThrow();
    expect(() => tenantFromRegistrationToken(jwt.sign({ tenantId: "tenant-a", typ: "onboarding" }, process.env.JWT_SECRET!, { audience: "login" }))).toThrow();
  });
});
describe("trial access", () => {
  const approved = new Date("2026-12-02T07:00:00Z");
  const ends = new Date(approved.getTime() + TRIAL_MS);
  it("preserves legacy Free tenants and waits for manual approval", () => {
    expect(trialAccess({ trialRequestedAt: null, trialApprovedAt: null, trialEndsAt: null })).toBe("LEGACY");
    expect(trialAccess({ trialRequestedAt: approved, trialApprovedAt: null, trialEndsAt: null })).toBe("PENDING_APPROVAL");
  });
  it("blocks access exactly 72 hours after approval", () => {
    const tenant = { trialRequestedAt: approved, trialApprovedAt: approved, trialEndsAt: ends };
    expect(trialAccess(tenant, new Date(ends.getTime() - 1))).toBe("ACTIVE");
    expect(trialAccess(tenant, ends)).toBe("PAYMENT_ONLY");
    expect(trialAccess(tenant, new Date(ends.getTime() + 48 * 3600000))).toBe("PAYMENT_ONLY");
  });
});
