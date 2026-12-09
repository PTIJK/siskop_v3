import request from "supertest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db } from "../src/lib/db.js";
import { login } from "../src/modules/auth/service.js";
import { app, createStaffSession, setupTenant } from "./helpers.js";
import { cleanReferrals, makePartner } from "./referral-fixture.js";

vi.mock("../src/modules/onboarding/firebase.js", () => ({
  verifyFirebaseIdentity: vi.fn(async (token: string) => ({ uid: token, firebaseMfa: true, authTime: Math.floor(Date.now() / 1000) })),
  assertFirebaseSession: vi.fn(async () => {})
}));
beforeEach(async () => {
  vi.stubEnv("JWT_SECRET", "test-secret");
  vi.stubEnv("JWT_REFRESH_SECRET", "test-refresh-secret");
  vi.stubEnv("FINANCIAL_APPROVAL_REQUIRED", "true");
  vi.stubEnv("STAFF_MFA_REQUIRED", "false");
  await db.financialVerification.deleteMany({});
  await db.financialApproval.deleteMany({});
  await cleanReferrals();
  await db.tenant.deleteMany({});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await db.financialVerification.deleteMany({});
  await db.financialApproval.deleteMany({});
  await cleanReferrals();
  await db.tenant.deleteMany({});
});

it("requires a second verified platform admin before changing a payout account", async () => {
  const maker = await setupTenant();
  const checker = await createStaffSession(maker.user.tenantId, "demo", "Super Admin", "payout-checker@test.example");
  for (const [session, uid] of [[maker, "maker"], [checker, "checker"]] as const) {
    await db.user.update({ where: { id: session.user.id, tenantId: session.user.tenantId }, data: { isPlatformAdmin: true, firebaseUid: uid } });
  }
  const makerSession = await login("demo", maker.user.email, "rahasia123");
  const checkerSession = await login("demo", checker.user.email, "rahasia123");
  const p = await makePartner();
  const path = `/api/platform/partners/${p.id}`;
  const account = { bankName: "Mandiri", bankAccountNo: "9876543210", bankAccountName: "Rekening Mitra" };
  const server = app();
  expect((await request(server).patch(path).auth(makerSession.accessToken, { type: "bearer" }).send(account)).status).toBe(409);
  const pending = await request(server).post(`${path}/payout-account-approvals`).auth(makerSession.accessToken, { type: "bearer" }).send({ account, idToken: "maker" });
  expect(pending.status).toBe(202);
  expect((await db.referralPartner.findUniqueOrThrow({ where: { id: p.id } })).bankAccountNo).toBe(p.bankAccountNo);
  const approvePath = `${path}/payout-account-approvals/${pending.body.data.approvalId}/approve`;
  expect((await request(server).post(approvePath).auth(makerSession.accessToken, { type: "bearer" }).send({ idToken: "maker" })).status).toBe(403);
  expect((await request(server).post(approvePath).auth(checkerSession.accessToken, { type: "bearer" }).send({ idToken: "someone-else" })).status).toBe(401);
  expect((await request(server).post(approvePath).auth(checkerSession.accessToken, { type: "bearer" }).send({ idToken: "checker" })).status).toBe(200);
  expect(await db.referralPartner.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject(account);
  expect((await request(server).post(approvePath).auth(checkerSession.accessToken, { type: "bearer" }).send({ idToken: "checker" })).status).toBe(404);
});
