import { signMemberAccessToken } from "../src/middleware/member-auth.js";
import request from "supertest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { app, createPlatformAdminSession, setupTenant } from "./helpers.js";
import { db } from "../src/lib/db.js";
import { precheckQuota } from "../src/lib/pricing/entitlements.js";
import { TRIAL_MS } from "../src/modules/onboarding/trial.js";
import { withoutTenantScope } from "../src/lib/tenant-scope.js";
import { resetCatalog, seedCatalog } from "./registration-fixture.js";

/** A Free self-registration waiting for its decision, on a tenant the fixtures made. */
async function waitingTrial(tenantId: string, requestedAt = new Date()): Promise<string> {
  const pkg = await db.subscriptionPackage.findUniqueOrThrow({ where: { code: "free" } });
  await db.tenant.update({ where: { id: tenantId }, data: { trialRequestedAt: requestedAt, isActive: false } });
  await withoutTenantScope(async () => db.tenantSubscription.create({
    data: {
      tenantId, packageId: pkg.id, pricingVersion: 1, billingCycle: "MONTHLY", snapshot: { packageCode: "free" },
      amountPerCycle: 0, status: "ACTIVE", startsAt: requestedAt, createdVia: "REGISTRATION"
    }
  }));
  const application = await db.registrationApplication.create({
    data: {
      tenantId, tenantName: "Trial", registrationNo: tenantId, operationType: "KONVENSIONAL",
      packageCode: "free", packageName: "Free", billingCycle: "MONTHLY", firstUnitType: "KSP"
    }
  });
  return application.id;
}

beforeEach(async () => {
  await db.registrationApplication.deleteMany({});
  await seedCatalog();
  vi.stubEnv("TENANT_LOGIN_SELECTION_ENABLED", "false");
  vi.stubEnv("RESEND_API_KEY", "");
  await db.tenant.deleteMany({});
});
afterEach(async () => {
  await db.registrationApplication.deleteMany({});
  await withoutTenantScope(async () => db.tenantSubscription.deleteMany({}));
  await db.tenant.deleteMany({});
  await resetCatalog();
  vi.unstubAllEnvs();
});

it("requires platform approval, and a second approval is refused without restarting the trial", async () => {
  const owner = await createPlatformAdminSession();
  const member = await setupTenant({ slug: "trial-api", registrationNo: "TRIAL-API", adminEmail: "trial-api@example.test" });
  const id = member.user.tenantId;
  const applicationId = await waitingTrial(id, new Date(Date.now() - 10 * 86_400_000));
  const server = app();
  const url = `/api/platform/registrations/${applicationId}/approve`;
  expect((await request(server).get("/api/config/setup").auth(member.accessToken, { type: "bearer" })).status).toBe(403);
  expect((await request(server).post(url).auth(member.accessToken, { type: "bearer" })).status).toBe(403);
  const approve = () => request(server).post(url).auth(owner.accessToken, { type: "bearer" });
  const first = await approve();
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  const approved = await db.tenant.findUniqueOrThrow({ where: { id } });
  expect(Math.abs(Date.now() - approved.trialApprovedAt!.getTime())).toBeLessThan(5000);
  expect(approved.trialEndsAt!.getTime() - approved.trialApprovedAt!.getTime()).toBe(TRIAL_MS);
  expect((await approve()).status).toBe(409);
  expect((await db.tenant.findUniqueOrThrow({ where: { id } })).trialEndsAt).toEqual(approved.trialEndsAt);
  expect((await request(server).get("/api/config/setup").auth(member.accessToken, { type: "bearer" })).status).toBe(200);
});

it("blocks an existing token after trial expiry but keeps the status endpoint available", async () => {
  const session = await setupTenant({ slug: "trial-expired", registrationNo: "TRIAL-EXPIRED", adminEmail: "trial-expired@example.test" });
  await db.tenant.update({ where: { id: session.user.tenantId }, data: {
    trialRequestedAt: new Date(0), trialApprovedAt: new Date(0), trialEndsAt: new Date(Date.now() - 1)
  } });
  const server = app();
  expect((await request(server).get("/api/config/setup").auth(session.accessToken, { type: "bearer" })).status).toBe(403);
  const status = await request(server).get("/api/config/trial").auth(session.accessToken, { type: "bearer" });
  expect(status.status, JSON.stringify(status.body)).toBe(200);
  expect(status.body.data.state).toBe("PAYMENT_ONLY");
  const memberToken = signMemberAccessToken({ memberId: "member-in-trial", tenantId: session.user.tenantId, role: "member" }, process.env.JWT_SECRET!, "15m");
  expect((await request(server).get("/api/member/dashboard").auth(memberToken, { type: "bearer" })).status).toBe(403);
  expect(await db.tenant.findUnique({ where: { id: session.user.tenantId } })).not.toBeNull();
});

it("keeps legacy workspaces accessible", async () => {
  const session = await setupTenant({ slug: "legacy-free", registrationNo: "LEGACY-FREE", adminEmail: "legacy@example.test" });
  const server = app();
  expect((await request(server).get("/api/config/setup").auth(session.accessToken, { type: "bearer" })).status).toBe(200);
  const status = await request(server).get("/api/config/trial").auth(session.accessToken, { type: "bearer" });
  expect(status.body.data.state).toBe("LEGACY");
});

it("moves an approved trial past team setup when its one-user quota is full", async () => {
  const session = await setupTenant({ slug: "trial-team-full", registrationNo: "TRIAL-TEAM-FULL" });
  const tenantId = session.user.tenantId;
  await db.tenant.update({ where: { id: tenantId }, data: {
    trialRequestedAt: new Date(), trialApprovedAt: new Date(), trialEndsAt: new Date(Date.now() + TRIAL_MS), setupStep: "TEAM"
  } });
  const server = app();
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await request(server).get("/api/config/setup").auth(session.accessToken, { type: "bearer" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.setupStep).toBe("DATA");
  }
  expect(await db.user.count({ where: { tenantId, isActive: true } })).toBe(1);
});

it("enforces the one-user trial limit even when pricing enforcement is off", async () => {
  vi.stubEnv("PRICING_V2_ENFORCEMENT", "off");
  const session = await setupTenant({ slug: "trial-quota", registrationNo: "TRIAL-QUOTA", adminEmail: "trial-quota@example.test" });
  await db.tenant.update({ where: { id: session.user.tenantId }, data: { trialRequestedAt: new Date() } });
  await expect(precheckQuota(session.user.tenantId, "USERS")).rejects.toThrow();
});

it("approves simultaneous requests once without extending the trial or duplicating the audit", async () => {
  const owner = await createPlatformAdminSession();
  const trial = await setupTenant({ slug: "trial-concurrent", registrationNo: "TRIAL-CONCURRENT" });
  const applicationId = await waitingTrial(trial.user.tenantId);
  const server = app();
  const results = await Promise.all(Array.from({ length: 4 }, () => request(server)
    .post(`/api/platform/registrations/${applicationId}/approve`).auth(owner.accessToken, { type: "bearer" })));
  expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
  expect(await db.auditLog.count({ where: { tenantId: owner.user.tenantId, entityId: applicationId, action: "registration.approve" } })).toBe(1);
});
