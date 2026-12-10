import { beforeEach, expect, it } from "vitest";
import request from "supertest";
import { businessDate } from "../src/lib/operating-calendar.js";
import { db } from "../src/lib/db.js";
import { app, createMemberAs, createMemberWithPokokSaving, createStaffSession, setupTenant } from "./helpers.js";

beforeEach(async () => {
  await db.tenant.deleteMany({});
});

it("returns one permanent savings reference per posting and audits a retried cash deposit exactly once", async () => {
  const admin = await setupTenant({ slug: "kas-reference" });
  const { tenantId } = admin.user;
  const teller = await createStaffSession(tenantId, "kas-reference", "Teller", "teller-ref@example.test");
  const outsider = await setupTenant({ slug: "kas-reference-other", registrationNo: "KAS-REFERENCE-OTHER" });
  const member = await createMemberWithPokokSaving(admin.accessToken);
  const saving = await db.saving.findFirstOrThrow({ where: { tenantId, memberId: member.id } });
  const api = request(app());
  const auth = (req: request.Test) => req.auth(teller.accessToken, { type: "bearer" });
  const { body: { data: session } } = await auth(api.post("/api/teller-cash")).send({ unitId: saving.unitId, amount: 0 }).expect(201);
  const deposit = (key: string, amount = 100_000, savingId = saving.id) =>
    auth(api.post(`/api/savings/${savingId}/deposit`)).set("Idempotency-Key", key)
      .send({ amount, cashAtTeller: true, tellerCashSessionId: session.id });
  const drawer = await auth(api.get("/api/savings/teller-session")).query({ savingId: saving.id }).expect(200);
  expect(drawer.body.data.id).toBe(session.id);
  await auth(api.post(`/api/savings/${saving.id}/deposit`)).set("Idempotency-Key", "missing-drawer")
    .send({ amount: 100_000, cashAtTeller: true }).expect(422);
  const [posted, retry] = await Promise.all([deposit("first").expect(201), deposit("first").expect(201)]);
  const first = posted.body.data;
  expect(retry.body.data).toEqual(first);
  expect(first.reference).toMatch(new RegExp(`^SV-${businessDate(new Date(first.createdAt)).toISOString().slice(0, 10).replaceAll("-", "")}-[a-zA-Z0-9]+-[0-9]+$`));
  await deposit("first", 110_000).expect(409);
  const anotherMember = await createMemberAs(admin.accessToken, { nik: "3171000000000099" });
  const anotherSaving = await api.post("/api/savings").auth(admin.accessToken, { type: "bearer" }).send({
    memberId: anotherMember.id, savingConfigId: saving.savingConfigId, initialDeposit: 0
  }).expect(201);
  await deposit("first", 100_000, anotherSaving.body.data.id).expect(409);
  const second = (await deposit("second").expect(201)).body.data;
  expect(second.reference).not.toBe(first.reference);
  expect((await deposit("first").expect(201)).body.data).toEqual(first);
  expect(first.balanceAfter).toBe(saving.balance.add(100_000).toString());
  expect(second.balanceAfter).toBe(saving.balance.add(200_000).toString());
  const reconciled = await db.saving.findUniqueOrThrow({ where: { id: saving.id, tenantId } });
  expect(reconciled.balance.toString()).toBe(second.balanceAfter);
  expect(await db.savingTransaction.count({ where: { tenantId, tellerCashSessionId: session.id } })).toBe(2);
  expect(await db.journalEntry.count({ where: { tenantId, sourceType: "SAVING_TRANSACTION", sourceId: { in: [first.id, second.id] } } })).toBe(2);
  const history = await auth(api.get(`/api/savings/${saving.id}/transactions`)).expect(200);
  expect(history.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ reference: first.reference }), expect.objectContaining({ reference: second.reference })]));
  for (const [index, posting] of [first, second].entries()) {
    const trail = await api.get("/api/audit-log").auth(admin.accessToken, { type: "bearer" }).query({ reference: posting.reference }).expect(200);
    expect(trail.body.data).toMatchObject([{ reference: posting.reference, actorUserId: teller.user.id, action: "saving.deposit",
      before: { balance: saving.balance.add(index * 100_000).toString() }, after: { balance: posting.balanceAfter, transactionId: posting.id } }]);
    await expect(db.auditLog.update({ where: { id: trail.body.data[0].id, tenantId }, data: { action: "changed" } })).rejects.toThrow(/append-only/);
    const foreign = await api.get("/api/audit-log").auth(outsider.accessToken, { type: "bearer" }).query({ reference: posting.reference }).expect(200);
    expect(foreign.body.data).toEqual([]);
  }
  await api.get(`/api/savings/${saving.id}/transactions`).auth(outsider.accessToken, { type: "bearer" }).expect(404);
  await auth(api.post(`/api/teller-cash/${session.id}/close`)).send({ amount: 200_000 }).expect(200);
  const next = await auth(api.post("/api/teller-cash")).send({ unitId: saving.unitId, amount: 10_000 }).expect(201);
  await deposit("never-posted").expect(409);
  expect((await deposit("first").expect(201)).body.data).toEqual(first);
  const balance = await db.tellerCashSession.findUniqueOrThrow({ where: { id: next.body.data.id, tenantId } });
  expect(balance.expectedAmount.toString()).toBe("10000");
  expect(await db.savingTransaction.count({ where: { tenantId, tellerCashSessionId: next.body.data.id } })).toBe(0);
});

it.each([
  { counted: 1_140_000, variance: "-10000" },
  { counted: 1_160_000, variance: "10000" }
])("records signed close variance $variance against an expected Rp 1,150,000", async ({ counted, variance }) => {
  const admin = await setupTenant();
  const { tenantId } = admin.user;
  const member = await createMemberWithPokokSaving(admin.accessToken);
  const saving = await db.saving.findFirstOrThrow({ where: { tenantId, memberId: member.id } });
  const api = request(app());
  const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
  const session = await auth(api.post("/api/teller-cash")).send({ unitId: saving.unitId, amount: 1_000_000 }).expect(201);
  const id = session.body.data.id as string;
  await auth(api.post(`/api/savings/${saving.id}/deposit`)).send({ amount: 250_000, cashAtTeller: true }).expect(201);
  const withdrawal = await auth(api.post(`/api/savings/${saving.id}/withdraw`)).send({ amount: 100_000, cashAtTeller: true }).expect(201);
  expect(withdrawal.body.data.reference).toMatch(/^SV-/);
  const closed = await auth(api.post(`/api/teller-cash/${id}/close`)).send({ amount: counted }).expect(200);
  const expected = { expectedAmount: "1150000", countedAmount: String(counted), variance };
  expect(closed.body.data).toMatchObject(expected);
  const history = await auth(api.get("/api/teller-cash")).query({ unitId: saving.unitId }).expect(200);
  expect(history.body.data).toMatchObject({ active: null, history: [{ id, ...expected }] });
  const audit = await db.auditLog.findFirstOrThrow({ where: { tenantId, entityId: id, action: "tellerCash.close" } });
  expect(audit.after).toMatchObject(expected);
});

it("replays a withdrawal that drains the drawer and closes at zero", async () => {
  const admin = await setupTenant();
  const { tenantId } = admin.user;
  const member = await createMemberWithPokokSaving(admin.accessToken);
  const saving = await db.saving.findFirstOrThrow({ where: { tenantId, memberId: member.id } });
  const api = request(app());
  const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
  const opened = await auth(api.post("/api/teller-cash")).send({ unitId: saving.unitId, amount: 100_000 }).expect(201);
  const id = opened.body.data.id as string;
  const withdraw = () => auth(api.post(`/api/savings/${saving.id}/withdraw`))
    .set("Idempotency-Key", "drain-drawer").send({ amount: 100_000, cashAtTeller: true, tellerCashSessionId: id }).expect(201);
  const first = (await withdraw()).body.data;
  expect((await withdraw()).body.data).toEqual(first);
  expect(first.balanceAfter).toBe(saving.balance.sub(100_000).toString());
  expect(first.reference).toMatch(/^SV-/);
  const close = () => auth(api.post(`/api/teller-cash/${id}/close`)).send({ amount: 0 });
  expect((await close().expect(200)).body.data).toMatchObject({ expectedAmount: "0", countedAmount: "0", variance: "0" });
  await close().expect(409);
  expect((await withdraw()).body.data).toEqual(first);
  expect((await db.saving.findUniqueOrThrow({ where: { id: saving.id, tenantId } })).balance.toString()).toBe(first.balanceAfter);
  expect(await db.savingTransaction.count({ where: { tenantId, tellerCashSessionId: id, type: "WITHDRAWAL" } })).toBe(1);
  expect(await db.journalEntry.count({ where: { tenantId, sourceType: "SAVING_TRANSACTION", sourceId: first.id } })).toBe(1);
  expect(await db.auditLog.count({ where: { tenantId, entityId: saving.id, action: "saving.withdraw" } })).toBe(1);
  const empty = await auth(api.post("/api/teller-cash")).send({ unitId: saving.unitId, amount: 0 }).expect(201);
  const emptyClose = await auth(api.post(`/api/teller-cash/${empty.body.data.id}/close`)).send({ amount: 0 }).expect(200);
  expect(emptyClose.body.data).toMatchObject({ expectedAmount: "0", countedAmount: "0", variance: "0" });
});

it("reconciles only cash marked by the teller, including loan penalties, and keeps closing history", async () => {
  const admin = await setupTenant({ slug: "kas-qa" });
  const tenantId = admin.user.tenantId;
  const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
  const api = request(app());
  const teller = await createStaffSession(tenantId, "kas-qa", "Teller", "teller-qa@example.test");
  const auth = (req: request.Test) => req.auth(teller.accessToken, { type: "bearer" });
  const member = await createMemberWithPokokSaving(admin.accessToken);
  const saving = await db.saving.findFirstOrThrow({
    where: { tenantId, memberId: member.id }
  });
  const deposit = () => auth(api.post(`/api/savings/${saving.id}/deposit`));
  await deposit().send({ amount: 10, cashAtTeller: true }).expect(409);

  const open = () => auth(api.post("/api/teller-cash")).send({ unitId: unit.id, amount: "100000.25" });
  const opened = await Promise.all([open(), open()]);
  expect(opened.map(response => response.status).sort()).toEqual([201, 409]);
  const id = opened.find(response => response.status === 201)!.body.data.id as string;

  await deposit().send({ amount: 50000 }).expect(201);
  await deposit().send({ amount: 30000, cashAtTeller: true }).expect(201);
  await auth(api.post(`/api/savings/${saving.id}/withdraw`))
    .send({ amount: 10000, cashAtTeller: true }).expect(201);
  const config = await api.post("/api/loans/configs").auth(admin.accessToken, { type: "bearer" })
    .send({ name: "Harian QA", type: "KONVENSIONAL", rateType: "BUNGA", rate: 12, maxTermMonths: 12 }).expect(201);
  const loan = await api.post("/api/loans").auth(admin.accessToken, { type: "bearer" }).send({
    memberId: member.id, loanConfigId: config.body.data.id, principalAmount: 1_000_000, termMonths: 6, acknowledgeBmpp: true
  }).expect(201);
  await auth(api.post(`/api/loans/${loan.body.data.id}/pay`))
    .send({ amount: "20000.25", penalty: "2000", paidAt: "2026-12-04", cashAtTeller: true }).expect(200);

  const close = () => auth(api.post(`/api/teller-cash/${id}/close`)).send({ amount: "140000.25" });
  const closed = await Promise.all([close(), close()]);
  expect(closed.map(response => response.status).sort()).toEqual([200, 409]);
  expect(closed.find(response => response.status === 200)!.body.data)
    .toMatchObject({ openingAmount: "100000.25", expectedAmount: "142000.5", countedAmount: "140000.25", variance: "-2000.25" });

  await deposit().send({ amount: 10000, cashAtTeller: true }).expect(409);
  expect(await db.savingTransaction.count({ where: { tenantId, tellerCashSessionId: id } })).toBe(2);
  expect(await db.loanPayment.count({ where: { tenantId, tellerCashSessionId: id } })).toBe(1);

  const overview = await auth(api.get("/api/teller-cash")).query({ unitId: unit.id }).expect(200);
  expect(overview.body.data).toMatchObject({ active: null, history: [{ id, variance: "-2000.25" }] });
});

it("keeps another tenant from reading, opening, or closing the unit's cash session", async () => {
  const a = await setupTenant();
  const b = await setupTenant({ slug: "kas-lain", registrationNo: "QA-KAS-LAIN" });
  const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId: a.user.tenantId } });
  const api = request(app());
  const opened = await api.post("/api/teller-cash").auth(a.accessToken, { type: "bearer" })
    .send({ unitId: unit.id, amount: 100 }).expect(201);
  const outsider = (req: request.Test) => req.auth(b.accessToken, { type: "bearer" });
  await outsider(api.get("/api/teller-cash")).query({ unitId: unit.id }).expect(404);
  await outsider(api.post("/api/teller-cash")).send({ unitId: unit.id, amount: 100 }).expect(404);
  await outsider(api.post(`/api/teller-cash/${opened.body.data.id}/close`)).send({ amount: 100 }).expect(404);
});

it("settles a simultaneous deposit and close without losing cash or posting after close", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const member = await createMemberWithPokokSaving(admin.accessToken);
  const saving = await db.saving.findFirstOrThrow({ where: { tenantId, memberId: member.id } });
  const api = request(app());
  const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
  const opened = await auth(api.post("/api/teller-cash")).send({ unitId: saving.unitId, amount: 100 }).expect(201);
  const id = opened.body.data.id as string;
  const [deposit, close] = await Promise.all([
    auth(api.post(`/api/savings/${saving.id}/deposit`)).send({ amount: 25, cashAtTeller: true }),
    auth(api.post(`/api/teller-cash/${id}/close`)).send({ amount: 100 }).expect(200)
  ]);
  expect([201, 409]).toContain(deposit.status);
  const posted = deposit.status === 201;
  expect(close.body.data).toMatchObject({ expectedAmount: posted ? "125" : "100", variance: posted ? "-25" : "0" });
  expect(await db.savingTransaction.count({ where: { tenantId, tellerCashSessionId: id } })).toBe(posted ? 1 : 0);
});

it("adds a marked opening deposit once and rolls back the account when there is no session", async () => {
  const admin = await setupTenant();
  const tenantId = admin.user.tenantId;
  const member = await createMemberWithPokokSaving(admin.accessToken);
  const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
  const api = request(app());
  const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
  const config = await auth(api.post("/api/savings/configs")).send({
    name: "Sukarela QA", type: "SUKARELA", rateType: "BUNGA", rate: 0, periodUnit: "MONTHLY"
  }).expect(201);
  const savingConfigId = config.body.data.id as string;
  const input = { memberId: member.id, savingConfigId, initialDeposit: 50, cashAtTeller: true };
  await auth(api.post("/api/savings")).send(input).expect(409);
  expect(await db.saving.count({ where: { tenantId, savingConfigId } })).toBe(0);
  const session = await auth(api.post("/api/teller-cash")).send({ unitId: unit.id, amount: 100 }).expect(201);
  const drawer = await auth(api.get("/api/savings/teller-session")).expect(200);
  expect(drawer.body.data.id).toBe(session.body.data.id);
  const openSaving = (initialDeposit = 50) => auth(api.post("/api/savings"))
    .set("Idempotency-Key", "open-with-cash").send({ ...input, initialDeposit, tellerCashSessionId: drawer.body.data.id });
  const saving = (await openSaving().expect(201)).body.data;
  expect(saving.initialDepositReference).toMatch(/^SV-/);
  expect((await openSaving().expect(201)).body.data).toEqual(saving);
  await openSaving(51).expect(409);
  expect(await db.saving.count({ where: { tenantId, savingConfigId } })).toBe(1);
  const transaction = await db.savingTransaction.findFirstOrThrow({ where: { tenantId, savingId: saving.id } });
  expect(transaction.reference).toBe(saving.initialDepositReference);
  expect(await db.journalEntry.count({ where: { tenantId, sourceType: "SAVING_TRANSACTION", sourceId: transaction.id } })).toBe(1);
  expect(await db.auditLog.count({ where: { tenantId, reference: saving.initialDepositReference } })).toBe(1);
  const overview = await auth(api.get("/api/teller-cash")).query({ unitId: unit.id }).expect(200);
  expect(overview.body.data.active).toMatchObject({ id: session.body.data.id, expectedAmount: "150" });
});
