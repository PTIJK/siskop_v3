import { createHmac } from "node:crypto";
import { approveFor } from "./approve-fixture.js";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { db } from "../src/lib/db.js";
import { registerTenant } from "../src/modules/auth/service.js";
import { tenantDomains } from "../src/modules/tenant-domains/service.js";
import { provisionTenant } from "../src/modules/tenants/provision.js";
import { tenantLoginUrl } from "../src/modules/tenant-domains/config.js";
import { register as registerOnboarding, status as registrationStatus } from "../src/modules/onboarding/service.js";
import { clearCatalogCache } from "../src/lib/pricing/catalog.js";
import { loadPricingSeed, parsePricingSeed } from "../src/lib/pricing/seed.js";
import { withoutTenantScope } from "../src/lib/tenant-scope.js";
import { seedJson } from "./pricing-fixture.js";
import { signMemberAccessToken } from "../src/middleware/member-auth.js";
import { consumeVerification, createLocalFinancialProof, readAuthenticatorProof } from "../src/modules/auth/fresh-verification.js";
import { sealTotp, totpAt } from "../src/modules/auth/local-totp.js";
import { hashMigratedStaffPassword } from "../src/modules/auth/staff-password-activation.js";
import { verifyFirebaseIdentity } from "../src/modules/onboarding/firebase.js";

vi.mock("../src/modules/onboarding/firebase.js", () => ({
  verifyFirebaseIdentity: vi.fn(async (token: string) => {
    if (token === "expired") throw new Error("Expired identity");
    return { uid: token, email: "admin@example.test", provider: "password", authTime: Date.now() / 1000 };
  }),
  assertFirebaseSession: vi.fn(async () => {})
}));
const base = "koperasi.inovasijayakarsa.id";
const key = "isolated-test-gateway-secret-at-least-32-chars";
const register = (slug: string) => registerTenant({ tenantName: slug, slug, registrationNo: slug, address: "Jakarta", type: "KONVENSIONAL",
  adminName: "Admin", adminEmail: `${slug}@example.test`, password: "Test-only-123", firstUnit: { type: "KSP", name: "Simpan pinjam" } });
function signed(method: string, path: string, slug = "alpha", time = Date.now()) {
  const host = `${slug}.${base}`;
  return { "x-siskop-host": host, "x-siskop-time": String(time), "x-siskop-signature": createHmac("sha256", key).update([time, method, path, host].join("\n")).digest("base64url") };
}
beforeEach(async () => {
  vi.stubEnv("JWT_SECRET", "test-secret"); vi.stubEnv("JWT_REFRESH_SECRET", "test-refresh-secret");
  vi.stubEnv("TENANT_BASE_DOMAIN", base); vi.stubEnv("TENANT_DOMAINS_ENABLED", "true");
  vi.stubEnv("TENANT_DOMAIN_RENAME_ENABLED", "true"); vi.stubEnv("TENANT_GATEWAY_SECRET", key);
  await db.tenant.deleteMany({}); await db.subscriptionPackage.deleteMany({});
});
afterEach(() => vi.unstubAllEnvs());
async function premium() {
  const session = await register("alpha");
  const pkg = await db.subscriptionPackage.create({ data: { name: "Eligible", price: 100000, maxUsers: 10, maxMembers: 100, modules: [], customSubdomainEnabled: true } });
  await db.tenant.update({ where: { id: session.user.tenantId }, data: { packageId: pkg.id } });
  await db.user.update({ where: { id: session.user.id, tenantId: session.user.tenantId }, data: { firebaseUid: "alpha-uid" } });
  return { session, caller: { tenantId: session.user.tenantId, userId: session.user.id } };
}
describe("workspace gateway and authentication", () => {
  it("generates registration addresses, denies unpaid workspaces, and returns the tenant login only after payment is confirmed", async () => {
    // A published catalog is needed to register; the beforeEach above clears packages.
    await withoutTenantScope(async () => db.invoice.deleteMany({}));
    await withoutTenantScope(async () => db.tenantSubscription.deleteMany({}));
    await db.packageFeature.deleteMany({}); await db.feature.deleteMany({}); await db.volumeAddon.deleteMany({});
    await db.supportPlan.deleteMany({}); await db.pricingSetting.deleteMany({}); await db.pricingVersion.deleteMany({});
    await loadPricingSeed(db, parsePricingSeed(seedJson())); clearCatalogCache();

    const tenantId = await registerOnboarding({ tenantName: "New koperasi", slug: "client-chosen", subscription: { packageCode: "small", billingCycle: "MONTHLY" },
      registrationNo: "NEW", address: "Jakarta", type: "KONVENSIONAL", adminName: "New Admin", idToken: "new-uid" });
    const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    expect(tenant.slug).toMatch(/^new-koperasi-[a-f0-9]{12}$/);
    await expect(tenantDomains.resolve(tenant.slug)).rejects.toThrow("NOT_FOUND");
    expect(await registrationStatus(tenantId)).toMatchObject({ status: "PENDING_PAYMENT" });
    expect((await registrationStatus(tenantId)).loginUrl).toBeUndefined();
    await approveFor(tenantId);

    // The platform owner confirming payment (Phase 4b adds the real confirmPayment).
    await withoutTenantScope(async () => db.tenantSubscription.update({ where: { tenantId }, data: { status: "ACTIVE" } }));
    await db.tenant.update({ where: { id: tenantId }, data: { isActive: true } });
    expect((await registrationStatus(tenantId)).loginUrl).toBe(`https://${tenant.slug}.${base}/login`);
    expect((await tenantDomains.resolve(tenant.slug)).tenantId).toBe(tenantId);
  });
  it("also rejects member-portal tokens belonging to another workspace", async () => {
    await register("alpha"); const b = await register("beta");
    const token = signMemberAccessToken({ tenantId: b.user.tenantId, memberId: "fixture-member", role: "member" }, "test-secret", "15m");
    const res = await request(createApp()).get("/api/member/dashboard").set(signed("GET", "/api/member/dashboard")).auth(token, { type: "bearer" });
    expect(res.status).toBe(403);
  });
  it("resolves an active tenant and does not cache tenant responses", async () => {
    const session = await register("alpha");
    const response = await request(createApp()).get("/api/workspace").set(signed("GET", "/api/workspace"));
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ tenantId: session.user.tenantId, name: "alpha", slug: "alpha", isAlias: false });
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });
  it("accepts only the matching tenant's access token and refresh cookie", async () => {
    const a = await register("alpha"); const b = await register("beta");
    const app = createApp();
    expect((await request(app).get("/api/auth/me").set(signed("GET", "/api/auth/me")).auth(a.accessToken, { type: "bearer" })).status).toBe(200);
    expect((await request(app).get("/api/auth/me").set(signed("GET", "/api/auth/me")).auth(b.accessToken, { type: "bearer" })).status).toBe(403);
    expect((await request(app).post("/api/auth/refresh").set(signed("POST", "/api/auth/refresh")).set("Cookie", `siskop_refresh_token=${b.refreshToken}`)).status).toBe(401);
    const refreshed = await request(app).post("/api/auth/refresh").set(signed("POST", "/api/auth/refresh")).set("Cookie", `siskop_refresh_token=${a.refreshToken}`);
    expect(refreshed.status).toBe(200);
    expect(refreshed.headers["set-cookie"][0]).not.toContain("Domain=");
  });
  it("scopes Firebase login and rejects a forged body tenant even for platform admins", async () => {
    const a = await register("alpha"); const b = await register("beta");
    await db.user.update({ where: { id: b.user.id, tenantId: b.user.tenantId }, data: { firebaseUid: "beta-uid", isPlatformAdmin: true } });
    const app = createApp();
    const wrong = await request(app).post("/api/onboarding/login").set(signed("POST", "/api/onboarding/login")).send({ idToken: "beta-uid", tenantId: a.user.tenantId });
    expect(wrong.status).toBe(401);
    const central = await request(app).post("/api/onboarding/login").send({ idToken: "beta-uid", tenantId: a.user.tenantId });
    expect(central.status).toBe(200); expect(central.body.data.session.user.tenantId).toBe(b.user.tenantId);
    const platformTenant = await request(app).post("/api/onboarding/login").set(signed("POST", "/api/onboarding/login", "beta")).send({ idToken: "beta-uid" });
    expect(platformTenant.status).toBe(401);
    await db.user.update({ where: { id: b.user.id, tenantId: b.user.tenantId }, data: { isPlatformAdmin: false } });
    const correct = await request(app).post("/api/onboarding/login").set(signed("POST", "/api/onboarding/login", "beta")).send({ idToken: "beta-uid" });
    expect(correct.status).toBe(200);
  });
  it.each(["missing", "forged", "stale", "method", "path"])("rejects %s gateway assertions", async (kind) => {
    await register("alpha");
    const headers = signed(kind === "method" ? "POST" : "GET", kind === "path" ? "/api/auth/me" : "/api/workspace", "alpha", kind === "stale" ? Date.now() - 31000 : Date.now());
    if (kind === "forged") headers["x-siskop-signature"] = "x".repeat(43);
    const res = await request(createApp()).get("/api/workspace").set(kind === "missing" ? { Host: `alpha.${base}`, "X-Forwarded-Host": `alpha.${base}` } : headers);
    expect(res.status).toBe(403);
  });
  it("rejects cross-origin requests, unknown tenants, inactive tenants, and reserved hosts", async () => {
    const a = await register("alpha"); const app = createApp();
    expect((await request(app).get("/api/workspace").set(signed("GET", "/api/workspace")).set("Origin", "https://evil.test")).status).toBe(403);
    expect((await request(app).get("/api/workspace").set(signed("GET", "/api/workspace", "missing"))).status).toBe(404);
    expect((await request(app).get("/api/workspace").set(signed("GET", "/api/workspace", "admin"))).status).toBe(404);
    await db.tenant.update({ where: { id: a.user.tenantId }, data: { isActive: false } });
    expect((await request(app).get("/api/workspace").set(signed("GET", "/api/workspace"))).status).toBe(404);
  });
  it("keeps billing and platform actions on the central site", async () => {
    await register("alpha");
    for (const path of ["/api/platform/tenants", "/api/onboarding/webhook", "/api/onboarding/register", "/api/scheduler/run-daily"]) {
      expect((await request(createApp()).post(path).set(signed("POST", path)).send({})).status).toBe(403);
    }
  });
});
describe("premium address changes", () => {
  it("renames with a fresh, single-use NexKop proof without contacting Firebase", async () => {
    const { caller, session } = await premium();
    vi.stubEnv("SISKOP_HOSTING", "hostinger-production");
    vi.stubEnv("STAFF_LOCAL_PASSWORD_ENABLED", "true");
    vi.stubEnv("STAFF_LOCAL_TOTP_KEY", Buffer.alloc(32, 17).toString("base64url"));
    vi.stubEnv("STAFF_MFA_REQUIRED", "true");
    const uid = `domain-proof-${caller.userId}`;
    const password = "fixture-local-staff-password";
    const version = new Date();
    const seed = Buffer.alloc(20, 18);
    const identity = await db.accountIdentity.create({
      data: { firebaseUid: uid, localEmail: session.user.email, localPasswordHash: await hashMigratedStaffPassword(password),
        localPasswordChangedAt: version }
    });
    await db.accountIdentity.update({ where: { id: identity.id },
      data: { localTotpSecret: sealTotp(seed, `staff:${identity.id}`), localTotpLastStep: 0 } });
    await db.user.update({ where: { id: caller.userId, tenantId: caller.tenantId },
      data: { identityId: identity.id, authProvider: "password" } });
    vi.mocked(verifyFirebaseIdentity).mockClear();
    const token = await createLocalFinancialProof(
      { password, code: totpAt(seed, Math.floor(Date.now() / 30_000)) }, session.user.email, uid, version.getTime()
    );
    const input = { slug: "alpha-local", idToken: token };
    await expect(tenantDomains.rename(caller, input)).rejects.toThrow("FORBIDDEN");
    await expect(tenantDomains.rename({ ...caller, localPasswordVersion: version.getTime() }, input))
      .resolves.toMatchObject({ slug: "alpha-local" });
    const proof = await readAuthenticatorProof(token);
    await expect(db.$transaction(tx => consumeVerification(tx, proof))).rejects.toThrow(/sudah digunakan/);
    expect(verifyFirebaseIdentity).not.toHaveBeenCalled();
  });

  it("preserves tenant identity and the old alias and records the annual allowance", async () => {
    const { caller } = await premium();
    const result = await tenantDomains.rename(caller, { slug: "alpha-new", idToken: "alpha-uid" });
    expect(result.slug).toBe("alpha-new"); expect(result.blockedReason).toBe("cooldown");
    expect(result.history).toHaveLength(1);
    expect((await tenantDomains.resolve("alpha")).tenantId).toBe(caller.tenantId);
    expect((await tenantDomains.resolve("alpha-new")).tenantId).toBe(caller.tenantId);
    const old = await request(createApp()).get("/api/workspace").set(signed("GET", "/api/workspace"));
    expect(old.body.data.isAlias).toBe(true);
    const write = await request(createApp()).post("/api/auth/refresh").set(signed("POST", "/api/auth/refresh"));
    expect(write.status).toBe(409); expect(write.body.error.code).toBe("WORKSPACE_MOVED");
    expect(write.body.error.details.loginUrl).toBe(`https://alpha-new.${base}/login`);
  });
  it("rejects basic packages, disabled editing, wrong identities, and missing permissions", async () => {
    const { caller } = await premium();
    await expect(tenantDomains.rename(caller, { slug: "changed", idToken: "other-uid" })).rejects.toThrow("UNAUTHORIZED");
    vi.stubEnv("TENANT_DOMAIN_RENAME_ENABLED", "false");
    await expect(tenantDomains.rename(caller, { slug: "changed", idToken: "alpha-uid" })).rejects.toThrow("FORBIDDEN");
    vi.stubEnv("TENANT_DOMAIN_RENAME_ENABLED", "true");
    await db.tenant.update({ where: { id: caller.tenantId }, data: { packageId: null } });
    await expect(tenantDomains.rename(caller, { slug: "changed", idToken: "alpha-uid" })).rejects.toThrow("FEATURE_NOT_ENTITLED");
    const role = await db.role.findFirstOrThrow({ where: { tenantId: caller.tenantId, name: "Viewer" } });
    await db.user.update({ where: { id: caller.userId, tenantId: caller.tenantId }, data: { roleId: role.id } });
    await expect(tenantDomains.rename(caller, { slug: "changed", idToken: "alpha-uid" })).rejects.toThrow("FORBIDDEN");
    expect((await tenantDomains.settings(caller)).blockedReason).toBe("permission");
  });
  it("does not consume an allowance on failures or no-ops and rejects retired-name theft", async () => {
    const { caller } = await premium(); await register("beta");
    await expect(tenantDomains.rename(caller, { slug: "beta", idToken: "alpha-uid" })).rejects.toThrow("CONFLICT");
    const same = await tenantDomains.rename(caller, { slug: "alpha", idToken: "alpha-uid" });
    expect(same.nextChangeAt).toBeNull(); expect(same.history).toHaveLength(0);
    await tenantDomains.rename(caller, { slug: "alpha-new", idToken: "alpha-uid" });
    await expect(provisionTenant({ name: "Thief", slug: "alpha", registrationNo: "thief", address: "x", type: "KONVENSIONAL", firstUnit: { type: "KSP", name: "KSP" } })).rejects.toThrow();
    await expect(tenantDomains.rename(caller, { slug: "again", idToken: "alpha-uid" })).rejects.toThrow("CONFLICT");
  });
  it("serializes concurrent changes so only one succeeds", async () => {
    const { caller } = await premium();
    const results = await Promise.allSettled(["one", "two"].map(slug => tenantDomains.rename(caller, { slug, idToken: "alpha-uid" })));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.tenantSlugChange.count({ where: { tenantId: caller.tenantId } })).toBe(1);
  });
  it("reserves a contested name for exactly one of two different tenants", async () => {
    const { caller } = await premium(); const beta = await register("beta");
    const alpha = await db.tenant.findUniqueOrThrow({ where: { id: caller.tenantId } });
    await db.tenant.update({ where: { id: beta.user.tenantId }, data: { packageId: alpha.packageId } });
    await db.user.update({ where: { id: beta.user.id, tenantId: beta.user.tenantId }, data: { firebaseUid: "beta-uid" } });
    const outcomes = await Promise.allSettled([
      tenantDomains.rename(caller, { slug: "contested", idToken: "alpha-uid" }),
      tenantDomains.rename({ tenantId: beta.user.tenantId, userId: beta.user.id }, { slug: "contested", idToken: "beta-uid" })
    ]);
    expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
    const owner = await tenantDomains.resolve("contested");
    expect([caller.tenantId, beta.user.tenantId]).toContain(owner.tenantId);
  });
  it("retains the custom address on downgrade and keeps the cooldown after renewal", async () => {
    const { caller } = await premium();
    await tenantDomains.rename(caller, { slug: "custom", idToken: "alpha-uid" });
    await db.tenant.update({ where: { id: caller.tenantId }, data: { nextBillingDate: new Date(0) } });
    expect((await tenantDomains.settings(caller)).blockedReason).toBe("package");
    expect((await tenantDomains.resolve("custom")).tenantId).toBe(caller.tenantId);
    await db.tenant.update({ where: { id: caller.tenantId }, data: { nextBillingDate: new Date(Date.now() + 86400000) } });
    expect((await tenantDomains.settings(caller)).blockedReason).toBe("cooldown");
  });
  it("exposes settings and changes through permission-checked HTTP routes", async () => {
    const { session } = await premium(); const app = createApp();
    expect((await request(app).get("/api/tenant-domain")).status).toBe(401);
    const settings = await request(app).get("/api/tenant-domain").auth(session.accessToken, { type: "bearer" });
    expect(settings.status).toBe(200); expect(settings.body.data.canRename).toBe(true);
    const result = await request(app).put("/api/tenant-domain").auth(session.accessToken, { type: "bearer" }).send({ slug: "changed", idToken: "alpha-uid" });
    expect(result.status).toBe(200); expect(result.body.data.slug).toBe("changed");
  });
  it("preserves the central login URL until the feature is activated", () => {
    vi.stubEnv("TENANT_DOMAINS_ENABLED", "false"); vi.stubEnv("PUBLIC_APP_URL", "https://siskop-d0f8c.web.app");
    expect(tenantLoginUrl("alpha")).toBe("https://siskop-d0f8c.web.app/login");
  });
});
