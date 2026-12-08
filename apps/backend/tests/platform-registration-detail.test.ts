import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { openPii, sealPii } from "../src/lib/pii.js";
import { clearCatalogCache } from "../src/lib/pricing/catalog.js";
import { loadPricingSeed, parsePricingSeed } from "../src/lib/pricing/seed.js";
import { withoutTenantScope } from "../src/lib/tenant-scope.js";
import { verifyFirebaseIdentity } from "../src/modules/onboarding/firebase.js";
import { lookupCooperative } from "../src/modules/onboarding/ods.js";
import { app, createPlatformAdminSession, setupTenant } from "./helpers.js";
import { seedJson } from "./pricing-fixture.js";

vi.mock("../src/modules/onboarding/firebase.js", () => ({ verifyFirebaseIdentity: vi.fn(), assertFirebaseSession: vi.fn() }));
vi.mock("../src/modules/onboarding/ods.js", async (original) => ({
  ...(await original<typeof import("../src/modules/onboarding/ods.js")>()),
  lookupCooperative: vi.fn()
}));

const KEY = Buffer.alloc(32, 7).toString("base64url");
const ADMIN_NIK = "3578010101900001";

async function reset() {
  await db.registrationApplication.deleteMany({});
  await withoutTenantScope(async () => db.invoice.deleteMany({}));
  await withoutTenantScope(async () => db.tenantSubscription.deleteMany({}));
  await db.tenant.deleteMany({});
}
async function resetCatalog() {
  await db.packageFeature.deleteMany({});
  await db.feature.deleteMany({});
  await db.subscriptionPackage.deleteMany({ where: { code: { not: null } } });
  await db.volumeAddon.deleteMany({});
  await db.supportPlan.deleteMany({});
  await db.pricingSetting.deleteMany({});
  await db.pricingVersion.deleteMany({});
  await db.pricingAuditLog.deleteMany({});
}

const register = (over: Record<string, unknown> = {}) => request(app()).post("/api/onboarding/register").send({
  subscription: { packageCode: "free", billingCycle: "MONTHLY" },
  tenantName: "Koperasi Detail",
  registrationNo: "DETAIL-1",
  cooperativeNik: "3578000000001",
  address: "Jl. Pengujian 1",
  province: "35",
  city: "Surabaya",
  type: "SYARIAH",
  cooperativeKind: "KSU",
  adminName: "Admin Uji",
  adminNik: ADMIN_NIK,
  idToken: "verified-test-token",
  firstUnit: { type: "KSP", name: "Simpan pinjam" },
  ...over
});
const detail = (token: string, id: string) =>
  request(app()).get(`/api/platform/registrations/${id}`).set("Authorization", `Bearer ${token}`);
const onlyApplication = () => db.registrationApplication.findFirstOrThrow();

beforeAll(() => {
  process.env.JWT_SECRET ??= "test-secret";
  process.env.JWT_REFRESH_SECRET ??= "test-refresh-secret";
});
beforeEach(async () => {
  vi.stubEnv("REGISTRATION_PII_KEY", KEY);
  vi.stubEnv("TENANT_LOGIN_SELECTION_ENABLED", "false");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("RESEND_FROM_EMAIL", "");
  await reset();
  await resetCatalog();
  await loadPricingSeed(db, parsePricingSeed(seedJson({ withVat: false })));
  clearCatalogCache();
  vi.mocked(verifyFirebaseIdentity).mockReset().mockResolvedValue({
    uid: "detail-test-uid", email: "admin@detail-test.example", provider: "password",
    authTime: Math.floor(Date.now() / 1000), emailVerified: true
  });
  vi.mocked(lookupCooperative).mockReset().mockResolvedValue({ source: "ODS", name: "Koperasi Detail", registrationNo: "DETAIL-1" });
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await reset();
  await resetCatalog();
  await db.$disconnect();
});

describe("PII sealing", () => {
  it("round-trips, never stores the plain text and is bound to its record", () => {
    const sealed = sealPii(ADMIN_NIK, "record-a");
    expect(sealed).not.toContain(ADMIN_NIK);
    expect(sealPii(ADMIN_NIK, "record-a")).not.toBe(sealed);
    expect(openPii(sealed, "record-a")).toBe(ADMIN_NIK);
    expect(openPii(sealed, "record-b")).toBeNull();
  });

  it("refuses to seal without a valid key", () => {
    vi.stubEnv("REGISTRATION_PII_KEY", "short");
    expect(() => sealPii(ADMIN_NIK, "record-a")).toThrow("REGISTRATION_PII_KEY");
  });
});

describe("GET /api/platform/registrations/:id", () => {
  it("rejects anonymous callers and cooperative admins", async () => {
    expect((await request(app()).get("/api/platform/registrations/x")).status).toBe(401);
    const admin = await setupTenant();
    expect((await detail(admin.accessToken, "x")).status).toBe(403);
  });

  it("answers 404 for an unknown application", async () => {
    const owner = await createPlatformAdminSession();
    expect((await detail(owner.accessToken, "tidak-ada")).status).toBe(404);
  });

  it("returns every submitted field, with the admin NIK encrypted at rest and no password", async () => {
    expect((await register()).status).toBe(201);
    const stored = await onlyApplication();
    expect(stored.adminNikSealed).not.toBeNull();
    expect(JSON.stringify(stored)).not.toContain(ADMIN_NIK);

    const owner = await createPlatformAdminSession();
    const res = await detail(owner.accessToken, stored.id);

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body.data).toMatchObject({
      status: "PENDING",
      cooperative: {
        nik: "3578000000001", name: "Koperasi Detail", registrationNo: "DETAIL-1", address: "Jl. Pengujian 1",
        province: "35", city: "Surabaya", kind: "KSU", operationType: "SYARIAH",
        firstUnitType: "KSP", referralCode: null
      },
      registry: { status: "MATCH", source: "ODS", name: "Koperasi Detail", registrationNo: "DETAIL-1" },
      admin: { name: "Admin Uji", email: "admin@detail-test.example", nik: ADMIN_NIK, nikUnreadable: false },
      package: { code: "free", name: "Free", billingCycle: "MONTHLY", quotedAmountPerCycle: "0", features: [], addons: [], supportPlan: null },
      documents: [],
      decision: { decidedAt: null, decidedBy: null, reason: null, note: null }
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password|passwordHash|adminNikSealed/i);
  });

  it.each([
    ["MISMATCH", { source: "ODS" as const, name: "Nama Lain", registrationNo: "DETAIL-1" }],
    ["NOT_FOUND", null]
  ])("keeps the NIK and a %s registry result", async (status, match) => {
    vi.mocked(lookupCooperative).mockResolvedValue(match);
    await register();
    expect(await onlyApplication()).toMatchObject({ cooperativeNik: "3578000000001", registryStatus: status });
  });

  it("records NOT_CHECKED and no admin NIK when neither NIK was entered", async () => {
    await register({ cooperativeNik: undefined, adminNik: undefined });
    expect(await onlyApplication()).toMatchObject({ registryStatus: "NOT_CHECKED", adminNikSealed: null });
  });

  it("says the NIK is unreadable instead of failing when the key changed", async () => {
    await register();
    const owner = await createPlatformAdminSession();
    vi.stubEnv("REGISTRATION_PII_KEY", Buffer.alloc(32, 9).toString("base64url"));

    const res = await detail(owner.accessToken, (await onlyApplication()).id);

    expect(res.status).toBe(200);
    expect(res.body.data.admin).toMatchObject({ nik: null, nikUnreadable: true });
  });

  it("rejects a malformed admin NIK", async () => {
    const res = await register({ adminNik: "123" });
    expect(res.status).toBe(422);
    expect(await db.registrationApplication.count()).toBe(0);
  });

  it("names the platform admin in the decision history after trial approval", async () => {
    await register();
    const { id, tenantId } = await onlyApplication();
    const owner = await createPlatformAdminSession();
    await request(app()).post(`/api/platform/tenants/${tenantId}/approve-trial`).set("Authorization", `Bearer ${owner.accessToken}`);

    const res = await detail(owner.accessToken, id);

    expect(res.body.data.status).toBe("APPROVED");
    expect(res.body.data.decision.decidedBy).toBe("Platform Admin");
  });
});

describe("migration backfill of detail columns", () => {
  const migration = readFileSync(
    new URL("../prisma/migrations/20261208120000_registration_application_detail/migration.sql", import.meta.url),
    "utf8"
  );
  const backfill = migration.slice(migration.indexOf("-- backfill:start"), migration.indexOf("-- backfill:end"));

  it("fills detail columns of earlier applications from what the tenant already holds", async () => {
    await register({ adminNik: undefined });
    await db.registrationApplication.updateMany({
      data: { address: null, adminName: null, adminEmail: null, firstUnitType: null, billingCycle: null, quotedAmountPerCycle: null, registryStatus: null }
    });

    for (const statement of backfill.split(";").map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.$executeRawUnsafe(statement);
    }

    expect(await onlyApplication()).toMatchObject({
      address: "Jl. Pengujian 1", adminName: "Admin Uji", adminEmail: "admin@detail-test.example",
      firstUnitType: "KSP", billingCycle: "MONTHLY", registryStatus: "MATCH"
    });
  });
});
