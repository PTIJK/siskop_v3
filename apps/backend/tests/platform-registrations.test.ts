import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { clearCatalogCache } from "../src/lib/pricing/catalog.js";
import { loadPricingSeed, parsePricingSeed } from "../src/lib/pricing/seed.js";
import { withoutTenantScope } from "../src/lib/tenant-scope.js";
import { verifyFirebaseIdentity } from "../src/modules/onboarding/firebase.js";
import { app, createPlatformAdminSession, setupTenant } from "./helpers.js";
import { seedJson } from "./pricing-fixture.js";

vi.mock("../src/modules/onboarding/firebase.js", () => ({ verifyFirebaseIdentity: vi.fn(), assertFirebaseSession: vi.fn() }));

const URL_PATH = "/api/platform/registrations";

async function reset() {
  await db.registrationApplication.deleteMany({});
  await withoutTenantScope(async () => db.invoice.deleteMany({}));
  await withoutTenantScope(async () => db.tenantSubscription.deleteMany({}));
  await db.tenant.deleteMany({});
}

function application(name: string, over: Record<string, unknown> = {}) {
  return db.registrationApplication.create({
    data: {
      tenantName: name,
      registrationNo: `BH-${name}`,
      operationType: "KONVENSIONAL",
      packageCode: "free",
      packageName: "Free",
      ...over
    }
  });
}

const list = (token: string, query = "") => request(app()).get(`${URL_PATH}${query}`).set("Authorization", `Bearer ${token}`);
const names = (res: request.Response) => res.body.data.items.map((i: { tenantName: string }) => i.tenantName);

beforeAll(() => {
  process.env.JWT_SECRET ??= "test-secret";
  process.env.JWT_REFRESH_SECRET ??= "test-refresh-secret";
});
beforeEach(async () => {
  vi.stubEnv("TENANT_LOGIN_SELECTION_ENABLED", "false");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("RESEND_FROM_EMAIL", "");
  await reset();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await reset();
  await db.$disconnect();
});

describe("GET /api/platform/registrations", () => {
  it("rejects an unauthenticated request", async () => {
    expect((await request(app()).get(URL_PATH)).status).toBe(401);
  });

  it("rejects a cooperative admin who is not a platform admin", async () => {
    const admin = await setupTenant();
    expect((await list(admin.accessToken)).status).toBe(403);
  });

  it("returns the newest first with total and pendingCount", async () => {
    const owner = await createPlatformAdminSession();
    await application("Lama", { submittedAt: new Date("2026-01-01") });
    await application("Baru", { submittedAt: new Date("2026-02-01"), status: "APPROVED" });

    const res = await list(owner.accessToken);

    expect(res.status).toBe(200);
    expect(names(res)).toEqual(["Baru", "Lama"]);
    expect(res.body.data).toMatchObject({ total: 2, pendingCount: 1, page: 1, pageSize: 25 });
    expect(res.body.data.items[1]).toMatchObject({
      status: "PENDING",
      cooperativeNik: null,
      cooperativeKind: null,
      operationType: "KONVENSIONAL",
      province: null,
      city: null,
      packageName: "Free",
      submittedAt: "2026-01-01T00:00:00.000Z"
    });
  });

  it("filters by status while pendingCount still counts every waiting registration", async () => {
    const owner = await createPlatformAdminSession();
    await application("Menunggu");
    await application("Ditolak", { status: "REJECTED" });

    const res = await list(owner.accessToken, "?status=REJECTED");

    expect(names(res)).toEqual(["Ditolak"]);
    expect(res.body.data).toMatchObject({ total: 1, pendingCount: 1 });
  });

  it("searches by cooperative name, ignoring case, and by cooperative NIK", async () => {
    const owner = await createPlatformAdminSession();
    await application("Koperasi Melati", { cooperativeNik: "3578000000001" });
    await application("Koperasi Mawar", { cooperativeNik: "3578000000002" });

    expect(names(await list(owner.accessToken, "?q=melati"))).toEqual(["Koperasi Melati"]);
    expect(names(await list(owner.accessToken, "?q=3578000000002"))).toEqual(["Koperasi Mawar"]);
  });

  it("paginates on the server", async () => {
    const owner = await createPlatformAdminSession();
    for (const day of [1, 2, 3]) await application(`K${day}`, { submittedAt: new Date(`2026-01-0${day}`) });

    const res = await list(owner.accessToken, "?page=2&pageSize=2");

    expect(names(res)).toEqual(["K1"]);
    expect(res.body.data).toMatchObject({ total: 3, page: 2, pageSize: 2 });
  });

  it.each(["?status=SELESAI", "?page=0", "?pageSize=101"])("rejects the invalid query %s", async (query) => {
    const owner = await createPlatformAdminSession();
    expect((await list(owner.accessToken, query)).status).toBe(422);
  });
});

describe("recording applications", () => {
  beforeEach(async () => {
    await db.packageFeature.deleteMany({});
    await db.feature.deleteMany({});
    await db.subscriptionPackage.deleteMany({ where: { code: { not: null } } });
    await db.volumeAddon.deleteMany({});
    await db.supportPlan.deleteMany({});
    await db.pricingSetting.deleteMany({});
    await db.pricingVersion.deleteMany({});
    await db.pricingAuditLog.deleteMany({});
    await loadPricingSeed(db, parsePricingSeed(seedJson({ withVat: false })));
    clearCatalogCache();
    vi.mocked(verifyFirebaseIdentity).mockReset().mockResolvedValue({
      uid: "list-test-uid", email: "admin@list-test.example", provider: "password",
      authTime: Math.floor(Date.now() / 1000), emailVerified: true
    });
  });

  const register = () => request(app()).post("/api/onboarding/register").send({
    subscription: { packageCode: "free", billingCycle: "MONTHLY" },
    tenantName: "Koperasi Daftar",
    registrationNo: "LIST-TEST-1",
    address: "Jl. Pengujian 1",
    province: "35",
    city: "Surabaya",
    type: "SYARIAH",
    cooperativeKind: "KSU",
    adminName: "Admin Uji",
    idToken: "verified-test-token",
    firstUnit: { type: "KSP", name: "Simpan pinjam" }
  });

  it("stores a PENDING application with the submitted data when a cooperative registers", async () => {
    expect((await register()).status).toBe(201);

    const [row] = await db.registrationApplication.findMany();
    expect(row).toMatchObject({
      status: "PENDING",
      tenantName: "Koperasi Daftar",
      registrationNo: "LIST-TEST-1",
      cooperativeKind: "KSU",
      operationType: "SYARIAH",
      province: "35",
      city: "Surabaya",
      packageCode: "free",
      packageName: "Free",
      decidedAt: null
    });
    expect(row!.tenantId).not.toBeNull();
  });

  it("marks the application APPROVED when the trial is approved, and keeps it after the tenant is deleted", async () => {
    await register();
    const { tenantId } = (await db.registrationApplication.findFirstOrThrow());
    const owner = await createPlatformAdminSession();

    const res = await request(app()).post(`/api/platform/registrations/${(await db.registrationApplication.findFirstOrThrow()).id}/approve`)
      .set("Authorization", `Bearer ${owner.accessToken}`);

    expect(res.status).toBe(200);
    const approved = await db.registrationApplication.findFirstOrThrow();
    expect(approved.status).toBe("APPROVED");
    expect(approved.decidedAt).not.toBeNull();

    await withoutTenantScope(async () => db.tenantSubscription.deleteMany({ where: { tenantId: tenantId! } }));
    await db.tenant.delete({ where: { id: tenantId! } });
    expect(await db.registrationApplication.findFirstOrThrow()).toMatchObject({ tenantId: null, tenantName: "Koperasi Daftar" });
  });
});

describe("migration backfill", () => {
  const migration = readFileSync(
    new URL("../prisma/migrations/20261208090000_registration_application/migration.sql", import.meta.url),
    "utf8"
  );
  const backfill = migration.slice(migration.indexOf('INSERT INTO "RegistrationApplication"'), migration.indexOf("REVOKE ALL"));

  async function existingTenant(slug: string, tenant: Record<string, unknown>, createdVia: "REGISTRATION" | "ADMIN") {
    const created = await db.tenant.create({
      data: { name: `Lama ${slug}`, slug, address: "Jl. Lama", registrationNo: `OLD-${slug}`, type: "KONVENSIONAL", ...tenant }
    });
    const pkg = await db.subscriptionPackage.findFirstOrThrow();
    await withoutTenantScope(async () => db.tenantSubscription.create({
      data: {
        tenantId: created.id, packageId: pkg.id, pricingVersion: 1, billingCycle: "MONTHLY",
        snapshot: { packageCode: "free", packageName: "Free" }, amountPerCycle: 0,
        status: "ACTIVE", startsAt: new Date(), createdVia
      }
    }));
    return created;
  }

  it("marks only waiting trials PENDING, others APPROVED, skips platform-made tenants and changes no tenant", async () => {
    if (!(await db.subscriptionPackage.findFirst())) {
      await db.subscriptionPackage.create({ data: { name: "Paket Backfill", price: 0, modules: [], maxUsers: 1, maxMembers: 1 } });
    }
    const when = new Date("2026-03-01");
    await existingTenant("waiting", { isActive: false, trialRequestedAt: when, odsCooperativeNik: "3578000000009" }, "REGISTRATION");
    await existingTenant("approved", { trialRequestedAt: when, trialApprovedAt: when }, "REGISTRATION");
    await existingTenant("paid", {}, "REGISTRATION");
    await existingTenant("by-admin", {}, "ADMIN");
    const before = await db.tenant.findMany({ orderBy: { slug: "asc" } });

    await db.$executeRawUnsafe(backfill);

    const rows = await db.registrationApplication.findMany({ orderBy: { tenantName: "asc" } });
    expect(rows.map((r) => [r.tenantName, r.status])).toEqual([
      ["Lama approved", "APPROVED"],
      ["Lama paid", "APPROVED"],
      ["Lama waiting", "PENDING"]
    ]);
    expect(rows[2]).toMatchObject({ cooperativeNik: "3578000000009", cooperativeKind: null, packageName: "Free", submittedAt: when });
    expect(await db.tenant.findMany({ orderBy: { slug: "asc" } })).toEqual(before);
  });
});
