import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db } from "../src/lib/db.js";
import bcrypt from "bcryptjs";
import { sealTotp, totpAt } from "../src/modules/auth/local-totp.js";
import { firebaseHosting } from "../src/hosting/firebase.js";
import { authenticateStaffPassword } from "../src/modules/auth/staff-password-activation.js";
import { confirmPayment } from "../src/lib/payments/confirm.js";
import { createPayout, markPayoutPaid } from "../src/modules/referrals/payout-service.js";
import { seedCatalog, resetCatalog, makeSubscribedTenant } from "./billing-fixture.js";
import { cleanReferrals, makePartner, makeReferral } from "./referral-fixture.js";
import { app, setupTenant } from "./helpers.js";

const email = "mitra@portal.example";
const password = "Mitra-fixture-strong-password";
const uid = "nexkop-local-partner-test";
const login = (server = app(), credentials: object = { email, password }) => request(server).post("/api/partners/login").send(credentials);
const cookie = (res: request.Response) => [...new Map((res.headers["set-cookie"] as unknown as string[]).map(c => {
  const value = c.split(";")[0]!;
  return [value.split("=")[0], value];
})).values()].join("; ");
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", "test-secret");
  vi.stubEnv("SISKOP_HOSTING", "hostinger-production");
  vi.stubEnv("STAFF_LOCAL_PASSWORD_ENABLED", "true");
  vi.stubEnv("FIREBASE_AUTH_DISABLED", "true");
  vi.stubEnv("STAFF_LOCAL_TOTP_KEY", Buffer.alloc(32, 7).toString("base64url"));
  await cleanReferrals();
  await db.tenant.deleteMany({});
  await db.accountIdentity.deleteMany({ where: { localEmail: email } });
  await seedCatalog();
  await db.accountIdentity.create({ data: { firebaseUid: uid, localEmail: email,
    localPasswordHash: await bcrypt.hash(password, 4), localPasswordChangedAt: new Date() } });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await cleanReferrals();
  await db.tenant.deleteMany({});
  await db.accountIdentity.deleteMany({ where: { localEmail: { in: [email, "changed@example.com"] } } });
  await resetCatalog();
});

it("shows only the signed-in partner's referrals, earned commissions and paid payouts", async () => {
  const own = await makePartner({ email: email.toUpperCase() });
  const other = await makePartner();
  for (const [partner, tag] of [[own, "PORTAL-OWN"], [other, "PORTAL-OTHER"]] as const) {
    const { tenant, invoice } = await makeSubscribedTenant({ tag });
    await makeReferral(tenant.id, { partnerId: partner.id, attributedAt: new Date() });
    await confirmPayment(invoice!.id);
    const payout = await createPayout("admin", { partnerId: partner.id, periodEnd: "2099-12-31" });
    await markPayoutPaid("admin", payout.id, { transferRef: `TRANSFER-${tag}`, taxWithheld: "0" });
  }
  await db.referralPartner.update({ where: { id: own.id }, data: { notes: "Internal admin notes" } });
  const signedIn = await login();
  expect(signedIn.status).toBe(200);
  expect(cookie(signedIn)).toContain("siskop_mitra=");
  const res = await request(app()).get(`/api/partners/me?partnerId=${other.id}`).set("Cookie", cookie(signedIn));
  expect(res.status).toBe(200);
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.body.data).toMatchObject({ code: own.code, referredTenants: 1 });
  expect(res.body.data.referrals).toHaveLength(1);
  expect(res.body.data.commissions).toHaveLength(1);
  expect(res.body.data.payouts).toHaveLength(1);
  expect(res.body.data.commissions[0].status).toBe("PAID");
  expect(res.body.data.commissions[0].payoutId).toBe(res.body.data.payouts[0].id);
  expect(res.body.data.referrals[0].pipelineStage).toBe("ACTIVE");
  expect(res.body.data.payouts[0].transferRef).toBe("TRANSFER-PORTAL-OWN");
  expect(JSON.stringify(res.body.data)).not.toMatch(/PORTAL-OTHER|Internal admin notes|ktpNo|bankAccountNo|flaggedSelfReferral|voidReason/);
  const identity = await db.accountIdentity.findUniqueOrThrow({ where: { localEmail: email }, include: { user: true } });
  expect(identity.user).toBeNull();
  await expect(authenticateStaffPassword({ email, password })).rejects.toThrow();
});

it("does not create an incomplete tenant through the retired referral endpoint", async () => {
  await makePartner({ email: email });
  const signedIn = await login();
  const before = await db.tenant.count();
  const res = await request(app()).post("/api/partners/referrals").set("Cookie", cookie(signedIn)).send({ name: "Koperasi Uji" });
  expect(res.status).toBe(404);
  expect(await db.tenant.count()).toBe(before);
  expect(await db.tenantReferral.count()).toBe(0);
});

it.each(["PENDING", "SUSPENDED", "REJECTED"] as const)("denies %s partners", async status => {
  await makePartner({ email: email, status });
  expect((await login()).status).toBe(401);
});
it("denies unknown, ambiguous and incorrect credentials without Firebase", async () => {
  expect((await login()).status).toBe(401);
  await makePartner({ email });
  expect((await login(app(), { email, password: "wrong-password" })).status).toBe(401);
  await makePartner({ email });
  expect((await login()).status).toBe(401);
});
it("does not let an old rejected application prevent an approved applicant signing in", async () => {
  await makePartner({ email: email, status: "REJECTED" });
  const p = await makePartner({ email: email });
  const res = await login();
  expect(res.status).toBe(200);
  expect((await request(app()).get("/api/partners/me").set("Cookie", cookie(res))).body.data.code).toBe(p.code);
});
it.each(["suspend", "email", "delete", "revoke", "disable-identity", "change-identity-email", "enable-mfa"])("invalidates an existing session after %s", async change => {
  const p = await makePartner({ email: email });
  const res = await login();
  if (change === "suspend") await db.referralPartner.update({ where: { id: p.id }, data: { status: "SUSPENDED" } });
  if (change === "email") await db.referralPartner.update({ where: { id: p.id }, data: { email: "changed@example.com" } });
  if (change === "delete") await db.referralPartner.delete({ where: { id: p.id } });
  if (change === "revoke") await db.accountIdentity.update({ where: { localEmail: email }, data: { localPasswordChangedAt: new Date(Date.now() + 1000) } });
  if (change === "disable-identity") await db.accountIdentity.update({ where: { localEmail: email }, data: { isActive: false } });
  if (change === "change-identity-email") await db.accountIdentity.update({ where: { localEmail: email }, data: { localEmail: "changed@example.com" } });
  if (change === "enable-mfa") await db.accountIdentity.update({ where: { localEmail: email }, data: { localTotpSecret: "enabled" } });
  const denied = await request(app()).get("/api/partners/me").set("Cookie", cookie(res));
  expect(denied.status).toBe(401);
  expect(denied.body.data).toBeUndefined();
});
it("rejects missing, forged, expired and wrong-audience cookies, including tenant credentials", async () => {
  const p = await makePartner({ email: email });
  const claims = { sub: p.id, uid, email, passwordVersion: Date.now(), mfa: false, typ: "mitra" };
  const tenant = await setupTenant();
  for (const token of ["", "forged", tenant.accessToken,
    jwt.sign(claims, "test-secret", { audience: "siskop-mitra", expiresIn: -1 }),
    jwt.sign(claims, "test-secret", { audience: "siskop-onboarding" })]) {
    expect((await request(app()).get("/api/partners/me").set("Cookie", `siskop_mitra=${token}`)).status).toBe(401);
  }
  const res = await login();
  expect((await request(app()).get("/api/platform/partners").set("Cookie", cookie(res))).status).toBe(401);
  expect((await request(app()).get(`/api/partners/${p.id}`).set("Cookie", cookie(res))).status).toBe(404);
});
it("rejects foreign-origin session changes and malformed login requests", async () => {
  expect((await request(app()).post("/api/partners/login").set("Origin", "https://evil.example").send({ email, password })).status).toBe(403);
  expect((await request(app()).post("/api/partners/logout").set("Origin", "https://evil.example").send({})).status).toBe(403);
  expect((await request(app()).post("/api/partners/login").send({ email: email })).status).toBe(422);
});
it("supports Firebase Hosting cookies, restores the session, and clears it on logout", async () => {
  await makePartner({ email: email });
  const hosted = express().use(firebaseHosting(), app());
  const res = await login(hosted);
  expect(cookie(res)).toContain("__session=");
  expect(res.headers["set-cookie"].join(";")).toMatch(/HttpOnly/);
  expect((await request(hosted).get("/api/partners/me").set("Cookie", cookie(res))).status).toBe(200);
  const out = await request(hosted).post("/api/partners/logout").set("Cookie", cookie(res)).send({});
  expect(out.status).toBe(200);
  expect(cookie(out)).toBe("__session=");
  expect((await request(hosted).get("/api/partners/me").set("Cookie", cookie(out))).status).toBe(401);
});

it("preserves native authenticator verification and rejects code reuse", async () => {
  await makePartner({ email });
  const account = await db.accountIdentity.findUniqueOrThrow({ where: { localEmail: email } });
  const secret = Buffer.alloc(20, 9);
  await db.accountIdentity.update({ where: { id: account.id }, data: {
    localTotpSecret: sealTotp(secret, `staff:${account.id}`), localTotpLastStep: -1
  } });
  const challenge = await login();
  expect(challenge.body.data).toEqual({ next: "authenticator_code" });
  expect(cookie(challenge)).toBe("siskop_mitra=");
  expect((await login(app(), { email, password, code: "000000" })).status).toBe(401);
  const credentials = { email, password, code: totpAt(secret, Math.floor(Date.now() / 30000)) };
  const signedIn = await login(app(), credentials);
  expect(signedIn.status).toBe(200);
  expect((await request(app()).get("/api/partners/me").set("Cookie", cookie(signedIn))).status).toBe(200);
  expect((await login(app(), credentials)).status).toBe(401);
});
it("rejects Firebase proof and disabled native authentication", async () => {
  await makePartner({ email });
  expect((await login(app(), { idToken: "retired-firebase-proof" })).status).toBe(422);
  vi.stubEnv("STAFF_LOCAL_PASSWORD_ENABLED", "false");
  expect((await login()).status).toBe(401);
});
