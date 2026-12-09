import { afterEach, beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { login, sessionFor } from "../src/modules/auth/service.js";
import { conflict } from "../src/lib/errors.js";
import { createLocalFinancialProof } from "../src/modules/auth/fresh-verification.js";
import { hashMigratedStaffPassword } from "../src/modules/auth/staff-password-activation.js";
import { sealTotp, totpAt } from "../src/modules/auth/local-totp.js";
import { verifyFirebaseIdentity } from "../src/modules/onboarding/firebase.js";
import { reconcileOrdinaryStaffTotp } from "../src/modules/auth/staff-totp-cleanup.js";
import { enrolledLoanApprovers } from "../src/modules/loans/disbursement-readiness.js";
import { app, createMemberWithPokokSaving, createStaffSession, setupTenant } from "./helpers.js";
import { cleanReferrals, makePartner } from "./referral-fixture.js";

const { proofClock, getUser, getUsers, updateUser, requireFirebaseUserUpdatePermission } = vi.hoisted(() => ({
  proofClock: Math.floor(Date.now() / 1000), getUser: vi.fn(), getUsers: vi.fn(), updateUser: vi.fn(),
  requireFirebaseUserUpdatePermission: vi.fn()
}));
vi.mock("../src/modules/onboarding/firebase.js", () => ({
  requireFirebaseUserUpdatePermission,
  firebaseAuth: () => ({ getUser, getUsers, updateUser }),
  verifyFirebaseIdentity: vi.fn(async (proof: string) => {
    const [uid, factor, age] = proof.split(":");
    return { uid, firebaseMfa: factor === "totp", authTime: proofClock - Number(age ?? 0) };
  }),
  assertFirebaseSession: vi.fn(async () => {})
}));

type Session = Awaited<ReturnType<typeof setupTenant>>;
const auth = (session: Session) => `Bearer ${session.accessToken}`;
const call = () => request(app());
const loanPath = "/api/loans";

beforeEach(async () => {
  vi.stubEnv("JWT_SECRET", "test-secret");
  vi.stubEnv("JWT_REFRESH_SECRET", "test-refresh-secret");
  vi.stubEnv("FINANCIAL_APPROVAL_REQUIRED", "true");
  vi.stubEnv("STAFF_MFA_REQUIRED", "false");
  requireFirebaseUserUpdatePermission.mockReset().mockResolvedValue(undefined);
  getUser.mockReset().mockResolvedValue({ disabled: false, multiFactor: { enrolledFactors: [{ factorId: "totp" }] } });
  getUsers.mockReset().mockResolvedValue({ users: [] });
  updateUser.mockReset().mockResolvedValue({});
  await db.financialVerification.deleteMany({});
  await db.financialApproval.deleteMany({});
  await cleanReferrals();
  await db.tenant.deleteMany({});
  await db.accountIdentity.deleteMany({});
});
afterEach(() => vi.unstubAllEnvs());

async function attach(session: Session, uid: string, platform = false) {
  await db.user.update({
    where: { id: session.user.id, tenantId: session.user.tenantId },
    data: { firebaseUid: uid, ...(platform ? { isPlatformAdmin: true } : {}) }
  });
}

it("counts two locally enrolled loan approvers without querying Firebase", async () => {
  const maker = await setupTenant();
  const checker = await createStaffSession(maker.user.tenantId, "demo", "Manager", "local-checker@test.example");
  vi.stubEnv("SISKOP_HOSTING", "hostinger-production");
  vi.stubEnv("STAFF_LOCAL_PASSWORD_ENABLED", "true");
  vi.stubEnv("STAFF_LOCAL_TOTP_KEY", Buffer.alloc(32, 17).toString("base64url"));
  getUser.mockRejectedValue(new Error("Firebase offline"));
  for (const [i, session] of [maker, checker].entries()) {
    const identity = await db.accountIdentity.create({ data: { firebaseUid: `local-fixture-${i}`, localEmail: session.user.email,
      localEmailVerifiedAt: i === 0 ? new Date() : null, localPasswordHash: "fixture-hash",
      localPasswordChangedAt: new Date(), localTotpSecret: "fixture-encrypted-secret", localTotpLastStep: 1 } });
    await db.user.update({ where: { id: session.user.id, tenantId: session.user.tenantId },
      data: { identityId: identity.id, authProvider: i === 0 ? "google.com" : "password" } });
  }
  expect(await enrolledLoanApprovers(maker.user.tenantId)).toBe("ready");
  await db.accountIdentity.update({ where: { firebaseUid: "local-fixture-1" }, data: { localTotpSecret: null } });
  expect(await enrolledLoanApprovers(maker.user.tenantId)).toBe("missing");
  expect(getUser).not.toHaveBeenCalled();
});

it("requires fresh verification from two staff, blocks cross-koperasi approval and posts a loan only once", async () => {
  const maker = await setupTenant();
  const checker = await createStaffSession(maker.user.tenantId, "demo", "Manager", "checker@test.example");
  const outsider = await setupTenant({ slug: "outside", registrationNo: "KOP-OUTSIDE" });
  await attach(maker, "maker");
  await attach(checker, "checker");
  await attach(outsider, "outside");
  const tenantId = maker.user.tenantId;
  const defaultUnit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
  const branch = await db.cooperativeUnit.create({ data: { tenantId, name: "Cabang utara", type: defaultUnit.type } });
  await db.userUnit.create({ data: { userId: checker.user.id, unitId: branch.id } });
  const member = await createMemberWithPokokSaving(maker.accessToken);
  const config = await call().post(`${loanPath}/configs`).set("Authorization", auth(maker))
    .send({ name: "Test loan", type: "KONVENSIONAL", rateType: "BUNGA", rate: 12, maxTermMonths: 12 });
  expect(config.status).toBe(201);
  const loan = { memberId: member.id, loanConfigId: config.body.data.id, unitId: branch.id, principalAmount: 500000, termMonths: 3, acknowledgeBmpp: true, disbursedAt: "2026-12-04" };
  const submit = (idToken?: string) => call().post(loanPath).set("Authorization", auth(maker)).send({ ...loan, idToken });
  const readiness = (unitId: string) => call().get(`${loanPath}/disbursement-readiness`).set("Authorization", auth(maker)).query({ unitId });
  expect((await readiness(defaultUnit.id)).body.data.ready).toBe(false);
  expect((await readiness(branch.id)).body.data.ready).toBe(true);
  expect((await call().post(loanPath).set("Authorization", auth(maker))
    .send({ ...loan, unitId: defaultUnit.id, idToken: "maker:totp" })).status).toBe(403);
  for (const proof of [undefined, "maker:totp:180", "maker:password", "checker:totp"]) {
    expect((await submit(proof)).body.error.code).toBe("MFA_REQUIRED");
  }

  const submitted = await submit("maker:totp");
  expect(submitted.status).toBe(202);
  const id = submitted.body.data.approvalId;
  expect((await submit("maker:totp")).status).toBe(409);
  const approve = (session: Session, idToken: string) => call().post(`${loanPath}/approvals/${id}/approve`)
    .set("Authorization", auth(session)).send({ idToken });
  expect(await db.loan.count({ where: { tenantId: maker.user.tenantId } })).toBe(0);
  expect((await approve(maker, "maker:totp")).status).toBe(403);
  expect((await approve(outsider, "outside:totp")).status).toBe(404);
  expect((await approve(checker, "checker:password")).body.error.code).toBe("MFA_REQUIRED");
  const queue = await call().get(`${loanPath}/approvals`).set("Authorization", auth(checker));
  expect(queue.body.data.items).toMatchObject([{ id, canApprove: true, summary: { principal: "500000" } }]);

  getUser.mockResolvedValueOnce({ disabled: false }).mockResolvedValueOnce({ disabled: false });
  expect((await approve(checker, "checker:totp")).status).toBe(403);
  const results = await Promise.all([approve(checker, "checker:totp"), approve(checker, "checker:totp")]);
  expect(results.filter((response) => response.status === 201)).toHaveLength(1);
  expect(await db.loan.count({ where: { tenantId: maker.user.tenantId, unitId: branch.id, status: "ACTIVE" } })).toBe(1);
  const approval = await db.financialApproval.findUniqueOrThrow({ where: { id } });
  expect(approval).toMatchObject({ requestedBy: maker.user.id, approvedBy: checker.user.id });
  expect(await db.auditLog.count({ where: { entityId: id, tenantId: maker.user.tenantId } })).toBe(2);
});

it("posts a loan after two migrated password accounts approve with NexKop proofs", async () => {
  const maker = await setupTenant();
  const tenantId = maker.user.tenantId;
  const checker = await createStaffSession(tenantId, "demo", "Manager", "local-checker@test.example");
  const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
  const member = await createMemberWithPokokSaving(maker.accessToken);
  const config = await call().post(`${loanPath}/configs`).set("Authorization", auth(maker))
    .send({ name: "Local verification loan", type: "KONVENSIONAL", rateType: "BUNGA", rate: 12, maxTermMonths: 12 });
  expect(config.status).toBe(201);

  vi.stubEnv("SISKOP_HOSTING", "hostinger-production");
  vi.stubEnv("STAFF_LOCAL_PASSWORD_ENABLED", "true");
  vi.stubEnv("STAFF_LOCAL_TOTP_KEY", Buffer.alloc(32, 17).toString("base64url"));
  getUser.mockRejectedValue(new Error("Firebase offline"));
  vi.mocked(verifyFirebaseIdentity).mockClear();
  const password = "fixture-local-loan-password";
  const hash = await hashMigratedStaffPassword(password);
  const version = new Date();
  const local = [];
  for (const [i, staff] of [maker, checker].entries()) {
    const uid = `local-loan-${i}`;
    const seed = Buffer.alloc(20, 18 + i);
    const identity = await db.accountIdentity.create({ data: {
      firebaseUid: uid, localEmail: staff.user.email, localPasswordHash: hash, localPasswordChangedAt: version
    } });
    await db.accountIdentity.update({ where: { id: identity.id },
      data: { localTotpSecret: sealTotp(seed, `staff:${identity.id}`), localTotpLastStep: 0 } });
    const user = await db.user.update({ where: { id: staff.user.id, tenantId },
      data: { identityId: identity.id, authProvider: "password" }, include: { role: true, unitAssignments: true } });
    const proof = await createLocalFinancialProof(
      { password, code: totpAt(seed, Math.floor(Date.now() / 30_000)) }, staff.user.email, uid, version.getTime()
    );
    local.push({ proof, session: await sessionFor(user, Math.floor(Date.now() / 1000), true, version) });
  }

  const submitted = await call().post(loanPath).set("Authorization", auth(local[0]!.session)).send({
    memberId: member.id, loanConfigId: config.body.data.id, unitId: unit.id, principalAmount: 500000, termMonths: 3,
    acknowledgeBmpp: true, disbursedAt: "2026-12-04", idToken: local[0]!.proof
  });
  expect(submitted.status, JSON.stringify(submitted.body.error)).toBe(202);
  const id = submitted.body.data.approvalId;
  const approved = await call().post(`${loanPath}/approvals/${id}/approve`).set("Authorization", auth(local[1]!.session))
    .send({ idToken: local[1]!.proof });
  expect(approved.status, JSON.stringify(approved.body.error)).toBe(201);
  expect(await db.loan.count({ where: { tenantId, unitId: unit.id, status: "ACTIVE" } })).toBe(1);
  expect(verifyFirebaseIdentity).not.toHaveBeenCalled();
  expect(getUser).not.toHaveBeenCalled();
});

it("keeps a partner's payout account unchanged until another platform admin approves the exact request", async () => {
  const makerStaff = await setupTenant();
  const checkerStaff = await createStaffSession(makerStaff.user.tenantId, "demo", "Super Admin", "platform-checker@test.example");
  await attach(makerStaff, "platform-maker", true);
  await attach(checkerStaff, "platform-checker", true);
  const maker = await login("demo", makerStaff.user.email, "rahasia123");
  const checker = await login("demo", checkerStaff.user.email, "rahasia123");
  const partner = await makePartner();
  const path = `/api/platform/partners/${partner.id}`;
  const account = { bankName: "Mandiri", bankAccountNo: "9876543210", bankAccountName: "Rekening Baru" };
  const direct = await call().patch(path).set("Authorization", auth(maker)).send(account);
  expect(direct.status).toBe(409);

  const pending = await call().post(`${path}/payout-account-approvals`).set("Authorization", auth(maker))
    .send({ account, idToken: "platform-maker:totp" });
  expect(pending.status).toBe(202);
  const id = pending.body.data.approvalId;
  const competing = await call().post(`${path}/payout-account-approvals`).set("Authorization", auth(maker))
    .send({ account: { ...account, bankAccountNo: "7777777777" }, idToken: "platform-maker:totp:1" });
  expect(competing.status).toBe(202);
  const current = () => db.referralPartner.findUniqueOrThrow({ where: { id: partner.id } });
  expect((await current()).bankAccountNo).toBe(partner.bankAccountNo);
  const approve = (session: Session, idToken: string) => call().post(`${path}/payout-account-approvals/${id}/approve`)
    .set("Authorization", auth(session)).send({ idToken, account: { ...account, bankAccountNo: "111110000" } });
  expect((await approve(maker, "platform-maker:totp")).status).toBe(403);
  expect((await approve(checker, "platform-checker:totp")).status).toBe(200);
  expect(await current()).toMatchObject(account);
  expect((await approve(checker, "platform-checker:totp")).status).toBe(404);
  const stale = await call().post(`${path}/payout-account-approvals/${competing.body.data.approvalId}/approve`)
    .set("Authorization", auth(checker)).send({ idToken: "platform-checker:totp:1" });
  expect(stale.status).toBe(409);
  expect(await current()).toMatchObject(account);
  const audit = await db.pricingAuditLog.findFirstOrThrow({ where: { entityId: partner.id, action: "UPDATED" } });
  expect(JSON.stringify(audit.after)).not.toContain(account.bankAccountNo);

  const expiredId = competing.body.data.approvalId;
  const expired = await db.financialApproval.update({ where: { id: expiredId }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const requestAudit = await db.auditLog.findFirstOrThrow({
    where: { tenantId: maker.user.tenantId, entityId: expiredId, action: "financial_approval.requested" }
  });
  const pendingAgain = await call().post(`${path}/payout-account-approvals`).set("Authorization", auth(maker))
    .send({ account: { ...account, bankAccountNo: "8888888888" }, idToken: "platform-maker:totp:2" });
  expect(pendingAgain.status).toBe(202);
  const pendingId = pendingAgain.body.data.approvalId;
  const readApproval = (id: string) => db.financialApproval.findUniqueOrThrow({ where: { id } });
  const unexpired = await readApproval(pendingId);
  const approved = await readApproval(id);
  expect(approved).toMatchObject({ payload: {}, summary: {} });
  const loan = await db.financialApproval.create({ data: {
    scope: `tenant:${maker.user.tenantId}`, kind: "LOAN_DISBURSEMENT", targetId: "test-loan",
    requestedBy: maker.user.id, requesterName: expired.requesterName, expiresAt: expired.expiresAt,
    payload: { principal: "500000" }, summary: { principal: "500000" }
  } });

  vi.stubEnv("SCHEDULER_SECRET", "test-scheduler-secret");
  const runDaily = () => call().post("/api/scheduler/run-daily").set("x-scheduler-token", "test-scheduler-secret").expect(200);
  expect((await runDaily()).body.data.payoutApprovalRedaction).toEqual({ redacted: 1, failed: 0 });
  expect(await readApproval(expiredId)).toEqual({ ...expired, payload: {}, summary: {} });
  expect(await readApproval(pendingId)).toEqual(unexpired);
  expect(await readApproval(id)).toEqual(approved);
  expect(await readApproval(loan.id)).toEqual(loan);
  expect(await db.auditLog.findUnique({ where: { id: requestAudit.id } })).toEqual(requestAudit);
  expect(await current()).toMatchObject(account);
  expect((await runDaily()).body.data.payoutApprovalRedaction).toEqual({ redacted: 0, failed: 0 });
});

it("lets an active platform admin change the staff MFA policy only with a fresh, single-use authenticator proof", async () => {
  const tenantAdmin = await setupTenant();
  const tenantId = tenantAdmin.user.tenantId;
  const admin = await createStaffSession(tenantId, "demo", "Super Admin", "security-admin@test.example");
  const lender = await createStaffSession(tenantId, "demo", "Manager", "lender@test.example");
  const googleStaff = await createStaffSession(tenantId, "demo", "Teller", "google-staff@test.example");
  await attach(admin, "security-admin", true);
  await attach(lender, "lender");
  await attach(googleStaff, "google-staff");
  const ordinary = await createStaffSession(tenantId, "demo", "Viewer", "ordinary@test.example");
  await attach(ordinary, "ordinary");
  await attach(tenantAdmin, "access-admin");
  const role = await db.role.findUniqueOrThrow({ where: { id: tenantAdmin.user.roleId, tenantId } });
  const permissions = { ...(role.permissions as Record<string, object>), loans: {} };
  await db.role.update({ where: { id: role.id, tenantId }, data: { permissions } });
  const accessAdmin = await login("demo", tenantAdmin.user.email, "rahasia123");
  const enrolled = {
    uid: "ordinary", disabled: false, providerData: [{ providerId: "password" }],
    multiFactor: { enrolledFactors: [{ factorId: "totp" }] }
  };
  getUsers.mockImplementation(async (ids: Array<{ uid: string }>) => ({ users: [
    enrolled, { ...enrolled, uid: "access-admin" },
    { ...enrolled, uid: "google-staff", providerData: [{ providerId: "google.com" }] }
  ].filter((account) => ids.some(({ uid }) => uid === account.uid)) }));
  getUser.mockImplementation(async (uid: string) => {
    expect(["ordinary", "access-admin"]).toContain(uid);
    return { ...enrolled, uid };
  });
  const passwordSession = await login("demo", admin.user.email, "rahasia123");
  const user = await db.user.findUniqueOrThrow({
    where: { id: admin.user.id }, include: { role: true, unitAssignments: true }
  });
  const verifiedSession = await sessionFor(user, proofClock, true);
  const path = "/api/platform/security/staff-mfa";
  const read = () => call().get(path).set("Authorization", auth(verifiedSession));
  const update = (session: Session, required: boolean, idToken: string) =>
    call().put(path).set("Authorization", auth(session)).send({ required, idToken });
  const staffSetup = () => call().get("/api/config/setup").set("Authorization", auth(accessAdmin));

  try {
    expect((await read()).body.data).toMatchObject({ required: false, ordinaryOnlyOff: false });
    expect((await update(ordinary, true, "security-admin:totp")).status).toBe(403);
    for (const proof of ["security-admin:password", "security-admin:totp:180", "other:totp"]) {
      expect((await update(passwordSession, true, proof)).body.error.code).toBe("MFA_REQUIRED");
    }
    expect((await staffSetup()).status).toBe(200);
    expect((await update(passwordSession, true, "security-admin:totp")).body.data).toMatchObject({ required: true });
    expect((await staffSetup()).body.error.code).toBe("MFA_REQUIRED");
    await expect(login("demo", accessAdmin.user.email, "rahasia123")).rejects.toMatchObject({ code: "MFA_REQUIRED" });
    expect((await update(verifiedSession, false, "security-admin:totp")).status).toBe(409);
    expect((await read()).body.data).toMatchObject({ required: true });
    requireFirebaseUserUpdatePermission.mockRejectedValueOnce(conflict("Firebase update permission missing"));
    expect((await update(verifiedSession, false, "security-admin:totp:1")).body.error.message).toBe("Firebase update permission missing");
    expect((await read()).body.data).toMatchObject({ required: true, cleanupPending: false });
    expect(getUsers).not.toHaveBeenCalled();
    updateUser.mockRejectedValueOnce(new Error("Firebase temporarily unavailable"));
    expect((await update(verifiedSession, false, "security-admin:totp:1")).body.data)
      .toMatchObject({ required: false, ordinaryOnlyOff: true, cleanupPending: true });
    expect(await reconcileOrdinaryStaffTotp()).toBe(false);
    expect(getUsers.mock.lastCall?.[0]).toEqual(expect.arrayContaining([{ uid: "ordinary" }, { uid: "google-staff" }]));
    expect(getUsers.mock.lastCall?.[0]).not.toEqual(expect.arrayContaining([{ uid: "security-admin" }]));
    expect(getUsers.mock.lastCall?.[0]).not.toEqual(expect.arrayContaining([{ uid: "lender" }]));
    expect(getUsers.mock.lastCall?.[0]).not.toEqual(expect.arrayContaining([{ uid: "access-admin" }]));
    getUsers.mockClear();
    expect(await reconcileOrdinaryStaffTotp()).toBe(false);
    expect(getUsers).not.toHaveBeenCalled();
    expect(updateUser.mock.calls).toEqual([
      ["ordinary", { multiFactor: { enrolledFactors: [] } }],
      ["ordinary", { multiFactor: { enrolledFactors: [] } }]
    ]);
    expect(await db.auditLog.count({ where: { tenantId, entityId: ordinary.user.id, action: "platform.staff_totp.removed" } })).toBe(1);
    expect((await read()).body.data).toMatchObject({ required: false, ordinaryOnlyOff: true });
    expect((await call().get("/api/platform/security/staff-mfa").set("Authorization", auth(passwordSession))).body.error.code)
      .toBe("MFA_REQUIRED");
    expect((await call().get("/api/config/setup").set("Authorization", auth(lender))).body.error.code).toBe("MFA_REQUIRED");
    expect((await call().post("/api/onboarding/authenticator-enrollment").send({ idToken: "ordinary:password" })).status).toBe(403);
    expect((await call().post("/api/onboarding/authenticator-enrollment").send({ idToken: "lender:password" })).status).toBe(200);
    expect((await staffSetup()).body.error.code).toBe("MFA_REQUIRED");
    expect((await call().post("/api/onboarding/authenticator-enrollment").send({ idToken: "access-admin:password" })).status).toBe(200);
    expect((await call().put("/api/config/roles/" + role.id).set("Authorization", auth(verifiedSession))
      .send({ permissions: { ...permissions, users: {}, roles: {}, config: {} } })).status).toBe(200);
    expect((await read()).body.data.cleanupPending).toBe(true);
    expect(await reconcileOrdinaryStaffTotp()).toBe(false);
    expect(getUsers.mock.lastCall?.[0]).toContainEqual({ uid: "access-admin" });

    const audit = await db.auditLog.findMany({
      where: { tenantId: ordinary.user.tenantId, actorUserId: admin.user.id, action: "platform.staff_mfa.updated" },
      select: { after: true }, orderBy: { createdAt: "asc" }
    });
    expect(audit).toEqual([{ after: { required: true } }, { after: { required: false } }]);
  } finally {
    await db.platformSecuritySetting.deleteMany({});
  }
});

it("defaults the Contabo release to ordinary-staff Off and clears existing TOTP only after the permission check", async () => {
  const platform = await setupTenant();
  const tenantId = platform.user.tenantId;
  const approver = await createStaffSession(tenantId, "demo", "Manager", "default-approver@test.example");
  const ordinary = await createStaffSession(tenantId, "demo", "Viewer", "default-ordinary@test.example");
  await attach(platform, "default-platform", true);
  await attach(approver, "default-approver");
  await attach(ordinary, "default-ordinary");
  const platformUser = await db.user.findUniqueOrThrow({
    where: { id: platform.user.id }, include: { role: true, unitAssignments: true }
  });
  const verified = await sessionFor(platformUser, proofClock, true);
  const read = () => call().get("/api/platform/security/staff-mfa").set("Authorization", auth(verified));
  const status = (cleanupPending: boolean) => ({ required: false, ordinaryOnlyOff: true, cleanupPending });
  vi.stubEnv("SISKOP_HOSTING", "contabo");
  vi.stubEnv("STAFF_MFA_ROLLOUT_ENABLED", "true");
  try {
    expect((await read()).body.data).toEqual(status(true));
    await expect(sessionFor(platformUser)).rejects.toMatchObject({ code: "MFA_REQUIRED" });
    await expect(login("demo", approver.user.email, "rahasia123")).rejects.toMatchObject({ code: "MFA_REQUIRED" });
    expect((await call().post("/api/onboarding/authenticator-enrollment")
      .send({ idToken: "default-ordinary:password" })).status).toBe(403);

    requireFirebaseUserUpdatePermission.mockRejectedValueOnce(conflict("Firebase update permission missing"));
    await expect(reconcileOrdinaryStaffTotp()).rejects.toThrow("Firebase update permission missing");
    expect(await db.platformSecuritySetting.findUnique({ where: { id: "singleton" } })).toBeNull();
    expect(getUsers).not.toHaveBeenCalled();

    const enrolled = {
      uid: "default-ordinary", disabled: false, providerData: [{ providerId: "password" }],
      multiFactor: { enrolledFactors: [{ factorId: "totp" }] }
    };
    getUsers.mockResolvedValue({ users: [enrolled] });
    getUser.mockResolvedValue(enrolled);

    expect(await reconcileOrdinaryStaffTotp()).toBe(false);
    expect(getUsers.mock.calls).toEqual([[[{ uid: enrolled.uid }]]]);
    expect(updateUser.mock.calls).toEqual([[enrolled.uid, { multiFactor: { enrolledFactors: [] } }]]);
    expect((await read()).body.data).toEqual(status(false));
    await expect(login("demo", ordinary.user.email, "rahasia123")).resolves.toMatchObject({ user: { id: ordinary.user.id } });

    await db.platformSecuritySetting.update({ where: { id: "singleton" }, data: { staffMfaRequired: true } });
    expect(await reconcileOrdinaryStaffTotp()).toBe(false);
    expect((await read()).body.data).toMatchObject({ required: true, ordinaryOnlyOff: false });
    expect(updateUser).toHaveBeenCalledTimes(1);
  } finally {
    await db.platformSecuritySetting.deleteMany({});
  }
});

it("defers the Contabo MFA rollout even if a stored policy already has cleanup queued", async () => {
  const platform = await setupTenant();
  const tenantId = platform.user.tenantId;
  const ordinary = await createStaffSession(tenantId, "demo", "Viewer", "deferred-ordinary@test.example");
  await attach(platform, "deferred-platform", true);
  await attach(ordinary, "deferred-ordinary");
  vi.stubEnv("SISKOP_HOSTING", "contabo");
  vi.stubEnv("STAFF_MFA_ROLLOUT_ENABLED", "");
  vi.stubEnv("STAFF_MFA_REQUIRED", "true");

  try {
    await db.platformSecuritySetting.create({ data: { staffMfaRequired: true } });
    const session = await login("demo", platform.user.email, "rahasia123");
    expect(session.user.isPlatformAdmin).toBe(true);

    await db.platformSecuritySetting.update({
      where: { id: "singleton" }, data: { staffMfaRequired: false, ordinaryTotpCleanupPending: true }
    });
    const path = "/api/platform/security/staff-mfa";
    const result = await call().get(path).set("Authorization", auth(session));
    expect(result.body.data).toEqual({ required: false, ordinaryOnlyOff: false, cleanupPending: false });
    expect((await call().put(path).set("Authorization", auth(session))
      .send({ required: false, idToken: "deferred-platform:totp" })).status).toBe(409);
    expect(await reconcileOrdinaryStaffTotp()).toBe(false);
    expect((await call().post("/api/onboarding/authenticator-enrollment")
      .send({ idToken: "deferred-ordinary:password" })).status).toBe(200);
    expect(requireFirebaseUserUpdatePermission).not.toHaveBeenCalled();
    expect(getUsers).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
    expect(await db.platformSecuritySetting.findUnique({ where: { id: "singleton" } }))
      .toMatchObject({ staffMfaRequired: false, ordinaryTotpCleanupPending: true });
  } finally {
    await db.platformSecuritySetting.deleteMany({});
  }
});
