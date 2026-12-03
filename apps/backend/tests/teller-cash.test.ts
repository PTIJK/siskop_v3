import { beforeEach, expect, it } from "vitest";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { app, createMemberWithPokokSaving, createStaffSession, setupTenant } from "./helpers.js";

beforeEach(async () => {
  await db.tenant.deleteMany({});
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
  const openSaving = () => auth(api.post("/api/savings"))
    .send({ memberId: member.id, savingConfigId, initialDeposit: 50, cashAtTeller: true });
  await openSaving().expect(409);
  expect(await db.saving.count({ where: { tenantId, savingConfigId } })).toBe(0);
  const session = await auth(api.post("/api/teller-cash")).send({ unitId: unit.id, amount: 100 }).expect(201);
  await openSaving().expect(201);
  const overview = await auth(api.get("/api/teller-cash")).query({ unitId: unit.id }).expect(200);
  expect(overview.body.data.active).toMatchObject({ id: session.body.data.id, expectedAmount: "150" });
});
