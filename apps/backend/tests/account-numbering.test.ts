import { PrismaClient } from "@prisma/client";
import { lockMemberNumbering } from "../src/lib/id-generator.js";
import { recordAudit } from "../src/modules/audit-log/service.js";
import { bankVAProvisioningEnabled, validateBankVAProfileDraft } from "../src/lib/bank-va-profile.js";
import { beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { backfillNumberingBatch, enrollNumbering, numberingReport, setNumberingDisplay, startNumberingRun } from "../src/lib/account-numbering-operations.js";
import { app, createPlatformAdminSession, DEFAULT_MEMBER, setupTenant } from "./helpers.js";

beforeEach(async () => {
  await db.tenant.deleteMany({});
});

it("allocates 100 mixed concurrent manual, approval and bulk creates and keyed replays without duplicate IDs", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId }, select: { id: true } });
  const [code, sameCode] = await Promise.all([
    db.$transaction(tx => enrollNumbering(tx, tenantId)),
    db.$transaction(tx => enrollNumbering(tx, tenantId))
  ]);
  expect(code).toBe(sameCode);
  const api = request(app());
  const create = (i: number, key = `concurrent-${i}`) => api.post("/api/members").auth(admin.accessToken, { type: "bearer" })
    .set("Idempotency-Key", key).send({ ...DEFAULT_MEMBER, nik: String(3171234576540000n + BigInt(i)) });
  const pending = await Promise.all(Array.from({ length: 10 }, (_, i) => db.memberRegistrationRequest.create({
    data: { tenantId, ...DEFAULT_MEMBER, nik: String(3171234576540070n + BigInt(i)), birthDate: new Date(DEFAULT_MEMBER.birthDate) }
  })));
  const [manual, approved, bulk] = await Promise.all([
    Promise.all(Array.from({ length: 70 }, async (_, i) => (await create(i).expect(201)).body.data)),
    Promise.all(pending.map(async ({ id }) => (await api.post(`/api/members/registration-requests/${id}/approve`)
      .auth(admin.accessToken, { type: "bearer" }).expect(200)).body.data)),
    db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id=${tenantId} FOR UPDATE`;
      const inserted = await tx.member.createManyAndReturn({ data: Array.from({ length: 20 }, (_, i) => ({
        tenantId, ...DEFAULT_MEMBER, nik: String(3171234576540080n + BigInt(i)),
        birthDate: new Date(DEFAULT_MEMBER.birthDate), memberId: `BULK-NUMBERING-${i}`
      })) });
      await tx.unitMembership.createMany({ data: inserted.map(({ id }) => ({ memberId: id, unitId: unit.id })) });
      return inserted;
    })
  ]);
  const members = [...manual, ...approved, ...bulk];
  expect(await db.unitMembership.count({ where: { unitId: unit.id, member: { tenantId } } })).toBe(100);
  expect(new Set(members.map(m => m.memberId)).size).toBe(100);
  expect(new Set(members.map(m => m.accountNumber)).size).toBe(100);
  expect(members.every(m => m.canonicalAccountNumber === m.accountNumber && m.accountNumber.startsWith(code))).toBe(true);
  expect((await create(2).expect(201)).body.data.id).toBe(members[2]!.id);
  await create(3, "concurrent-2").expect(409);
  expect((await db.$transaction(tx => numberingReport(tx, tenantId))).numbered).toBe(100);
});

it("runs backfill and serializes numbering without blocking the member edit audit", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const other = await setupTenant({ slug: "independent-numbering", registrationNo: "INDEPENDENT-NUMBERING" });
  const member = await db.member.create({ data: {
    ...DEFAULT_MEMBER, tenantId, memberId: "LOCK-REGRESSION", birthDate: new Date(DEFAULT_MEMBER.birthDate)
  } });
  await db.$transaction(tx => enrollNumbering(tx, tenantId));
  const plan = await db.$transaction(tx => numberingReport(tx, tenantId));
  const run = await startNumberingRun(tenantId, plan.planHash, "lock-regression");
  const observer = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  let backfill: Promise<number> | undefined;
  let allocator: Promise<void> | undefined;
  try {
    await db.$transaction(async tx => {
      await tx.member.update({ where: { id: member.id, tenantId }, data: { occupation: "Disunting" } });
      const [edit] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      backfill = backfillNumberingBatch(tenantId, run, 1);
      let migrationPid = 0;
      await vi.waitFor(async () => {
        const waiting = await observer.$queryRaw<{ pid: number }[]>`
          SELECT pid FROM pg_stat_activity WHERE datname = current_database()
          AND ${edit!.pid}::int = ANY(pg_blocking_pids(pid)) AND query LIKE '%FROM "Member"%FOR UPDATE%'
        `;
        expect(waiting).toHaveLength(1);
        migrationPid = waiting[0]!.pid;
      }, { timeout: 3000, interval: 20 });
      allocator = db.$transaction(otherTx => lockMemberNumbering(otherTx, tenantId));
      await vi.waitFor(async () => {
        const waiting = await observer.$queryRaw<{ pid: number }[]>`
          SELECT pid FROM pg_stat_activity WHERE datname = current_database()
          AND ${migrationPid}::int = ANY(pg_blocking_pids(pid)) AND query LIKE '%FROM "Tenant"%'
        `;
        expect(waiting).toHaveLength(1);
      }, { timeout: 3000, interval: 20 });
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id=${other.user.tenantId} FOR NO KEY UPDATE NOWAIT`;
      await recordAudit(tx, { action: "member.update", entityType: "Member", entityId: member.id },
        { tenantId, actorUserId: admin.user.id, requestId: "numbering-lock-regression" });
    }, { timeout: 8000 });
  } finally {
    await Promise.allSettled([backfill, allocator]);
    await observer.$disconnect();
  }
  expect(await backfill).toBe(1);
  await allocator;
  expect(await db.member.findUniqueOrThrow({ where: { id: member.id } }))
    .toMatchObject({ occupation: "Disunting", canonicalAccountNumber: expect.stringMatching(/^\d{10}$/) });
  expect(await db.auditLog.count({ where: { tenantId, requestId: "numbering-lock-regression" } })).toBe(1);
}, 12000);

it("preserves legacy ownership, skips reserved numeric candidates and reconciles cutover and rollback", async () => {
  const admin = await setupTenant({ slug: "numbering-qa" });
  const tenantId = admin.user.tenantId;
  const other = await setupTenant({ slug: "numbering-other", registrationNo: "NUMBERING-OTHER" });
  const code = await db.$transaction(tx => enrollNumbering(tx, tenantId));
  const old = code + "0000001";
  const legacy = await db.member.create({
    data: {
      ...DEFAULT_MEMBER, birthDate: new Date(DEFAULT_MEMBER.birthDate), tenantId: other.user.tenantId,
      memberId: `VA-QA-LEGACY-${code}`, accountNumber: old, isActive: false
    }
  });
  const newMember = (await request(app()).post("/api/members").auth(admin.accessToken, { type: "bearer" }).send(DEFAULT_MEMBER).expect(201)).body.data;
  expect(newMember.accountNumber).toBe(code + "0000002");
  const api = request(app());
  const lookup = (token: string) => api.get("/api/members/resolve-account").query({ number: old }).auth(token, { type: "bearer" });
  await lookup(admin.accessToken).expect(404);
  expect((await lookup(other.accessToken).expect(200)).body.data.id).toBe(legacy.id);
  expect(await db.auditLog.count({ where: {
    tenantId: other.user.tenantId, action: "member.account_resolved", entityId: legacy.id
  } })).toBe(1);

  await db.$transaction(tx => enrollNumbering(tx, other.user.tenantId));
  const before = await db.$transaction(tx => numberingReport(tx, other.user.tenantId));
  const run = await startNumberingRun(other.user.tenantId, before.planHash, "qa");
  expect(await backfillNumberingBatch(other.user.tenantId, run, 1)).toBe(1);
  expect(await backfillNumberingBatch(other.user.tenantId, run, 1)).toBe(0);
  expect(await backfillNumberingBatch(other.user.tenantId, run, 1)).toBe(0);
  const cutover = await setNumberingDisplay(other.user.tenantId, true);
  expect(cutover.financialFingerprint).toBe(before.financialFingerprint);
  const resolved = (await lookup(other.accessToken).expect(200)).body.data;
  expect(resolved.canonicalAccountNumber).toMatch(/^[0-9]{10}$/);
  expect(resolved.canonicalAccountNumber).not.toBe(old);
  const rollback = await setNumberingDisplay(other.user.tenantId, false);
  expect(rollback.financialFingerprint).toBe(before.financialFingerprint);
  const row = await db.member.findFirstOrThrow({ where: { tenantId: other.user.tenantId, id: legacy.id } });
  expect(row).toMatchObject({ accountNumber: old, canonicalAccountNumber: resolved.canonicalAccountNumber, memberId: legacy.memberId, isActive: false });
});

it("holds approval and insertion in one transaction and keeps retired numbers reserved", async () => {
  const admin = await setupTenant({ slug: "qa-approval-numbering" });
  const tenantId = admin.user.tenantId;
  const code = await db.$transaction(tx => enrollNumbering(tx, tenantId));
  const pending = await db.memberRegistrationRequest.create({
    data: { tenantId, ...DEFAULT_MEMBER, birthDate: new Date(DEFAULT_MEMBER.birthDate) }
  });
  await expect(db.$transaction(async tx => {
    await tx.member.create({
      data: { tenantId, ...DEFAULT_MEMBER, memberId: "ROLLBACK-QA", birthDate: new Date(DEFAULT_MEMBER.birthDate) }
    });
    throw new Error("rollback-fixture");
  })).rejects.toThrow("rollback-fixture");

  const api = request(app());
  const approve = () => api.post(`/api/members/registration-requests/${pending.id}/approve`)
    .auth(admin.accessToken, { type: "bearer" }).expect(200);
  const [first, replay] = await Promise.all([approve(), approve()]);
  const number = code + "0000001";
  expect(first.body.data).toMatchObject({ accountNumber: number, canonicalAccountNumber: number });
  expect(replay.body.data.id).toBe(first.body.data.id);
  await db.tenant.delete({ where: { id: tenantId } });
  const [retired] = await db.$queryRaw<{ memberPk: string | null }[]>`
    SELECT "memberPk" FROM "MemberNumberRegistry" WHERE number = ${number}
  `;
  expect(retired).toEqual({ memberPk: null });
  const [reserved] = await db.$queryRaw<{ kind: string }[]>`
    SELECT kind FROM "AccountIdentifierReservation" WHERE value = ${number}
  `;
  expect(reserved?.kind).toBe("V1");
});

it("enforces numeric capacity and rejects reservation and tombstone tampering", async () => {
  const platformAdmin = await createPlatformAdminSession();
  const admin = await setupTenant({ slug: "capacity-numbering", registrationNo: "CAP-PRIMARY", adminEmail: "primary@cap.test" });
  const tenantId = admin.user.tenantId;
  const other = await setupTenant({ slug: "capacity-other", registrationNo: "CAP-OTHER", adminEmail: "other@cap.test" });
  const api = request(app());
  const create = (token: string, data = DEFAULT_MEMBER) => api.post("/api/members").auth(token, { type: "bearer" }).send(data);
  const [code, otherCode] = await Promise.all([
    db.$transaction(tx => enrollNumbering(tx, tenantId)),
    db.$transaction(tx => enrollNumbering(tx, other.user.tenantId))
  ]);
  expect(code).toMatch(/^0\d{2}$/);
  expect(otherCode).not.toBe(code);
  const first = (await create(admin.accessToken).expect(201)).body.data;
  const second = (await create(other.accessToken).expect(201)).body.data;
  expect(first.accountNumber).toBe(code + "0000001");
  expect(second.accountNumber).toBe(otherCode + "0000001");
  await api.get("/api/members/resolve-account").query({ number: first.accountNumber }).auth(other.accessToken, { type: "bearer" }).expect(404);

  for (const field of ["accountNumber", "canonicalAccountNumber", "accountNumberVersion"]) {
    await create(admin.accessToken, { ...DEFAULT_MEMBER, [field]: "0000000000" }).expect(422);
    await api.put(`/api/members/${first.id}`).auth(admin.accessToken, { type: "bearer" }).send({ [field]: "0000000000" }).expect(422);
  }
  const status = `/api/platform/tenants/${tenantId}/numbering`;
  await api.get(status).auth(admin.accessToken, { type: "bearer" }).expect(403);
  expect((await api.get(status).auth(platformAdmin.accessToken, { type: "bearer" }).expect(200)).body.data)
    .toMatchObject({ allocation: { code, lastMemberSeq: 1 }, total: 1, numbered: 1, run: null, bankEnabled: false });

  await expect(db.$executeRaw`INSERT INTO "MemberAccountAlias" (value,"tenantIdSnapshot","memberIdSnapshot","memberPk",source)
    VALUES (${first.accountNumber},${tenantId},${first.id},${first.id},'invalid-kind')`).rejects.toThrow("NUMBERING_WRONG_OWNER");
  await expect(db.$transaction(async tx => {
    const candidate = code + "0000002";
    await tx.$executeRaw`INSERT INTO "AccountIdentifierReservation" VALUES (${candidate},${other.user.tenantId},${second.id},'V1')`;
    await tx.$executeRaw`INSERT INTO "MemberNumberRegistry" (number,"cooperativeCode",sequence,"tenantIdSnapshot","memberIdSnapshot","memberPk")
      VALUES (${candidate},${code},2,${other.user.tenantId},${second.id},${second.id})`;
  })).rejects.toThrow("NUMBERING_WRONG_OWNER");

  await expect(db.$executeRaw`INSERT INTO "AccountIdentifierReservation" VALUES ('orphan-qa',${tenantId},${first.id},'V1')`)
    .rejects.toThrow("NUMBERING_WRONG_OWNER");
  await expect(db.$executeRaw`UPDATE "MemberNumberRegistry" SET "memberPk"=NULL WHERE number=${first.accountNumber}`)
    .rejects.toThrow("NUMBERING_WRONG_OWNER");

  await db.$executeRaw`UPDATE "CooperativeNumberRegistry" SET "lastMemberSeq"=9999998 WHERE code=${code}`;
  const last = (await create(admin.accessToken, { ...DEFAULT_MEMBER, nik: "3171234599999998" }).expect(201)).body.data;
  expect(last.accountNumber).toBe(code + "9999999");
  await create(admin.accessToken, { ...DEFAULT_MEMBER, nik: "3171234599999999" }).expect(409);
  expect((await db.$transaction(tx => numberingReport(tx, tenantId))).capacityAlert.members).toBe(95);
  await expect(db.$executeRaw`UPDATE "CooperativeNumberRegistry" SET "lastMemberSeq"=0 WHERE code=${code}`)
    .rejects.toThrow("NUMBERING_READ_ONLY");

  const boundary = await setupTenant({ slug: "capacity-boundary", registrationNo: "CAP-BOUNDARY", adminEmail: "boundary@cap.test" });
  const overflow = await setupTenant({ slug: "capacity-overflow", registrationNo: "CAP-OVERFLOW", adminEmail: "overflow@cap.test" });
  const rollback = new Error("discard isolated code-capacity fixture");
  await expect(db.$transaction(async tx => {
    await tx.$executeRaw`UPDATE "CooperativeCodeCounter" SET "lastCode"=998 WHERE id=1`;
    expect(await enrollNumbering(tx, boundary.user.tenantId)).toBe("999");
    await tx.$executeRaw`SAVEPOINT overflow`;
    await expect(enrollNumbering(tx, overflow.user.tenantId)).rejects.toThrow("NUMBERING_CODE_EXHAUSTED");
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT overflow`;
    expect((await numberingReport(tx, boundary.user.tenantId)).capacityAlert.cooperatives).toBe(95);
    throw rollback;
  })).rejects.toBe(rollback);

  const secondaryUnit = await db.cooperativeUnit.create({
    data: { tenantId, type: "KSP", name: "Unit QA Kedua" }
  });
  await db.$transaction([
    db.tenant.update({ where: { id: tenantId }, data: { slug: "capacity-numbering-renamed" } }),
    db.unitMembership.updateMany({ where: { memberId: first.id }, data: { unitId: secondaryUnit.id } })
  ]);
  expect(await db.member.findUnique({ where: { id: first.id } })).toMatchObject({
    memberId: first.memberId, accountNumber: first.accountNumber, canonicalAccountNumber: first.canonicalAccountNumber
  });
  await expect(db.$executeRaw`UPDATE "Member" SET "canonicalAccountNumber"=${second.accountNumber} WHERE id=${first.id}`)
    .rejects.toThrow("NUMBERING_READ_ONLY");
  await db.tenant.delete({ where: { id: tenantId } });
  await expect(db.$executeRaw`UPDATE "MemberNumberRegistry" SET "memberPk"=${second.id} WHERE number=${first.accountNumber}`)
    .rejects.toThrow("NUMBERING_READ_ONLY");
  await expect(db.$executeRaw`UPDATE "CooperativeNumberRegistry" SET "tenantId"=${other.user.tenantId} WHERE code=${code}`)
    .rejects.toThrow("NUMBERING_READ_ONLY");
});

it("validates draft bank length rules with issuance off", () => {
  const profile = { bank: "QA", namespace: "QA", environment: "sandbox", version: 1, mode: "CONCAT" } as const;
  for (const prefix of ["0001", "00001", "000001"]) {
    expect(() => validateBankVAProfileDraft({
      ...profile, prefix, prefixLength: prefix.length, outputLength: prefix.length + 10
    })).not.toThrow();
  }
  expect(() => validateBankVAProfileDraft({ ...profile, prefix: "0001", prefixLength: 4, outputLength: 16 })).toThrow();
  expect(() => validateBankVAProfileDraft({ ...profile, prefix: "0001", prefixLength: 4, outputLength: 14, mode: "TEMPLATE" })).toThrow();
  expect(() => validateBankVAProfileDraft({ ...profile, prefix: "", prefixLength: 0, outputLength: 16, mode: "PROVIDER_ASSIGNED" })).not.toThrow();
  expect(bankVAProvisioningEnabled).toBe(false);
});
