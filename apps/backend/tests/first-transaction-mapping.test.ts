import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { app, createMemberAs, createStaffSession, setupTenant } from "./helpers.js";
import { generateStandardCoa } from "../src/modules/config/service.js";
import { runDailySavingInterestAccrual } from "../src/modules/savings/daily-interest.js";

beforeEach(async () => {
  vi.stubEnv("TENANT_LOGIN_SELECTION_ENABLED", "false");
  vi.stubEnv("PRICING_V2_ENFORCEMENT", "off");
  await db.tenant.deleteMany({});
});
afterEach(async () => { await db.tenant.deleteMany({}); vi.unstubAllEnvs(); });

it("posts the first deposit with a default mapping after savings setup was deferred", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const server = app();
  const config = await request(server).post("/api/savings/configs").auth(admin.accessToken, {type:"bearer"})
    .send({name:"Pokok baru",type:"POKOK",rateType:"BUNGA",rate:0,periodUnit:"MONTHLY"});
  expect(config.status, JSON.stringify(config.body)).toBe(201);
  const { id: memberId } = await createMemberAs(admin.accessToken);
  const opening = await request(server).post("/api/savings").auth(admin.accessToken, {type:"bearer"})
    .send({memberId,savingConfigId:config.body.data.id,initialDeposit:100000});
  expect(opening.status, JSON.stringify(opening.body)).toBe(201);
  const entries = await db.journalEntry.findMany({where:{tenantId},include:{lines:true}});
  expect(entries).toHaveLength(1);
  expect(entries[0]!.status).toBe("POSTED");
  expect(entries[0]!.lines).toHaveLength(2);
  expect(entries[0]!.lines.reduce((sum,line)=>sum+Number(line.debit)-Number(line.credit),0)).toBe(0);

  const mapping = await db.accountMapping.findFirstOrThrow({where:{tenantId,sourceId:config.body.data.id,transactionKind:"DEPOSIT"}});
  const customCash = await db.account.create({data:{tenantId,code:"1-9997",name:"Kas khusus QA",category:"ASET",normalBalance:"DEBIT"}});
  await db.accountMapping.update({where:{id:mapping.id,tenantId},data:{debitAccountId:customCash.id}});
  await generateStandardCoa(tenantId);
  expect((await db.accountMapping.findUniqueOrThrow({where:{id:mapping.id,tenantId}})).debitAccountId).toBe(customCash.id);
});

it.each([false, true])("posts accrued savings interest to expense and liability (repost: %s)", async (repost) => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const server = app();
  const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
  const config = await auth(request(server).post("/api/savings/configs"))
    .send({ name: "Sukarela harian", type: "SUKARELA", rateType: "BUNGA", rate: 3.6, periodUnit: "DAILY" }).expect(201);
  const member = await createMemberAs(admin.accessToken);
  await auth(request(server).post("/api/savings"))
    .send({ memberId: member.id, savingConfigId: config.body.data.id, initialDeposit: 100000 }).expect(201);

  if (repost) {
    await db.accountMapping.deleteMany({ where: { tenantId, sourceId: config.body.data.id, transactionKind: "SAVING_INTEREST" } });
  }
  const previousYear = new Date().getUTCFullYear() - 1;
  const asOf = new Date(Date.UTC(previousYear, 11, 15));
  expect(await runDailySavingInterestAccrual(asOf)).toMatchObject({ posted: 1, failed: 0 });
  const interest = await db.savingTransaction.findFirstOrThrow({ where: { tenantId, type: "INTEREST" } });
  expect(interest.amount.toFixed(2)).toBe("10.00");
  if (repost) {
    await auth(request(server).post(`/api/journal/year-close/${previousYear}`)).send({}).expect(409);
    await generateStandardCoa(tenantId);
    await db.fiscalYearClose.create({ data: { tenantId, year: previousYear, closedById: admin.user.id } });
    const recover = () => auth(request(server).post("/api/config/journal/repost")).expect(200);
    expect((await recover()).body.data).toEqual({ reposted: 0, stillUnmapped: 1 });
    await db.fiscalYearClose.deleteMany({ where: { tenantId, year: previousYear } });
    expect((await recover()).body.data).toEqual({ reposted: 1, stillUnmapped: 0 });
    expect((await recover()).body.data).toEqual({ reposted: 0, stillUnmapped: 0 });
    const closure = await auth(request(server).post(`/api/journal/year-close/${previousYear}`)).send({}).expect(201);
    expect(closure.body.data.netIncome).toBe("-10");
  }
  const journal = await db.journalEntry.findFirstOrThrow({
    where: { tenantId, sourceType: "SAVING_TRANSACTION", sourceId: interest.id },
    include: { lines: { include: { account: true } } }
  });
  expect(journal.status).toBe("POSTED");
  expect(journal.entryDate).toEqual(asOf);
  expect(journal.lines).toHaveLength(2);
  expect(journal.lines.map(line => [line.account.code, line.debit.toFixed(2), line.credit.toFixed(2)])).toEqual(
    expect.arrayContaining([["5-1000", "10.00", "0.00"], ["2-1000", "0.00", "10.00"]])
  );
});

it("creates savings and loan products concurrently without losing or duplicating their default mappings", async () => {
  const admin = await setupTenant();
  const server = app(),tenantId=admin.user.tenantId;
  const [saving,loan] = await Promise.all([
    request(server).post("/api/savings/configs").auth(admin.accessToken,{type:"bearer"})
      .send({name:"Sukarela baru",type:"SUKARELA",rateType:"BUNGA",rate:0,periodUnit:"MONTHLY"}),
    request(server).post("/api/loans/configs").auth(admin.accessToken,{type:"bearer"})
      .send({name:"Pinjaman baru",type:"KONVENSIONAL",rateType:"BUNGA",rate:12,maxTermMonths:12})
  ]);
  expect(saving.status,JSON.stringify(saving.body)).toBe(201);
  expect(loan.status,JSON.stringify(loan.body)).toBe(201);
  expect(await db.accountMapping.count({where:{tenantId,sourceId:saving.body.data.id}})).toBe(3);
  expect(await db.accountMapping.count({where:{tenantId,sourceId:loan.body.data.id}})).toBe(4);
});

it.each([false, true])("remaps an unused savings product after a type change while preserving custom cash = %s", async (customCash) => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const server = app();
  const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
  const config = await auth(request(server).post("/api/savings/configs"))
    .send({ name: "Produk awal", type: "POKOK", rateType: "BUNGA", rate: 0, periodUnit: "MONTHLY" }).expect(201);
  const sourceId = config.body.data.id;
  const cash = await db.account.findFirstOrThrow({ where: { tenantId, code: customCash ? "1-1010" : "1-1000" } });
  if (customCash) {
    await db.accountMapping.updateMany({ where: { tenantId, sourceId, transactionKind: "DEPOSIT" }, data: { debitAccountId: cash.id } });
    await db.accountMapping.updateMany({ where: { tenantId, sourceId, transactionKind: "WITHDRAWAL" }, data: { creditAccountId: cash.id } });
  }
  await auth(request(server).put(`/api/savings/configs/${sourceId}`)).send({ type: "SUKARELA" }).expect(200);
  const liability = await db.account.findFirstOrThrow({ where: { tenantId, code: "2-1000" } });
  const deposit = await db.accountMapping.findFirstOrThrow({ where: { tenantId, sourceId, transactionKind: "DEPOSIT" } });
  const withdrawal = await db.accountMapping.findFirstOrThrow({ where: { tenantId, sourceId, transactionKind: "WITHDRAWAL" } });
  expect(deposit).toMatchObject({ debitAccountId: cash.id, creditAccountId: liability.id });
  expect(withdrawal).toMatchObject({ debitAccountId: liability.id, creditAccountId: cash.id });
  const member = await createMemberAs(admin.accessToken);
  await auth(request(server).post("/api/savings"))
    .send({ memberId: member.id, savingConfigId: sourceId, initialDeposit: 100000 }).expect(201);
  const entry = await db.journalEntry.findFirstOrThrow({ where: { tenantId }, include: { lines: true } });
  expect(entry.status).toBe("POSTED");
  expect(entry.lines).toEqual(expect.arrayContaining([
    expect.objectContaining({ accountId: cash.id, debit: expect.anything() }),
    expect.objectContaining({ accountId: liability.id, credit: expect.anything() })
  ]));
  expect(entry.lines.find(line => line.accountId === liability.id)!.credit.toFixed(2)).toBe("100000.00");
  expect(entry.lines.reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0)).toBe(0);
});

it("rejects a type change after a savings account exists without changing its mapping or journal", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const config = await request(app()).post("/api/savings/configs").auth(admin.accessToken, { type: "bearer" })
    .send({ name: "Pokok terpakai", type: "POKOK", rateType: "BUNGA", rate: 0, periodUnit: "MONTHLY" }).expect(201);
  const sourceId = config.body.data.id;
  const member = await createMemberAs(admin.accessToken);
  await request(app()).post("/api/savings").auth(admin.accessToken, { type: "bearer" })
    .send({ memberId: member.id, savingConfigId: sourceId, initialDeposit: 100000 }).expect(201);
  const before = await db.accountMapping.findMany({ where: { tenantId, sourceId }, orderBy: { id: "asc" } });
  await request(app()).put(`/api/savings/configs/${sourceId}`).auth(admin.accessToken, { type: "bearer" })
    .send({ type: "SUKARELA" }).expect(409);
  expect((await db.savingConfig.findFirstOrThrow({ where: { tenantId, id: sourceId } })).type).toBe("POKOK");
  expect(await db.accountMapping.findMany({ where: { tenantId, sourceId }, orderBy: { id: "asc" } })).toEqual(before);
  expect(await db.journalEntry.count({ where: { tenantId } })).toBe(1);
});

it("requires review of a custom savings balance account before changing product type", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const config = await request(app()).post("/api/savings/configs").auth(admin.accessToken, { type: "bearer" })
    .send({ name: "Pokok khusus", type: "POKOK", rateType: "BUNGA", rate: 0, periodUnit: "MONTHLY" }).expect(201);
  const sourceId = config.body.data.id;
  const custom = await db.account.create({ data: { tenantId, code: "3-9998", name: "Modal khusus", category: "EKUITAS", normalBalance: "KREDIT" } });
  await db.accountMapping.updateMany({ where: { tenantId, sourceId, transactionKind: "DEPOSIT" }, data: { creditAccountId: custom.id } });
  await request(app()).put(`/api/savings/configs/${sourceId}`).auth(admin.accessToken, { type: "bearer" })
    .send({ type: "SUKARELA" }).expect(409);
  expect((await db.savingConfig.findFirstOrThrow({ where: { tenantId, id: sourceId } })).type).toBe("POKOK");
  expect((await db.accountMapping.findFirstOrThrow({ where: { tenantId, sourceId, transactionKind: "DEPOSIT" } })).creditAccountId).toBe(custom.id);
});

it.each(["update", "create", "delete"] as const)("serializes a second admin's mapping %s with a concurrent savings type change", async (operation) => {
  const first = await setupTenant();
  const tenantId = first.user.tenantId;
  const second = await createStaffSession(tenantId, "demo", "Super Admin", "second-admin@example.test");
  const server = app();
  const config = await request(server).post("/api/savings/configs").auth(first.accessToken, { type: "bearer" })
    .send({ name: "Produk bersamaan", type: "POKOK", rateType: "BUNGA", rate: 0, periodUnit: "MONTHLY" }).expect(201);
  const sourceId = config.body.data.id;
  const mapping = await db.accountMapping.findFirstOrThrow({ where: { tenantId, sourceId, transactionKind: "DEPOSIT" } });
  const custom = await db.account.create({ data: { tenantId, code: "2-9998", name: "Simpanan khusus", category: "KEWAJIBAN", normalBalance: "KREDIT" } });
  if (operation === "create") await db.accountMapping.delete({ where: { tenantId, id: mapping.id } });

  let release!: () => void;
  let acquired!: (pid: number) => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<number>((resolve) => { acquired = resolve; });
  // Observe locks outside the worker's three-connection transaction pool.
  const observer = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  // Pause regeneration after the type-change request has checked the old mappings.
  const blocker = db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR NO KEY UPDATE`;
    const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    acquired(connection!.pid);
    await gate;
  }, { timeout: 15000 });
  let typeChange: Promise<request.Response> | undefined;
  let mappingEdit: Promise<request.Response> | undefined;
  try {
    const blockerPid = await Promise.race([ready, blocker.then(() => { throw new Error("Test lock ended before acquisition"); })]);
    typeChange = request(server).put(`/api/savings/configs/${sourceId}`).auth(first.accessToken, { type: "bearer" })
      .send({ type: "SUKARELA" }).then((response) => response);
    let typeChangePid = 0;
    await vi.waitFor(async () => {
      const waiting = await observer.$queryRaw<{ pid: number }[]>`
        SELECT pid FROM pg_stat_activity WHERE datname = current_database()
        AND ${blockerPid}::int = ANY(pg_blocking_pids(pid)) AND query LIKE '%FROM "Tenant"%'
      `;
      expect(waiting).toHaveLength(1);
      typeChangePid = waiting[0]!.pid;
    }, { timeout: 3000, interval: 10 });

    let editFinished = false;
    const edit = operation === "delete"
      ? request(server).delete(`/api/config/account-mappings/${mapping.id}`)
      : request(server).post("/api/config/account-mappings").send({
        sourceType: "SAVING_CONFIG", sourceId, transactionKind: "DEPOSIT",
        debitAccountId: mapping.debitAccountId, creditAccountId: custom.id
      });
    mappingEdit = edit.auth(second.accessToken, { type: "bearer" }).then((response) => { editFinished = true; return response; });
    await vi.waitFor(async () => {
      if (editFinished) return;
      const waiting = await observer.$queryRaw<{ pid: number }[]>`
        SELECT pid FROM pg_stat_activity WHERE datname = current_database()
        AND ${typeChangePid}::int = ANY(pg_blocking_pids(pid)) AND query LIKE '%FROM "SavingConfig"%'
      `;
      expect(waiting).toHaveLength(1);
    }, { timeout: 3000, interval: 10 });
  } finally {
    release();
    await blocker;
    await Promise.allSettled([typeChange, mappingEdit]);
    await observer.$disconnect();
  }
  expect((await typeChange)!.status).toBe(200);
  expect(operation === "create" ? [200, 201] : [200]).toContain((await mappingEdit)!.status);
  expect((await db.savingConfig.findFirstOrThrow({ where: { tenantId, id: sourceId } })).type).toBe("SUKARELA");
  const saved = await db.accountMapping.findFirst({ where: { tenantId, sourceId, transactionKind: "DEPOSIT" } });
  if (operation === "delete") expect(saved).toBeNull();
  else {
    expect(saved?.creditAccountId).toBe(custom.id);
    const member = await createMemberAs(first.accessToken);
    await request(server).post("/api/savings").auth(first.accessToken, { type: "bearer" })
      .send({ memberId: member.id, savingConfigId: sourceId, initialDeposit: 100000 }).expect(201);
    const entry = await db.journalEntry.findFirstOrThrow({ where: { tenantId }, include: { lines: true } });
    expect(entry.status).toBe("POSTED");
    expect(entry.lines.find((line) => line.accountId === custom.id)!.credit.toFixed(2)).toBe("100000.00");
    expect(entry.lines.reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0)).toBe(0);
  }
}, 20000);
