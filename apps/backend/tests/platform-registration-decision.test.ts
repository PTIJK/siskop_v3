import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { sealPii } from "../src/lib/pii.js";
import { clearCatalogCache } from "../src/lib/pricing/catalog.js";
import type { CatalogSnapshot } from "../src/lib/pricing/snapshot.js";
import { withoutTenantScope } from "../src/lib/tenant-scope.js";
import { runBillingJobs } from "../src/modules/billing/jobs.js";
import { redactExpiredRegistrations } from "../src/modules/platform/registration-privacy.js";
import { TRIAL_MS } from "../src/modules/onboarding/trial.js";
import { app, setupTenant } from "./helpers.js";
import {
  approveTenant, platformOwner, platformPost, registerCooperative, resetCatalog,
  resetRegistrations, seedCatalog, signInAs
} from "./registration-fixture.js";

vi.mock("../src/modules/onboarding/firebase.js", () => ({
  verifyFirebaseIdentity: vi.fn(),
  assertFirebaseSession: vi.fn(),
  firebaseAuth: vi.fn(async () => ({ deleteUser: vi.fn() }))
}));

const DAY = 86_400_000;
const REJECT = { reason: "PENDAFTARAN_GANDA" };

const application = () => db.registrationApplication.findFirstOrThrow({ orderBy: { submittedAt: "desc" } });
const invoicesOf = (tenantId: string) => withoutTenantScope(async () => db.invoice.findMany({ where: { tenantId } }));
const subscriptionOf = (tenantId: string) =>
  withoutTenantScope(async () => db.tenantSubscription.findUniqueOrThrow({ where: { tenantId } }));
const login = () => request(app()).post("/api/onboarding/login").send({ idToken: "verified-test-token" });
const paid = { subscription: { packageCode: "small", billingCycle: "MONTHLY" } };

async function registered(over: Record<string, unknown> = {}) {
  const res = await registerCooperative(over);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data as { tenantId: string };
}

async function publishPrice(price: string | null) {
  const v1 = await db.pricingVersion.findUniqueOrThrow({ where: { version: 1 } });
  const snapshot = structuredClone(v1.snapshot) as unknown as CatalogSnapshot;
  const small = snapshot.packages.find((p) => p.code === "small")!;
  if (price === null) small.isPublic = false;
  else small.priceMonthly = price;
  await db.pricingVersion.create({ data: { version: 2, snapshot: snapshot as never } });
  clearCatalogCache();
}

beforeAll(() => {
  process.env.JWT_SECRET ??= "test-secret";
  process.env.JWT_REFRESH_SECRET ??= "test-refresh-secret";
});
beforeEach(async () => {
  vi.stubEnv("TENANT_LOGIN_SELECTION_ENABLED", "false");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("RESEND_FROM_EMAIL", "");
  vi.stubEnv("REGISTRATION_PII_KEY", Buffer.alloc(32, 7).toString("base64url"));
  await resetRegistrations();
  await seedCatalog();
  signInAs("pemohon");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await resetRegistrations();
  await resetCatalog();
  await db.$disconnect();
});

describe("registration waits for approval", () => {
  it.each([["free", {}], ["paid", paid]])("keeps a %s registration inactive with no invoice", async (_name, over) => {
    const { tenantId } = await registered(over);

    expect((await db.tenant.findUniqueOrThrow({ where: { id: tenantId } })).isActive).toBe(false);
    expect(await invoicesOf(tenantId)).toHaveLength(0);
    const signedIn = await login();
    expect(signedIn.body.data).toMatchObject({ next: "awaiting_payment", status: { awaitingApproval: true, invoice: null } });
    expect(signedIn.body.data.session).toBeUndefined();
  });

  it("cannot be activated from the cooperative menu while waiting", async () => {
    const { tenantId } = await registered(paid);
    const owner = await platformOwner();

    const res = await request(app()).put(`/api/platform/tenants/${tenantId}`)
      .set("Authorization", `Bearer ${owner.accessToken}`).send({ isActive: true });

    expect(res.status).toBe(409);
    expect((await db.tenant.findUniqueOrThrow({ where: { id: tenantId } })).isActive).toBe(false);
  });
});

describe("POST approve", () => {
  it("rejects anonymous callers and cooperative admins", async () => {
    expect((await request(app()).post("/api/platform/registrations/x/approve")).status).toBe(401);
    const admin = await setupTenant();
    expect((await platformPost(admin.accessToken, "x/approve")).status).toBe(403);
    expect((await platformPost(admin.accessToken, "x/reject", REJECT)).status).toBe(403);
  });

  it("answers 404 for an unknown application", async () => {
    const owner = await platformOwner();
    expect((await platformPost(owner.accessToken, "tidak-ada/approve")).status).toBe(404);
  });

  it("activates a Free trial for exactly three days and lets the admin sign in", async () => {
    const { tenantId } = await registered();
    const owner = await platformOwner();

    const res = await approveTenant(tenantId, owner.accessToken);

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    expect(tenant.isActive).toBe(true);
    expect(tenant.trialEndsAt!.getTime() - tenant.trialApprovedAt!.getTime()).toBe(TRIAL_MS);
    expect(await application()).toMatchObject({ status: "APPROVED", decidedById: owner.user.id });
    expect(await db.auditLog.count({ where: { tenantId: owner.user.tenantId, action: "registration.approve", actorUserId: owner.user.id } })).toBe(1);
    expect((await login()).body.data.next).toBe("dashboard");
  });

  it("invoices a paid package at the catalog price in force at approval, staying inactive until paid", async () => {
    const { tenantId } = await registered(paid);
    await publishPrice("600000");

    expect((await approveTenant(tenantId)).status).toBe(200);

    const [invoice, ...rest] = await invoicesOf(tenantId);
    expect(rest).toHaveLength(0);
    expect(invoice).toMatchObject({ type: "REGISTRATION", status: "OPEN" });
    expect(invoice!.total.toString()).toBe("600000");
    expect(invoice!.dueDate.getTime()).toBeGreaterThan(Date.now() + 13 * DAY);
    expect(await subscriptionOf(tenantId)).toMatchObject({ pricingVersion: 2, status: "PENDING_PAYMENT" });
    expect((await db.tenant.findUniqueOrThrow({ where: { id: tenantId } })).isActive).toBe(false);
    expect((await login()).body.data.status).toMatchObject({ awaitingApproval: false, invoice: { total: "600000" } });
  });

  it("activates a zero-priced package at once, with no invoice or trial", async () => {
    const { tenantId } = await registered(paid);
    await publishPrice("0.00");

    expect((await approveTenant(tenantId)).status).toBe(200);

    const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    expect(tenant).toMatchObject({ isActive: true, trialRequestedAt: null });
    expect(await invoicesOf(tenantId)).toHaveLength(0);
  });

  it("stays PENDING when the chosen package is no longer offered", async () => {
    const { tenantId } = await registered(paid);
    await publishPrice(null);

    const res = await approveTenant(tenantId);

    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain("tidak tersedia");
    expect((await application()).status).toBe("PENDING");
  });

  it("decides once when clicked many times at once", async () => {
    const { tenantId } = await registered(paid);
    const owner = await platformOwner();
    const { id } = await application();

    const results = await Promise.all(Array.from({ length: 4 }, () => platformPost(owner.accessToken, `${id}/approve`)));

    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    expect(await invoicesOf(tenantId)).toHaveLength(1);
    expect(await db.auditLog.count({ where: { tenantId: owner.user.tenantId, action: "registration.approve" } })).toBe(1);
    expect((await platformPost(owner.accessToken, `${id}/reject`, REJECT)).status).toBe(409);
  });

  it("keeps the decision when the email cannot be sent", async () => {
    const { tenantId } = await registered();
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("RESEND_FROM_EMAIL", "NexKop <no-reply@example.test>");
    vi.stubEnv("PUBLIC_APP_URL", "https://app.example.test");
    const fetch = vi.fn().mockResolvedValue(new Response("down", { status: 500 }));
    vi.stubGlobal("fetch", fetch);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect((await approveTenant(tenantId)).status).toBe(200);

    expect(fetch).toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    expect((await application()).status).toBe("APPROVED");
    warn.mockRestore();
  });
});

describe("POST reject", () => {
  it.each([[{}], [{ reason: "SUKA_SUKA" }], [{ reason: "LAINNYA" }], [{ reason: "LAINNYA", note: "  " }]])(
    "refuses an incomplete reason %j",
    async (body) => {
      await registered();
      const owner = await platformOwner();
      expect((await platformPost(owner.accessToken, `${(await application()).id}/reject`, body)).status).toBe(422);
      expect((await application()).status).toBe("PENDING");
    }
  );

  it("removes the tenant and account, keeps the snapshot, emails the reason and allows registering again", async () => {
    const { tenantId } = await registered({ adminNik: "3578010101900001" });
    const owner = await platformOwner();
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("RESEND_FROM_EMAIL", "NexKop <no-reply@example.test>");
    vi.stubEnv("PUBLIC_APP_URL", "https://app.example.test");
    const fetch = vi.fn().mockResolvedValue(Response.json({ id: "email-1" }));
    vi.stubGlobal("fetch", fetch);

    const res = await platformPost(owner.accessToken, `${(await application()).id}/reject`, {
      reason: "LAINNYA", note: "Dokumen <belum> lengkap"
    });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const sent = JSON.parse(fetch.mock.calls[0]![1].body as string);
    expect(sent.to).toEqual(["pemohon@decision-test.example"]);
    expect(sent.text).toContain("Dokumen <belum> lengkap");
    expect(sent.html).toContain("Dokumen &lt;belum&gt; lengkap");

    expect(await db.tenant.findUnique({ where: { id: tenantId } })).toBeNull();
    expect(await withoutTenantScope(async () => db.user.count({ where: { tenantId } }))).toBe(0);
    expect(await db.accountIdentity.count({ where: { firebaseUid: "pemohon-uid" } })).toBe(0);
    expect(await application()).toMatchObject({
      status: "REJECTED", tenantId: null, rejectionReason: "LAINNYA", rejectionNote: "Dokumen <belum> lengkap",
      adminEmail: "pemohon@decision-test.example", decidedById: owner.user.id
    });
    expect(await db.auditLog.count({ where: { tenantId: owner.user.tenantId, action: "registration.reject" } })).toBe(1);
    vi.unstubAllGlobals();
    expect((await login()).status).toBe(401);

    expect((await registerCooperative()).status).toBe(201);
    expect(await db.registrationApplication.count()).toBe(2);
  });
});

describe("retention of personal data", () => {
  const old = (days: number) => new Date(Date.now() - days * DAY);
  const row = (name: string, over: Record<string, unknown>) =>
    db.registrationApplication.create({
      data: {
        tenantName: name, registrationNo: name, operationType: "KONVENSIONAL", packageCode: "free", packageName: "Free",
        adminName: "Orang", adminEmail: "orang@example.test", adminNikSealed: sealPii("3578010101900001", name), ...over
      }
    });

  it("blanks personal data 30 days after rejection or removal, and nothing else", async () => {
    await row("ditolak-lama", { status: "REJECTED", decidedAt: old(31) });
    await row("ditolak-baru", { status: "REJECTED", decidedAt: old(29) });
    await row("dihapus-lama", { status: "APPROVED", decidedAt: old(90), tenantRemovedAt: old(31) });
    await row("aktif-lama", { status: "APPROVED", decidedAt: old(90) });

    expect(await redactExpiredRegistrations(new Date())).toEqual({ redacted: 2, failed: 0 });

    const rows = await db.registrationApplication.findMany({ orderBy: { tenantName: "asc" } });
    expect(rows.map((r) => [r.tenantName, r.adminName, r.adminEmail === null, r.adminNikSealed === null])).toEqual([
      ["aktif-lama", "Orang", false, false],
      ["dihapus-lama", null, true, true],
      ["ditolak-baru", "Orang", false, false],
      ["ditolak-lama", null, true, true]
    ]);
    expect(await redactExpiredRegistrations(new Date())).toEqual({ redacted: 0, failed: 0 });
  });

  it("stamps the removal time when the unpaid-registration job deletes an approved tenant", async () => {
    const { tenantId } = await registered(paid);
    await approveTenant(tenantId);

    await runBillingJobs(new Date(Date.now() + 40 * DAY));

    const after = await application();
    expect(after.tenantId).toBeNull();
    expect(after.tenantRemovedAt).not.toBeNull();
  });
});
