import { beforeEach, expect, it } from "vitest";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { backfillNumberingBatch, enrollNumbering, numberingReport, setNumberingDisplay, startNumberingRun } from "../src/lib/account-numbering-operations.js";
import { app, DEFAULT_MEMBER, setupTenant } from "./helpers.js";

beforeEach(async () => {
  await db.tenant.deleteMany({});
});

it("allocates 100 concurrent creates and keyed replays without duplicate IDs", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const [code, sameCode] = await Promise.all([
    db.$transaction(tx => enrollNumbering(tx, tenantId)),
    db.$transaction(tx => enrollNumbering(tx, tenantId))
  ]);
  expect(code).toBe(sameCode);
  const api = request(app());
  const create = (i: number, key = `concurrent-${i}`) => api.post("/api/members").auth(admin.accessToken, { type: "bearer" })
    .set("Idempotency-Key", key).send({ ...DEFAULT_MEMBER, nik: String(3171234576540000n + BigInt(i)) });
  const members = await Promise.all(Array.from({ length: 100 }, async (_, i) => (await create(i).expect(201)).body.data));
  expect(new Set(members.map(m => m.memberId)).size).toBe(100);
  expect(new Set(members.map(m => m.accountNumber)).size).toBe(100);
  expect(members.every(m => m.accountNumberVersion === "V1" && m.accountNumber.startsWith(code))).toBe(true);
  expect((await create(2).expect(201)).body.data.id).toBe(members[2]!.id);
  await create(3, "concurrent-2").expect(409);
  expect((await db.$transaction(tx => numberingReport(tx, tenantId))).numbered).toBe(100);
});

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
