import { afterEach, beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { app, createMemberWithPokokSaving, createStaffSession, setupTenant } from "./helpers.js";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("../src/modules/onboarding/firebase.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/modules/onboarding/firebase.js")>(),
  firebaseAuth: () => ({ getUser })
}));

const endpoint = "/api/config/setup/open-books";
beforeEach(async () => {
  vi.stubEnv("JWT_SECRET", "test-secret");
  vi.stubEnv("JWT_REFRESH_SECRET", "test-refresh-secret");
  vi.stubEnv("FINANCIAL_APPROVAL_REQUIRED", "false");
  vi.stubEnv("STAFF_MFA_REQUIRED", "false");
  getUser.mockReset();
  await db.tenant.deleteMany({});
  await db.accountIdentity.deleteMany({});
});
afterEach(() => vi.unstubAllEnvs());

it("allows configuration but blocks live posting until the administrator opens an empty set of books", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const teller = await createStaffSession(tenantId, "demo", "Teller", "teller@test.example");
  const server = request(app());
  const asAdmin = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
  const asTeller = (req: request.Test) => req.auth(teller.accessToken, { type: "bearer" });

  await db.tenant.update({ where: { id: tenantId }, data: { setupStep: "CAPITAL" } });
  expect((await asAdmin(server.post(endpoint)).send({ mode: "fresh" })).status).toBe(409);
  await db.tenant.update({ where: { id: tenantId }, data: { setupStep: "DATA" } });
  expect((await asTeller(server.get("/api/config/setup"))).body.data).toEqual({ setupStep: "DATA" });
  expect((await asTeller(server.post(endpoint)).send({ mode: "fresh" })).status).toBe(403);
  expect((await asAdmin(server.post("/api/savings")).send({})).status).toBe(403);
  expect((await asAdmin(server.post("/api/loans/configs/preview-schedule")).send({})).status).toBe(422);
  expect((await asAdmin(server.get(endpoint))).body.data).toMatchObject({ mode: "fresh", approvers: "not_required" });
  expect((await asAdmin(server.post(endpoint)).send({ mode: "fresh" })).status).toBe(200);
  expect((await asAdmin(server.post(endpoint)).send({ mode: "fresh" })).status).toBe(200);
  expect((await asAdmin(server.post("/api/savings")).send({})).status).toBe(422);
  expect(await db.auditLog.count({ where: { tenantId, action: "workspace.open_books" } })).toBe(1);
});

it("requires two active TOTP-enrolled loan approvers who share a unit when financial approval is enabled", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const checker = await createStaffSession(tenantId, "demo", "Manager", "checker@test.example");
  await db.user.update({ where: { tenantId, id: admin.user.id }, data: { firebaseUid: "open-books-admin" } });
  await db.user.update({ where: { tenantId, id: checker.user.id }, data: { firebaseUid: "open-books-checker" } });
  await db.loanConfig.create({
    data: { tenantId, name: "Pinjaman uji", type: "KONVENSIONAL", rateType: "BUNGA", rate: 10, maxTermMonths: 12 }
  });
  await db.tenant.update({ where: { id: tenantId }, data: { setupStep: "DATA" } });
  vi.stubEnv("FINANCIAL_APPROVAL_REQUIRED", "true");

  const server = request(app());
  const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
  const enrolled = { disabled: false, multiFactor: { enrolledFactors: [{ factorId: "totp" }] } };
  getUser.mockImplementation(async (uid: string) => uid === "open-books-admin" ? enrolled : { disabled: false });
  expect((await auth(server.get(endpoint))).body.data.approvers).toBe("missing");
  expect((await auth(server.post(endpoint)).send({ mode: "fresh" })).status).toBe(409);

  getUser.mockResolvedValue(enrolled);
  expect((await auth(server.get(endpoint))).body.data.approvers).toBe("ready");
  expect((await auth(server.post(endpoint)).send({ mode: "fresh" })).status).toBe(200);
});


it("lets a one-seat trial open books while blocking disbursement even without the global approval flag", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const config = await db.loanConfig.create({
    data: { tenantId, name: "Pinjaman trial", type: "KONVENSIONAL", rateType: "BUNGA", rate: 10, maxTermMonths: 12 }
  });
  const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
  await db.tenant.update({ where: { id: tenantId }, data: {
    setupStep: "DATA", trialRequestedAt: new Date(), trialApprovedAt: new Date(),
    trialEndsAt: new Date(Date.now() + 86_400_000)
  } });
  vi.stubEnv("FINANCIAL_APPROVAL_REQUIRED", "true");

  const server = request(app());
  const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
  expect((await auth(server.get(endpoint))).body.data).toMatchObject({ mode: "fresh", approvers: "trial_limited" });
  expect((await auth(server.post(endpoint)).send({ mode: "fresh" })).status).toBe(200);
  expect(getUser).not.toHaveBeenCalled();
  const member = await createMemberWithPokokSaving(admin.accessToken);
  const loan = { memberId: member.id, loanConfigId: config.id, unitId: unit.id, principalAmount: 1000, termMonths: 3 };
  for (const flag of ["true", "false"]) {
    vi.stubEnv("FINANCIAL_APPROVAL_REQUIRED", flag);
    const policy = await auth(server.get("/api/loans/disbursement-readiness")).query({ unitId: unit.id });
    expect(policy.body.data).toMatchObject({ ready: false, approvalRequired: true });
    const denied = await auth(server.post("/api/loans")).send(loan);
    expect(denied.status).toBe(403);
    expect(denied.body.error.message).toMatch(/trial satu pengguna/);
  }
  expect(await db.loan.count({ where: { tenantId } })).toBe(0);
});
