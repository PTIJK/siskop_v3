import { PrismaClient } from "@prisma/client";
import { enrollNumbering } from "../src/lib/account-numbering-operations.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { app, createStaffSession, setupTenant } from "./helpers.js";

beforeAll(() => {
  process.env.JWT_SECRET = "test-secret";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
});

beforeEach(async () => {
  await db.tenant.deleteMany({});
  vi.stubEnv("PUBLIC_APP_URL", "https://siskop.example");
});

async function seedRequest(tenantId: string, overrides: Partial<Parameters<typeof db.memberRegistrationRequest.create>[0]["data"]> = {}) {
  return db.memberRegistrationRequest.create({
    data: {
      tenantId,
      fullName: "Budi Santoso",
      nik: "3171234567890001",
      address: "Jl. Kebon Jeruk No. 5, Jakarta Barat",
      birthPlace: "Jakarta",
      birthDate: new Date("1985-03-15"),
      occupation: "Pedagang",
      ...overrides
    }
  });
}

describe("GET /api/members/self-registration-link", () => {
  it("returns the QR URL for a Manager — the seeded role that actually grants members.create (Teller is READ_ONLY on members, see tenants/provision.ts SEED_ROLES)", async () => {
    const admin = await setupTenant();
    const manager = await createStaffSession(admin.user.tenantId, "demo", "Manager", "manager@demo.test");

    const res = await request(app())
      .get("/api/members/self-registration-link")
      .set("Authorization", `Bearer ${manager.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.url).toBe("https://siskop.example/daftar/demo");
  });

  it("rejects a Viewer — members.create is not granted to that role", async () => {
    const admin = await setupTenant();
    const viewer = await createStaffSession(admin.user.tenantId, "demo", "Viewer", "viewer@demo.test");

    const res = await request(app())
      .get("/api/members/self-registration-link")
      .set("Authorization", `Bearer ${viewer.accessToken}`);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });
});

describe("GET /api/members/registration-requests", () => {
  it("lists pending requests for the caller's tenant only", async () => {
    const admin = await setupTenant();
    await seedRequest(admin.user.tenantId);

    const res = await request(app())
      .get("/api/members/registration-requests?status=PENDING")
      .set("Authorization", `Bearer ${admin.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta.total).toBe(1);
  });

  it("rejects a Viewer", async () => {
    const admin = await setupTenant();
    const viewer = await createStaffSession(admin.user.tenantId, "demo", "Viewer", "viewer@demo.test");

    const res = await request(app())
      .get("/api/members/registration-requests")
      .set("Authorization", `Bearer ${viewer.accessToken}`);

    expect(res.status).toBe(403);
  });
});

describe("POST /api/members/registration-requests/:id/approve", () => {
  it("creates a Member using the standard ID format and marks the request APPROVED", async () => {
    const admin = await setupTenant();
    const req = await seedRequest(admin.user.tenantId);

    const res = await request(app())
      .post(`/api/members/registration-requests/${req.id}/approve`)
      .set("Authorization", `Bearer ${admin.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.memberId).toMatch(/^KOP-DEMO-\d{6}-\d{4}$/);
    expect(res.body.data.accountNumber).toMatch(/^ACC-\d{10}$/);
    expect(res.body.data.isActive).toBe(true);

    const updated = await db.memberRegistrationRequest.findUniqueOrThrow({ where: { id: req.id } });
    expect(updated.status).toBe("APPROVED");
    expect(updated.reviewedByUserId).toBe(admin.user.id);
    expect(updated.reviewedAt).not.toBeNull();
    expect(updated.createdMemberId).toBe(res.body.data.id);
  });

  it("fails with 409 NIK_EXISTS when a Member with this NIK already exists in the tenant", async () => {
    const admin = await setupTenant();
    await request(app())
      .post("/api/members")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({
        fullName: "Existing Member",
        nik: "3171234567890001",
        address: "Jl. Lain No. 1, Jakarta",
        birthPlace: "Jakarta",
        birthDate: "1980-01-01",
        occupation: "Pegawai"
      });
    const pending = await seedRequest(admin.user.tenantId, { nik: "3171234567890001" });

    const res = await request(app())
      .post(`/api/members/registration-requests/${pending.id}/approve`)
      .set("Authorization", `Bearer ${admin.accessToken}`);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("NIK_EXISTS");

    const updated = await db.memberRegistrationRequest.findUniqueOrThrow({ where: { id: pending.id } });
    expect(updated.status).toBe("PENDING");
  });

  it("fails with 409 when the request was already reviewed", async () => {
    const admin = await setupTenant();
    const reviewed = await seedRequest(admin.user.tenantId, { status: "REJECTED", rejectionReason: "test" });

    const res = await request(app())
      .post(`/api/members/registration-requests/${reviewed.id}/approve`)
      .set("Authorization", `Bearer ${admin.accessToken}`);

    expect(res.status).toBe(409);
  });

  it("rejects a Viewer", async () => {
    const admin = await setupTenant();
    const viewer = await createStaffSession(admin.user.tenantId, "demo", "Viewer", "viewer@demo.test");
    const pending = await seedRequest(admin.user.tenantId);

    const res = await request(app())
      .post(`/api/members/registration-requests/${pending.id}/approve`)
      .set("Authorization", `Bearer ${viewer.accessToken}`);

    expect(res.status).toBe(403);
  });
});

describe("POST /api/members/registration-requests/:id/reject", () => {
  it("marks the request REJECTED with the given reason", async () => {
    const admin = await setupTenant();
    const pending = await seedRequest(admin.user.tenantId);

    const res = await request(app())
      .post(`/api/members/registration-requests/${pending.id}/reject`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ rejectionReason: "Foto KTP tidak jelas" });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("REJECTED");
    expect(res.body.data.rejectionReason).toBe("Foto KTP tidak jelas");
  });

  it("returns 409 when an in-flight approval commits before rejection", async () => {
    const admin = await setupTenant();
    const tenantId = admin.user.tenantId;
    const pending = await seedRequest(tenantId);
    const code = await db.$transaction(tx => enrollNumbering(tx, tenantId));
    const api = request(app());
    const path = `/api/members/registration-requests/${pending.id}`;
    // Pause the real approval after it locks the request, immediately before its update.
    await db.$executeRaw`CREATE FUNCTION qa_pause_registration_approval() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(918430); RETURN NEW; END $$`;
    await db.$executeRaw`CREATE TRIGGER qa_pause_registration_approval BEFORE UPDATE ON "MemberRegistrationRequest"
      FOR EACH ROW WHEN (NEW.status = 'APPROVED') EXECUTE FUNCTION qa_pause_registration_approval()`;

    const observer = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
    let approve: Promise<request.Response> | undefined;
    let reject: Promise<request.Response> | undefined;
    try {
      await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(918430)::text`;
        approve = api.post(path + "/approve").auth(admin.accessToken, { type: "bearer" }).then(response => response);
        let approvalPid = 0;
        await vi.waitFor(async () => {
          const waiting = await observer.$queryRaw<{ pid: number }[]>`
            SELECT pid FROM pg_stat_activity WHERE datname = current_database()
            AND wait_event = 'advisory' AND query LIKE '%UPDATE%"MemberRegistrationRequest"%'
          `;
          expect(waiting).toHaveLength(1);
          approvalPid = waiting[0]!.pid;
        }, { timeout: 3000, interval: 20 });
        reject = api.post(path + "/reject").auth(admin.accessToken, { type: "bearer" })
          .send({ rejectionReason: "Foto belum jelas" }).then(response => response);
        await vi.waitFor(async () => {
          const waiting = await observer.$queryRaw<{ pid: number }[]>`
            SELECT pid FROM pg_stat_activity WHERE datname = current_database()
            AND ${approvalPid}::int = ANY(pg_blocking_pids(pid))
            AND query LIKE '%UPDATE%"MemberRegistrationRequest"%'
          `;
          expect(waiting).toHaveLength(1);
        }, { timeout: 3000, interval: 20 });
      }, { timeout: 8000 });
    } finally {
      await Promise.allSettled([approve, reject]);
      await observer.$disconnect();
      await db.$executeRaw`DROP TRIGGER qa_pause_registration_approval ON "MemberRegistrationRequest"`;
      await db.$executeRaw`DROP FUNCTION qa_pause_registration_approval()`;
    }
    const approved = await approve!;
    expect(approved.status).toBe(200);
    expect(approved.body.data.accountNumber).toBe(code + "0000001");
    expect((await reject!).status).toBe(409);
    expect(await db.memberRegistrationRequest.findUniqueOrThrow({ where: { id: pending.id } }))
      .toMatchObject({ status: "APPROVED", createdMemberId: approved.body.data.id, rejectionReason: null });
    expect(await db.member.count({ where: { tenantId } })).toBe(1);
    expect(await db.cooperativeNumberRegistry.findUniqueOrThrow({ where: { tenantId } })).toMatchObject({ lastMemberSeq: 1 });
    expect(await db.auditLog.findMany({ where: { tenantId, entityId: pending.id } }))
      .toMatchObject([{ action: "member_registration.approve", actorUserId: admin.user.id }]);
  }, 12000);

  it("returns 404 for unknown or other-tenant requests and 409 for a second rejection", async () => {
    const admin = await setupTenant();
    const other = await setupTenant({ slug: "reject-other", registrationNo: "REJECT-OTHER" });
    const pending = await seedRequest(admin.user.tenantId);
    const api = request(app());
    const reject = (id: string, token = admin.accessToken) => api.post(`/api/members/registration-requests/${id}/reject`)
      .auth(token, { type: "bearer" }).send({ rejectionReason: "Data tidak lengkap" });
    await reject("unknown-request").expect(404);
    await reject(pending.id, other.accessToken).expect(404);
    expect((await Promise.all([reject(pending.id), reject(pending.id)])).map(response => response.status).sort()).toEqual([200, 409]);
    expect(await db.member.count({ where: { tenantId: admin.user.tenantId } })).toBe(0);
  });

  it("requires a non-empty rejectionReason", async () => {
    const admin = await setupTenant();
    const pending = await seedRequest(admin.user.tenantId);

    const res = await request(app())
      .post(`/api/members/registration-requests/${pending.id}/reject`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ rejectionReason: "" });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");

    const updated = await db.memberRegistrationRequest.findUniqueOrThrow({ where: { id: pending.id } });
    expect(updated.status).toBe("PENDING");
  });

  it("rejects a Viewer", async () => {
    const admin = await setupTenant();
    const viewer = await createStaffSession(admin.user.tenantId, "demo", "Viewer", "viewer@demo.test");
    const pending = await seedRequest(admin.user.tenantId);

    const res = await request(app())
      .post(`/api/members/registration-requests/${pending.id}/reject`)
      .set("Authorization", `Bearer ${viewer.accessToken}`)
      .send({ rejectionReason: "test" });

    expect(res.status).toBe(403);
  });
});
