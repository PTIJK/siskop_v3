import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db } from "../src/lib/db.js";
import { unauthorized } from "../src/lib/errors.js";
import { firebaseHosting } from "../src/hosting/firebase.js";
import { verifyFirebaseIdentity, assertFirebaseSession } from "../src/modules/onboarding/firebase.js";
import { confirmPayment } from "../src/lib/payments/confirm.js";
import { createPayout, markPayoutPaid } from "../src/modules/referrals/payout-service.js";
import { seedCatalog, resetCatalog, makeSubscribedTenant } from "./billing-fixture.js";
import { cleanReferrals, makePartner, makeReferral } from "./referral-fixture.js";
import { app, setupTenant } from "./helpers.js";

vi.mock("../src/modules/onboarding/firebase.js", () => ({
  verifyFirebaseIdentity: vi.fn(), assertFirebaseSession: vi.fn(async () => {})
}));
const proof = { uid: "partner-firebase", email: "mitra@portal.example", provider: "password" as const, authTime: Math.floor(Date.now() / 1000), emailVerified: true, firebaseMfa: false };
const login = (server = app()) => request(server).post("/api/partners/login").send({ idToken: "proof" });
const cookie = (res: request.Response) => [...new Map((res.headers["set-cookie"] as unknown as string[]).map(c => {
  const value = c.split(";")[0]!;
  return [value.split("=")[0], value];
})).values()].join("; ");
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", "test-secret");
  await cleanReferrals();
  await db.tenant.deleteMany({});
  await seedCatalog();
  vi.mocked(verifyFirebaseIdentity).mockResolvedValue(proof);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await cleanReferrals();
  await db.tenant.deleteMany({});
  await resetCatalog();
});

it("shows only the signed-in partner's referrals, earned commissions and paid payouts", async () => {
  const own = await makePartner({ email: proof.email.toUpperCase() });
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
  expect(assertFirebaseSession).toHaveBeenCalledWith(proof.uid, proof.authTime);
});

it("does not create an incomplete tenant through the retired referral endpoint", async () => {
  await makePartner({ email: proof.email });
  const signedIn = await login();
  const before = await db.tenant.count();
  const res = await request(app()).post("/api/partners/referrals").set("Cookie", cookie(signedIn)).send({ name: "Koperasi Uji" });
  expect(res.status).toBe(404);
  expect(await db.tenant.count()).toBe(before);
  expect(await db.tenantReferral.count()).toBe(0);
});

it.each(["PENDING", "SUSPENDED", "REJECTED"] as const)("denies %s partners", async status => {
  await makePartner({ email: proof.email, status });
  expect((await login()).status).toBe(403);
});
it("denies unknown, ambiguous, unverified and invalid identities", async () => {
  expect((await login()).status).toBe(403);
  await makePartner({ email: proof.email });
  vi.mocked(verifyFirebaseIdentity).mockResolvedValueOnce({ ...proof, emailVerified: false });
  expect((await login()).status).toBe(403);
  await makePartner({ email: proof.email });
  expect((await login()).status).toBe(403);
  vi.mocked(verifyFirebaseIdentity).mockRejectedValueOnce(unauthorized("Invalid proof"));
  expect((await login()).status).toBe(401);
});
it("does not let an old rejected application prevent an approved applicant signing in", async () => {
  await makePartner({ email: proof.email, status: "REJECTED" });
  const p = await makePartner({ email: proof.email });
  const res = await login();
  expect(res.status).toBe(200);
  expect((await request(app()).get("/api/partners/me").set("Cookie", cookie(res))).body.data.code).toBe(p.code);
});
it.each(["suspend", "email", "delete", "revoke"])("invalidates an existing session after %s", async change => {
  const p = await makePartner({ email: proof.email });
  const res = await login();
  if (change === "suspend") await db.referralPartner.update({ where: { id: p.id }, data: { status: "SUSPENDED" } });
  if (change === "email") await db.referralPartner.update({ where: { id: p.id }, data: { email: "changed@example.com" } });
  if (change === "delete") await db.referralPartner.delete({ where: { id: p.id } });
  if (change === "revoke") vi.mocked(assertFirebaseSession).mockRejectedValueOnce(unauthorized("Revoked"));
  const denied = await request(app()).get("/api/partners/me").set("Cookie", cookie(res));
  expect(denied.status).toBe(401);
  expect(denied.body.data).toBeUndefined();
});
it("rejects missing, forged, expired and wrong-audience cookies, including tenant credentials", async () => {
  const p = await makePartner({ email: proof.email });
  const claims = { sub: p.id, uid: proof.uid, email: proof.email, authTime: proof.authTime, typ: "mitra" };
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
  expect((await request(app()).post("/api/partners/login").set("Origin", "https://evil.example").send({ idToken: "proof" })).status).toBe(403);
  expect((await request(app()).post("/api/partners/logout").set("Origin", "https://evil.example").send({})).status).toBe(403);
  expect((await request(app()).post("/api/partners/login").send({ email: proof.email })).status).toBe(422);
});
it("supports Firebase Hosting cookies, restores the session, and clears it on logout", async () => {
  await makePartner({ email: proof.email });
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
