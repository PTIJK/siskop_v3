import { createHmac } from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db } from "../src/lib/db.js";
import { importAllowlistedStaffPasswords } from "../src/modules/auth/import-staff-passwords.js";
import { importedStaffPasswordPrefix } from "../src/modules/auth/imported-staff-password.js";
import { assertLocalStaffSession, authenticateStaffPassword } from "../src/modules/auth/staff-password-activation.js";
import { clearCatalogCache } from "../src/lib/pricing/catalog.js";
import { loadPricingSeed, parsePricingSeed } from "../src/lib/pricing/seed.js";
import { createInvitedUser, createUser } from "../src/modules/users/service.js";
import { inviteMembership } from "../src/modules/tenant-access/invitations.js";
import { app, createStaffSession, setupTenant } from "./helpers.js";
import { seedJson } from "./pricing-fixture.js";

const center = "https://nexkop.id";
const gatewayKey = "native-account-fixture-gateway-secret-32-characters";
function signed(path: string) {
  const time = Date.now().toString();
  const host = new URL(center).hostname;
  return { Origin: center, "x-siskop-host": host, "x-siskop-time": time,
    "x-siskop-signature": createHmac("sha256", gatewayKey).update([time, "POST", path, host].join("\n")).digest("base64url") };
}
const createPassword = "nexkop test password";
const replacement = "different test password";
type Email = { to: string[]; text: string };

function localMode() {
  for (const [key, value] of Object.entries({
    SISKOP_HOSTING: "hostinger-production", STAFF_LOCAL_PASSWORD_ENABLED: "true", NEXKOP_LOCAL_ACCOUNTS_ENABLED: "true",
    FIREBASE_AUTH_DISABLED: "true", STAFF_LOCAL_TOTP_KEY: Buffer.alloc(32, 17).toString("base64url"),
    PUBLIC_APP_URL: center, TENANT_GATEWAY_SECRET: gatewayKey, TENANT_BASE_DOMAIN: "nexkop.id", TENANT_DOMAINS_ENABLED: "true", TENANT_LOGIN_SELECTION_ENABLED: "true",
    RESEND_API_KEY: "unit-test-no-real-email", RESEND_FROM_EMAIL: "NexKop <auth@example.test>", STAFF_MFA_REQUIRED: "false"
  })) vi.stubEnv(key, value);
}

beforeEach(async () => {
  if (!new URL(process.env.DATABASE_URL ?? "postgresql://localhost/missing").pathname.endsWith("_test"))
    throw new Error("Use an isolated _test database");
  await db.tenant.deleteMany({});
  await db.accountIdentity.deleteMany({});
  await db.subscriptionPackage.deleteMany({});
  await db.pricingVersion.deleteMany({});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearCatalogCache();
});

function captureEmails() {
  const messages: Email[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, request: RequestInit) => {
    expect(url).toBe("https://api.resend.com/emails");
    const email = JSON.parse(String(request.body)) as Email;
    expect(email.to[0]).toMatch(/@example\.test$/);
    messages.push(email);
    return Response.json({ id: "captured-locally" });
  }));
  return messages;
}

function tokenFromEmail(messages: Email[], parameter: string) {
  const url = messages.at(-1)!.text.match(/https:\/\/[^\s]+/)?.[0];
  return new URLSearchParams(new URL(url!).hash.slice(1)).get(parameter)!;
}

it("registers a verified trial, resumes it, and consumes a reset link once without Firebase", async () => {
  await loadPricingSeed(db, parsePricingSeed(seedJson()));
  localMode();
  const messages = captureEmails();
  const server = request(app());
  const post = (path: string) => server.post(path).set(signed(path));
  const email = "owner@example.test";
  const response = await post("/api/onboarding/registration-email").send({ email });
  expect(response.status, JSON.stringify(response.body.error)).toBe(200);
  const challenge = response.body.data.challenge;
  const code = messages[0]!.text.match(/\b[A-F0-9]{12}\b/)?.[0];
  expect(code).toBeDefined();
  const registration = {
    subscription: { packageCode: "free", billingCycle: "MONTHLY" }, tenantName: "Fixture Native",
    registrationNo: "NATIVE-01", address: "Jalan Contoh Jakarta", type: "KONVENSIONAL", adminName: "Test Owner",
    credentials: { email, password: createPassword, challenge, code }
  };
  expect((await post("/api/onboarding/register").send({ ...registration, credentials: { ...registration.credentials, code: "000000000000" } })).status).toBe(401);
  const created = await post("/api/onboarding/register").send(registration);
  expect(created.status, JSON.stringify(created.body.error)).toBe(201);
  const tenantId = created.body.data.tenantId;
  expect(created.body.data.trial).toMatchObject({ state: "PENDING_APPROVAL", endsAt: null });
  const resume = (password: string) => post("/api/tenant-access/resume-local-registration").send({ email, password, resumeTenantId: tenantId });
  expect((await resume(createPassword)).body.data).toMatchObject({ next: "awaiting_payment", status: { tenantId } });

  const before = await authenticateStaffPassword({ email, password: createPassword });
  if (!("uid" in before)) throw new Error("Expected local credentials");
  expect((await post("/api/tenant-access/request-password-reset").send({ email: "unknown@example.test" })).body.data).toEqual({ accepted: true });
  expect(messages).toHaveLength(1);
  expect((await post("/api/tenant-access/request-password-reset").send({ email })).body.data).toEqual({ accepted: true });
  const token = tokenFromEmail(messages, "password-reset");
  const changes = await Promise.all(Array.from({ length: 2 }, () => post("/api/tenant-access/complete-password-reset").send({ token, password: replacement })));
  expect(changes.map(res => res.status).sort()).toEqual([200, 401]);
  await expect(assertLocalStaffSession(before.uid, before.localPasswordVersion)).rejects.toThrow("UNAUTHORIZED");
  expect((await resume(createPassword)).status).toBe(401);
  expect((await resume(replacement)).body.data).toMatchObject({ next: "awaiting_payment" });
});

it("creates staff locally and accepts a verified mailbox invitation only once", async () => {
  const owner = await setupTenant();
  const tenantId = owner.user.tenantId;
  const role = await db.role.findFirstOrThrow({ where: { tenantId, name: "Teller" } });
  const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
  localMode();
  vi.stubEnv("FIREBASE_ACCOUNT_PROVISIONING_ENABLED", "true");
  const messages = captureEmails();
  const staff = await createUser(tenantId, { name: "New Staff", email: "new@example.test", password: createPassword, roleId: role.id, unitIds: [unit.id] });
  expect((await db.user.findUniqueOrThrow({ where: { id: staff.id } })).identityId).toBeTruthy();
  await expect(authenticateStaffPassword({ email: staff.email, password: createPassword })).resolves.toMatchObject({ firebaseMfa: false });

  const invited = await createInvitedUser(tenantId, { name: "New Invite", email: "invite@example.test", roleId: role.id, unitIds: [unit.id] });
  const link = await inviteMembership(tenantId, invited.id);
  const token = new URLSearchParams(new URL(link.invitationUrl).hash.slice(1)).get("token");
  const post = (path: string) => request(app()).post(`/api/tenant-access/${path}`).set(signed(`/api/tenant-access/${path}`));
  expect((await post("send-local-invitation").send({ token })).status).toBe(200);
  const emailToken = tokenFromEmail(messages, "invitation");
  const result = await post("accept-local-invitation").send({ emailToken, password: createPassword });
  expect(result.status, JSON.stringify(result.body.error)).toBe(200);
  expect((await post("accept-local-invitation").send({ emailToken, password: replacement })).status).toBe(403);
  await expect(authenticateStaffPassword({ email: invited.email, password: createPassword })).resolves.toMatchObject({ firebaseMfa: false });
});

it("imports a matched Firebase password in advance and replaces it with bcrypt on the next ordinary login", async () => {
  const owner = await setupTenant();
  const teller = await createStaffSession(owner.user.tenantId, "demo", "Teller", "migrated@example.test");
  const uid = "fixture-firebase-uid";
  const identity = await db.accountIdentity.create({ data: { firebaseUid: uid } });
  await db.user.update({ where: { id: teller.user.id, tenantId: teller.user.tenantId }, data: {
    identityId: identity.id, authProvider: "password", firebaseUid: uid, passwordHash: null
  } });
  localMode();
  vi.stubEnv("STAFF_PASSWORD_MIGRATION_UIDS", uid);
  const config = { algorithm: "SCRYPT", rounds: 8, memoryCost: 14, saltSeparator: "Bw==",
    signerKey: "jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==" };
  const exported = { uid, email: teller.user.email, emailVerified: true, providerData: [{ providerId: "password" }],
    passwordSalt: "42xEC+ixf3L2lw==", passwordHash: "lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==" };
  await expect(importAllowlistedStaffPasswords([{ ...exported, email: "wrong@example.test" }], config, true)).rejects.toThrow(/matching/);
  const stored = () => db.accountIdentity.findUniqueOrThrow({ where: { id: identity.id } });
  expect((await stored()).localPasswordHash).toBeNull();
  await expect(importAllowlistedStaffPasswords([exported], config, true)).resolves.toMatchObject({ imported: 1 });
  expect((await stored()).localPasswordHash?.startsWith(importedStaffPasswordPrefix)).toBe(true);
  await expect(authenticateStaffPassword({ email: teller.user.email, password: "wrong" })).rejects.toThrow("UNAUTHORIZED");
  await expect(authenticateStaffPassword({ email: teller.user.email, password: "user1password" })).resolves.toMatchObject({ uid });
  expect((await stored()).localPasswordHash).toMatch(/^\$2[aby]\$/);
  await expect(importAllowlistedStaffPasswords([exported], config, true)).resolves.toMatchObject({ imported: 0, existing: 1 });
});
