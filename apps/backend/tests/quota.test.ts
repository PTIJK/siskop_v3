import request from "supertest";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/lib/db.js";
import { assertQuota, clearEntitlementCache, getUsage, withQuota } from "../src/lib/pricing/entitlements.js";
import { inviteMembership, acceptInvitation } from "../src/modules/tenant-access/invitations.js";
import { app, createMemberAs, DEFAULT_MEMBER, setupTenant } from "./helpers.js";
import { attachSubscription, resetCatalog, seedCatalog } from "./billing-fixture.js";

vi.mock("../src/modules/onboarding/firebase.js", () => ({
  firebaseAuth: () => ({ createUser: vi.fn(async () => ({})), deleteUser: vi.fn(async () => {}) }),
  verifyFirebaseIdentity: vi.fn(async (uid: string) => ({ uid, email: "invitee@quota.test", provider: "google.com", authTime: Math.floor(Date.now() / 1000), emailVerified: true })),
  assertFirebaseSession: vi.fn(async () => {})
}));

beforeEach(async () => {
  process.env.JWT_SECRET = "test-secret";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
  await db.tenant.deleteMany({});
  await seedCatalog();
  clearEntitlementCache();
  vi.stubEnv("PRICING_V2_ENFORCEMENT", "on");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await db.tenant.deleteMany({});
  await resetCatalog();
});

/** A koperasi on Enterprise whose limits are overridden, so a quota can be hit in a few calls. */
async function tenantWithLimits(limitOverrides: Record<string, number | null>) {
  const session = await setupTenant();
  await attachSubscription(session.user.tenantId, { packageCode: "enterprise", limitOverrides });
  const auth = { Authorization: `Bearer ${session.accessToken}` };
  return {
    ...session,
    tenantId: session.user.tenantId,
    get: (path: string) => request(app()).get(path).set(auth),
    post: (path: string, body: object) => request(app()).post(path).set(auth).send(body),
    put: (path: string, body: object) => request(app()).put(path).set(auth).send(body),
    del: (path: string) => request(app()).delete(path).set(auth)
  };
}

const member = (n: number) => ({ ...DEFAULT_MEMBER, nik: `31712345678900${String(n).padStart(2, "0")}`, fullName: `Anggota ${n}` });
const QUOTA = { code: "QUOTA_EXCEEDED", status: 403 };

describe("members", () => {
  it("lets an import holding the tenant lock finish alongside a staff quota check", async () => {
    const t = await tenantWithLimits({ members: 1, users: 2 });
    let tenantReady!: () => void;
    let staffReady!: () => void;
    const tenantLocked = new Promise<void>(resolve => { tenantReady = resolve; });
    const staffStarted = new Promise<void>(resolve => { staffReady = resolve; });
    const importer = db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${t.tenantId} FOR UPDATE`;
      tenantReady();
      await staffStarted;
      await assertQuota(tx, t.tenantId, "MEMBERS");
    }, { timeout: 10_000 });
    await tenantLocked;
    const staff = db.$transaction(async tx => {
      let firstLock = true;
      const observed = new Proxy(tx, { get(target, key) {
        if (key !== "$queryRaw") return Reflect.get(target, key);
        return async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const first = firstLock;
          firstLock = false;
          // Signal a blocked tenant lock before waiting, or a subscription lock after acquiring it.
          if (first && strings.join("").includes('"Tenant"')) staffReady();
          const result = await target.$queryRaw(strings, ...values);
          if (first) staffReady();
          return result;
        };
      } });
      await assertQuota(observed, t.tenantId, "USERS");
    }, { timeout: 10_000 });
    const results = await Promise.allSettled([importer, staff]);
    expect(results).toEqual([{ status: "fulfilled", value: undefined }, { status: "fulfilled", value: undefined }]);
  });

  it.each([["free", 50], ["small", 500], ["medium", 2000], ["enterprise", 3000], ["custom", 50]] as const)(
    "%s enforces its real %i-member boundary without a rollout setting", async (packageCode, limit) => {
      const session = await setupTenant();
      const tenantId = session.user.tenantId;
      await attachSubscription(tenantId, { packageCode });
      vi.stubEnv("PRICING_V2_ENFORCEMENT", undefined);
      await db.member.createMany({ data: Array.from({ length: limit - 1 }, (_, i) => ({
        tenantId, memberId: `${tenantId}-${i}`, accountNumber: `${tenantId}-${i}`,
        fullName: `Anggota ${i}`, nik: String(1000 + i).padStart(16, "0"),
        address: "Jl. Uji anggota", birthPlace: "Jakarta", birthDate: new Date("1990-01-01"), occupation: "Guru"
      })) });
      const create = (n: number) => request(app()).post("/api/members").auth(session.accessToken, { type: "bearer" }).send(member(n));
      expect((await create(98)).status).toBe(201);
      const rejected = await create(99);
      expect(rejected.status).toBe(403);
      expect(rejected.body.error).toMatchObject({ code: QUOTA.code, details: { item: "MEMBERS", limit, used: limit } });
      expect((await getUsage(tenantId)).members).toBe(limit);
    }
  );
  it("allows creating up to the limit and then answers QUOTA_EXCEEDED with the numbers", async () => {
    const t = await tenantWithLimits({ members: 2 });
    expect((await t.post("/api/members", member(1))).status).toBe(201);
    expect((await t.post("/api/members", member(2))).status).toBe(201);

    const res = await t.post("/api/members", member(3));

    expect(res.status).toBe(QUOTA.status);
    expect(res.body.error).toMatchObject({ code: QUOTA.code, details: { item: "MEMBERS", limit: 2, used: 2 } });
    expect((await getUsage(t.tenantId)).members).toBe(2);
  });

  it("counts only active members: deactivating one frees a slot", async () => {
    const t = await tenantWithLimits({ members: 1 });
    const first = await createMemberAs(t.accessToken, member(1));
    expect((await t.post("/api/members", member(2))).status).toBe(403);
    expect((await t.del(`/api/members/${first.id}`)).status).toBe(200);
    expect((await t.post("/api/members", member(2))).status).toBe(201);
  });

  it("never lets two simultaneous creates take the last slot", async () => {
    const t = await tenantWithLimits({ members: 1 });
    const results = await Promise.all([1, 2, 3, 4].map((n) => t.post("/api/members", member(n))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 403)).toHaveLength(3);
    expect((await getUsage(t.tenantId)).members).toBe(1);
  });

  it("rejects an Excel batch above quota without partially importing or completing setup", async () => {
    const t = await tenantWithLimits({ members: 1 });
    await db.tenant.update({ where: { id: t.tenantId }, data: { setupStep: "DATA" } });
    const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId: t.tenantId } });
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("Anggota").addRows([
      ["Nama", "NIK", "Alamat", "Tempat Lahir", "Tanggal Lahir", "Pekerjaan"],
      ...[1, 2].map(n => {
        const row = member(n);
        return [row.fullName, row.nik, row.address, row.birthPlace, row.birthDate, row.occupation];
      })
    ]);
    const uploaded = await request(app()).post("/api/excel-imports").auth(t.accessToken, { type: "bearer" })
      .attach("file", Buffer.from(await workbook.xlsx.writeBuffer()), "kuota.xlsx");
    expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(200);
    const endpoint = `/api/excel-imports/${uploaded.body.data.id}/apply`;
    const settings = { group: "anggota", unitId: unit.id };
    const preview = await t.post(endpoint + "/preview", settings);
    expect(preview.body.data.ready).toBe(2);
    const result = await t.post(endpoint + "/commit", { settings, token: preview.body.data.token });
    expect(result.status, JSON.stringify(result.body)).toBe(403);
    expect(result.body.error.code).toBe("QUOTA_EXCEEDED");
    expect(await db.member.count({ where: { tenantId: t.tenantId } })).toBe(0);
    expect(await db.excelImportReceipt.count({ where: { tenantId: t.tenantId } })).toBe(0);
    expect((await db.tenant.findUniqueOrThrow({ where: { id: t.tenantId } })).setupStep).toBe("DATA");
  });

  it("blocks approving a self-registration request that would exceed the limit", async () => {
    const t = await tenantWithLimits({ members: 1 });
    await createMemberAs(t.accessToken, member(1));
    const pending = await db.memberRegistrationRequest.create({
      data: { tenantId: t.tenantId, fullName: "Calon", nik: "3171234567890077", address: "Jl. B", birthPlace: "Jakarta", birthDate: new Date("1990-01-01"), occupation: "Guru" }
    });
    const res = await t.post(`/api/members/registration-requests/${pending.id}/approve`, {});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(QUOTA.code);
  });

  it("leaves existing members alone when a koperasi is already over its limit: only new ones are blocked", async () => {
    const t = await tenantWithLimits({ members: 5 });
    for (const n of [1, 2, 3]) await createMemberAs(t.accessToken, member(n));
    await db.tenantSubscription.updateMany({ where: { tenantId: t.tenantId }, data: { limitOverrides: { members: 1 } } });
    clearEntitlementCache(t.tenantId);

    const list = await t.get("/api/members");
    expect(list.status).toBe(200);
    expect(list.body.data.items ?? list.body.data).toHaveLength(3);
    expect((await t.post("/api/members", member(4))).status).toBe(403);
    expect((await getUsage(t.tenantId)).members).toBe(3);
  });

  it("does not enforce a null (unlimited) limit", async () => {
    const t = await tenantWithLimits({ members: null });
    for (const n of [1, 2, 3]) expect((await t.post("/api/members", member(n))).status).toBe(201);
  });

  it("does not enforce anything while the flag is off or in shadow mode", async () => {
    const t = await tenantWithLimits({ members: 1 });
    await t.post("/api/members", member(1));
    vi.stubEnv("PRICING_V2_ENFORCEMENT", "off");
    expect((await t.post("/api/members", member(2))).status).toBe(201);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("PRICING_V2_ENFORCEMENT", "shadow");
    expect((await t.post("/api/members", member(3))).status).toBe(201);
    expect(warn.mock.calls.some((c) => String(c[0]).includes("PRICING_SHADOW QUOTA_EXCEEDED"))).toBe(true);
    warn.mockRestore();
  });
});

describe("users", () => {
  it("withQuota keeps the one-staff trial cap even with package enforcement off", async () => {
    const t = await tenantWithLimits({ users: null });
    await db.tenant.update({ where: { id: t.tenantId }, data: { trialRequestedAt: new Date() } });
    vi.stubEnv("PRICING_V2_ENFORCEMENT", "off");
    const insert = vi.fn(async () => undefined);
    await expect(withQuota(t.tenantId, "USERS", insert)).rejects.toMatchObject({
      code: QUOTA.code, details: { item: "USERS", limit: 1, used: 1 }
    });
    expect(insert).not.toHaveBeenCalled();
  });
  async function newUserBody(t: Awaited<ReturnType<typeof tenantWithLimits>>, email: string) {
    const role = await db.role.findFirstOrThrow({ where: { tenantId: t.tenantId, name: "Teller" } });
    const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId: t.tenantId } });
    return { name: "Staf", email, password: "rahasia123", roleId: role.id, unitIds: [unit.id] };
  }

  it("counts the administrator and blocks the user that would pass the limit", async () => {
    const t = await tenantWithLimits({ users: 2 });
    expect((await t.post("/api/users", await newUserBody(t, "a@quota.test"))).status).toBe(201);
    const res = await t.post("/api/users", await newUserBody(t, "b@quota.test"));
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: QUOTA.code, details: { item: "USERS", limit: 2, used: 2 } });
    expect(await db.user.count({ where: { tenantId: t.tenantId, email: "b@quota.test" } })).toBe(0);
  });

  it("blocks reactivating a user when the limit is full, and allows it when there is room", async () => {
    const t = await tenantWithLimits({ users: 1 });
    const body = await newUserBody(t, "dormant@quota.test");
    const dormant = await db.user.create({ data: { tenantId: t.tenantId, roleId: body.roleId, email: body.email, name: "Dormant", isActive: false } });

    const blocked = await t.put(`/api/users/${dormant.id}`, { isActive: true });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe(QUOTA.code);

    await db.tenantSubscription.updateMany({ where: { tenantId: t.tenantId }, data: { limitOverrides: { users: 2 } } });
    clearEntitlementCache(t.tenantId);
    expect((await t.put(`/api/users/${dormant.id}`, { isActive: true })).status).toBe(200);
  });

  it("editing a user who is already active is never blocked", async () => {
    const t = await tenantWithLimits({ users: 1 });
    expect((await t.put(`/api/users/${t.user.id}`, { name: "Nama Baru" })).status).toBe(200);
  });
});

describe("saving and loan types", () => {
  it("blocks a saving type past the limit", async () => {
    const t = await tenantWithLimits({ savingTypes: 1 });
    const body = { name: "Simpanan", type: "SUKARELA", rateType: "BUNGA", rate: 0, periodUnit: "MONTHLY" };
    const used = (await getUsage(t.tenantId)).savingTypes;
    await db.tenantSubscription.updateMany({ where: { tenantId: t.tenantId }, data: { limitOverrides: { savingTypes: used } } });
    clearEntitlementCache(t.tenantId);
    const res = await t.post("/api/savings/configs", body);
    expect(res.status).toBe(403);
    expect(res.body.error.details).toMatchObject({ item: "SAVING_TYPES", limit: used, used });
  });

  it("allows a saving type while there is room", async () => {
    const t = await tenantWithLimits({ savingTypes: 10 });
    const res = await t.post("/api/savings/configs", { name: "Simpanan", type: "SUKARELA", rateType: "BUNGA", rate: 0, periodUnit: "MONTHLY" });
    expect(res.status).toBe(201);
  });

  it("blocks a loan type past the limit", async () => {
    const t = await tenantWithLimits({ loanTypes: 1 });
    const used = (await getUsage(t.tenantId)).loanTypes;
    await db.tenantSubscription.updateMany({ where: { tenantId: t.tenantId }, data: { limitOverrides: { loanTypes: used } } });
    clearEntitlementCache(t.tenantId);
    const res = await t.post("/api/loans/configs", { name: "KUR", type: "KONVENSIONAL", rateType: "BUNGA", rate: 12, maxTermMonths: 36 });
    expect(res.status).toBe(403);
    expect(res.body.error.details).toMatchObject({ item: "LOAN_TYPES", limit: used });
  });
});

describe("invitations", () => {
  async function invite(t: Awaited<ReturnType<typeof tenantWithLimits>>) {
    process.env.TENANT_SELECTION_ENABLED = "true";
    const role = await db.role.findFirstOrThrow({ where: { tenantId: t.tenantId, name: "Teller" } });
    const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId: t.tenantId } });
    const invited = await db.user.create({ data: { tenantId: t.tenantId, roleId: role.id, email: "invitee@quota.test", name: "Tamu", isActive: false, unitAssignments: { create: [{ unitId: unit.id }] } } });
    const invitation = await inviteMembership(t.tenantId, invited.id);
    return { invited, token: new URLSearchParams(new URL(invitation.invitationUrl).hash.slice(1)).get("token")! };
  }

  it("accepting an invitation takes a seat: blocked when the limit is full, allowed when there is room", async () => {
    const full = await tenantWithLimits({ users: 1 });
    const a = await invite(full);
    await expect(acceptInvitation(a.token, "invitee-uid")).rejects.toThrow(/QUOTA_EXCEEDED/);
    expect((await db.user.findUniqueOrThrow({ where: { id: a.invited.id, tenantId: full.tenantId } })).isActive).toBe(false);
  });
});
