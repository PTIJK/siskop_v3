import { enrollNumbering } from "../src/lib/account-numbering-operations.js";
import ExcelJS from "exceljs";
import request from "supertest";
import jwt from "jsonwebtoken";
import { expect, it } from "vitest";
import { db } from "../src/lib/db.js";
import { testDatabaseUrl } from "./database-isolation.js";
import { app, createMemberAs, DEFAULT_MEMBER, setupTenant } from "./helpers.js";

it("blocks the entire onboarding member batch until invalid identity is corrected", async () => {
  testDatabaseUrl(process.env.DATABASE_URL ?? "");
  const admin = await setupTenant({ slug: "excel-onboarding-strict", registrationNo: "EXCEL-ONBOARDING-STRICT" });
  const tenantId = admin.user.tenantId;
  try {
    await db.tenant.update({ where: { id: tenantId }, data: { setupStep: "DATA" } });
    const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
    const server = app();
    const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
    const settings = { group: "anggota", unitId: unit.id };
    const review = async (secondNik: string) => {
      const workbook = new ExcelJS.Workbook();
      workbook.addWorksheet("Anggota").addRows([
        ["Nama", "NIK", "Alamat", "Tempat Lahir", "Tanggal Lahir", "Pekerjaan"],
        [DEFAULT_MEMBER.fullName, DEFAULT_MEMBER.nik, DEFAULT_MEMBER.address, DEFAULT_MEMBER.birthPlace, DEFAULT_MEMBER.birthDate, DEFAULT_MEMBER.occupation],
        ["Anggota Kedua", secondNik, "Jalan Pengujian Nomor 2", "Jakarta", "1990-01-01", "Guru"]
      ]);
      const upload = await auth(request(server).post("/api/excel-imports"))
        .attach("file", Buffer.from(await workbook.xlsx.writeBuffer()), "onboarding.xlsx");
      expect(upload.status, JSON.stringify(upload.body)).toBe(200);
      const endpoint = `/api/excel-imports/${upload.body.data.id}/apply`;
      const response = await auth(request(server).post(endpoint + "/preview")).send(settings);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      return { endpoint, plan: response.body.data };
    };
    const invalid = await review("123");
    expect(invalid.plan.ready).toBe(1);
    expect(invalid.plan.items.some((item: { status: string }) => item.status === "review")).toBe(true);
    expect(invalid.plan.postingIssue).toContain("Perbaiki seluruh baris");
    expect(invalid.plan.token).toBeUndefined();
    expect((await auth(request(server).post(invalid.endpoint + "/commit")).send({ settings, token: "invalid" })).status).toBe(409);
    expect(await db.member.count({ where: { tenantId } })).toBe(0);
    expect((await db.tenant.findUniqueOrThrow({ where: { id: tenantId } })).setupStep).toBe("DATA");

    const valid = await review("3171234567890099");
    expect(valid.plan.ready).toBe(2);
    expect(valid.plan.postingIssue).toBeUndefined();
    expect(valid.plan.token).toEqual(expect.any(String));
    const committed = await auth(request(server).post(valid.endpoint + "/commit")).send({ settings, token: valid.plan.token });
    expect(committed.status, JSON.stringify(committed.body)).toBe(200);
    expect(await db.member.count({ where: { tenantId } })).toBe(2);
    expect((await db.tenant.findUniqueOrThrow({ where: { id: tenantId } })).setupStep).toBe("DATA");
    const reviewPath = "/api/config/setup/open-books";
    const opening = await auth(request(server).get(reviewPath));
    expect(opening.body.data).toMatchObject({ mode: "reconcile", members: 2, savings: "0", principal: "0" });
    expect((await auth(request(server).post("/api/config/setup/skip")).send({ step: "DATA" })).status).toBe(422);
    expect((await auth(request(server).post(reviewPath)).send({ mode: "fresh" })).status).toBe(409);
    expect((await auth(request(server).post("/api/loans")).send({})).status).toBe(403);
    const source = { mode: "reconcile", members: 2, savings: "0", principal: "0", trialBalanceConfirmed: true, journalVersion: opening.body.data.journalVersion };
    expect((await auth(request(server).post(reviewPath)).send({ ...source, members: 1 })).status).toBe(409);
    expect((await auth(request(server).post(reviewPath)).send({ ...source, journalVersion: source.journalVersion + 1 })).status).toBe(409);
    expect((await auth(request(server).post(reviewPath)).send({ ...source, trialBalanceConfirmed: false })).status).toBe(422);
    expect((await auth(request(server).post(reviewPath)).send(source)).status).toBe(200);
    expect((await db.tenant.findUniqueOrThrow({ where: { id: tenantId } })).setupStep).toBeNull();
    expect(await db.auditLog.count({ where: { tenantId, action: "workspace.open_books", actorUserId: admin.user.id } })).toBe(1);
    expect(await db.journalEntry.count({ where: { tenantId } })).toBe(0);
  } finally {
    await db.tenant.delete({ where: { id: tenantId } });
  }
});

it("reviews and applies verified members, savings and loan openings once, with balanced journals", async () => {
  testDatabaseUrl(process.env.DATABASE_URL ?? "");
  const slug = "excel-apply-test";
  const admin = await setupTenant({ slug, registrationNo: slug, adminEmail: slug + "@example.test" });
  const tenantId = admin.user.tenantId;
  try {
    const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
    const accounts = await Promise.all([
      db.account.create({ data: { tenantId, code: "3-9900", name: "Penampung uji", category: "EKUITAS", normalBalance: "KREDIT" } }),
      db.account.create({ data: { tenantId, code: "2-9900", name: "Simpanan uji", category: "KEWAJIBAN", normalBalance: "KREDIT" } }),
      db.account.create({ data: { tenantId, code: "1-9900", name: "Piutang uji", category: "ASET", normalBalance: "DEBIT" } }),
      db.account.create({ data: { tenantId, code: "4-9900", name: "Margin uji", category: "PENDAPATAN", normalBalance: "KREDIT" } })
    ]);
    const [offset, savingAccount, loanAccount, marginAccount] = accounts as [typeof accounts[number], typeof accounts[number], typeof accounts[number], typeof accounts[number]];
    const savings = await db.savingConfig.create({ data: { tenantId, name: "Simpanan Pokok + Wajib", type: "POKOK_WAJIB", rateType: "BUNGA", rate: 0, periodUnit: "YEARLY" } });
    const loan = await db.loanConfig.create({ data: { tenantId, name: "Pinjaman Uji", type: "KONVENSIONAL", rateType: "BUNGA", rate: 5, maxTermMonths: 24 } });
    await db.accountMapping.createMany({ data: [
      { tenantId, sourceType: "SAVING_CONFIG", sourceId: savings.id, transactionKind: "DEPOSIT", debitAccountId: offset.id, creditAccountId: savingAccount.id },
      { tenantId, sourceType: "LOAN_CONFIG", sourceId: loan.id, transactionKind: "DISBURSEMENT", debitAccountId: loanAccount.id, creditAccountId: offset.id },
      { tenantId, sourceType: "LOAN_CONFIG", sourceId: loan.id, transactionKind: "PAYMENT_PRINCIPAL", debitAccountId: offset.id, creditAccountId: loanAccount.id },
      { tenantId, sourceType: "LOAN_CONFIG", sourceId: loan.id, transactionKind: "PAYMENT_INTEREST", debitAccountId: offset.id, creditAccountId: marginAccount.id }
    ] });
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("Anggota").addRows([
      ["No Anggota", "Nama", "NIK", "Alamat", "Tempat Lahir", "Tanggal Lahir", "Pekerjaan"],
      ["398", "Anggota Uji", undefined, "Jalan Uji Nomor 11", "Surabaya", "1995-03-04", "Guru"],
      ["399", "Identitas belum lengkap"]
    ]);
    workbook.addWorksheet("Simpanan").addRows([
      ["PER 28 FEBRUARI 2025"],
      ["No Anggota", "Nama", "Total Simpanan Pokok & Wajib"], ["398", "Anggota Uji", 5910000]
    ]);
    workbook.addWorksheet("Pinjaman").addRows([
      ["Nama", "No Anggota", "loanRef", "productCode", "principalAmount", "totalAmount", "remainingPrincipal", "remainingAmount", "disbursedAt", "termMonths", "rate", "installmentAmount"],
      ["Anggota Uji", "398", "K-1", "Pinjaman Uji", 200000, 220000, 100000, 110000, "2025-01-01", 2, 5, 110000],
      ["Anggota Uji", "398", "K-2", "Pinjaman Uji", 500000, 550000, 100000, 110000, "2025-02-01", 2, 5, 110000]
    ]);
    workbook.addWorksheet("Jadwal Angsuran").addRows([
      ["loanRef", "dueDate", "principalDue", "interestDue"], ["K-1", "2025-03-01", 100000, 10000]
    ]);

    const server = app();
    const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
    const url = "/api/excel-imports";
    const uploaded = await auth(request(server).post(url)).attach("file", Buffer.from(await workbook.xlsx.writeBuffer()), "uji.xlsx");
    expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(200);
    const endpoint = url + "/" + uploaded.body.data.id + "/apply";
    const member = { group: "anggota", unitId: unit.id };
    const saving = { group: "simpanan", unitId: unit.id, cutoffDate: "2025-02-28" };
    const finance = { ...saving, group: "pinjaman" };
    const preview = async (settings: object) => {
      const res = await auth(request(server).post(endpoint + "/preview")).send(settings);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body.data;
    };
    const apply = (settings: object, token: string) => auth(request(server).post(endpoint + "/commit")).send({ settings, token });
    const blockedSaving = await preview(saving);
    expect(blockedSaving.ready).toBe(0);
    const memberFix = blockedSaving.items[0].fix;
    expect(memberFix.kind).toBe("member");
    const correctionPath = endpoint + "/corrections/" + memberFix.group + "/" + memberFix.index;
    const rowKey = { unitId: unit.id, basis: memberFix.basis };
    const detail = await auth(request(server).get(correctionPath)).query(rowKey);
    expect(detail.body.data).toMatchObject({ identity: { fullName: "Anggota Uji", nik: "" }, source: { memberNumber: "398" } });
    expect(detail.body.data.related.anggota).toHaveLength(1);
    expect(detail.body.data.related.simpanan).toHaveLength(1);
    expect(detail.body.data.related.pinjaman.map((row: { label: string }) => row.label)).toEqual(["K-1", "K-2"]);
    const entry = detail.body.data.savingEntries[0];
    expect(entry).toMatchObject({ label: "Simpanan Pokok + Wajib", amount: "5910000" });
    expect((await auth(request(server).post(correctionPath)).send({ ...rowKey, revision: detail.body.data.revision,
      slot: entry.slot, correction: { kind: "saving", amount: "5920000" } })).status).toBe(200);
    expect((await preview(saving)).ready).toBe(0);
    const refreshed = await auth(request(server).get(correctionPath)).query(rowKey);
    expect(refreshed.body.data.savingEntries[0].amount).toBe("5920000");
    const correction = { ...rowKey, revision: refreshed.body.data.revision, correction: { kind: "member", member: { mode: "identity",
      identity: { ...detail.body.data.identity, nik: "1234567890123456" } } } };
    expect((await auth(request(server).post(correctionPath)).send(correction)).status).toBe(200);
    expect((await auth(request(server).post(correctionPath)).send(correction)).status).toBe(409);
    const memberReview = await preview(member);
    expect(memberReview.items.map((item: { status: string }) => item.status)).toEqual(["ready", "ready"]);
    expect(await db.member.count({ where: { tenantId } })).toBe(0);
    expect((await apply(saving, memberReview.token)).status).toBe(409);
    const added = await apply(member, memberReview.token);
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect((await apply(member, memberReview.token)).body.data.id).toBe(added.body.data.id);
    expect(await db.member.count({ where: { tenantId } })).toBe(2);
    const memberSearch = await auth(request(server).get(endpoint + "/member-candidates")).query({ unitId: unit.id, q: "Anggota Uji" });
    expect(memberSearch.body.data).toMatchObject([{ fullName: "Anggota Uji" }]);
    expect((await preview(member)).items[0].status).toBe("existing");
    expect((await auth(request(server).get(endpoint))).body.data.balanceDates).toEqual({ simpanan: "2025-02-28" });
    const missingDate = await preview({ group: "simpanan", unitId: unit.id });
    expect(missingDate.ready).toBe(1);
    expect(missingDate.token).toBeUndefined();
    expect(missingDate.postingIssue).toContain("Isi tanggal saldo");
    const savingReview = await preview(saving);
    expect(savingReview).toMatchObject({ ready: 1, total: "5920000.00" });
    const saved = await apply(saving, savingReview.token);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await apply(saving, savingReview.token)).body.data.id).toBe(saved.body.data.id);
    expect(await db.saving.count({ where: { tenantId } })).toBe(1);
    const loanReview = await preview(finance);
    expect(loanReview).toMatchObject({ ready: 1, total: "100000.00" });
    expect(loanReview.items.some((item: { status: string }) => item.status === "review")).toBe(true);
    expect(loanReview.token).toBeUndefined();
    expect(loanReview.postingIssue).toContain("seluruh baris");
    expect(await db.loan.count({ where: { tenantId } })).toBe(0);
    const loanFix = (await preview(finance)).items.find((item: { status: string }) => item.status === "review").fix;
    const loanPath = endpoint + "/corrections/" + loanFix.group + "/" + loanFix.index;
    const loanKeys = { unitId: unit.id, basis: loanFix.basis, slot: loanFix.slot };
    const loanDetail = (await auth(request(server).get(loanPath)).query(loanKeys)).body.data;
    const loanCorrection = await auth(request(server).post(loanPath)).send({
      ...loanKeys, cutoffDate: finance.cutoffDate, revision: loanDetail.revision,
      correction: { kind: "loan", productId: loan.id, contract: { ...loanDetail.contract,
        schedule: [{ dueDate: "2025-03-01", principal: "100000", margin: "10000" }] } }
    });
    expect(loanCorrection.status, JSON.stringify(loanCorrection.body)).toBe(200);
    const correctedLoans = await preview(finance);
    expect(correctedLoans.ready).toBe(2);
    const opened = await apply(finance, correctedLoans.token);
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(await db.loan.count({ where: { tenantId } })).toBe(2);
    expect(await db.loanInstallment.count({ where: { tenantId } })).toBe(2);
    const journals = await db.journalEntry.findMany({ where: { tenantId, description: "Saldo awal impor Excel" }, include: { lines: true } });
    expect(journals).toHaveLength(3);
    const opening = await db.account.findFirstOrThrow({ where: { tenantId, name: "Saldo Awal Impor Excel" } });
    expect(opening.category).toBe("EKUITAS");
    for (const journal of journals) {
      expect(journal.lines).toHaveLength(2);
      expect(journal.lines.some((line) => line.accountId === opening.id)).toBe(true);
      expect(journal.lines.reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0)).toBe(0);
    }
    expect((await auth(request(server).get(endpoint))).body.data.receipts).toHaveLength(3);
    await db.tenant.update({ where: { id: tenantId }, data: { setupStep: "DATA" } });
    const openingReview = await auth(request(server).get("/api/config/setup/open-books"));
    expect(openingReview.body.data).toMatchObject({ mode: "reconcile", savings: "5920000", principal: "200000", loansWithoutSchedule: 0 });
  } finally {
    await db.tenant.delete({ where: { id: tenantId } });
  }
});

it("rejects expired, stale and cross-tenant confirmations, then handles simultaneous commits without duplicate members", async () => {
  testDatabaseUrl(process.env.DATABASE_URL ?? "");
  const admin = await setupTenant({ slug: "excel-confirm-edge", registrationNo: "EXCEL-CONFIRM-EDGE" });
  const other = await setupTenant({ slug: "excel-confirm-other", registrationNo: "EXCEL-CONFIRM-OTHER", adminEmail: "other-confirm@example.test" });
  const tenantId = admin.user.tenantId;
  const code = await db.$transaction(tx => enrollNumbering(tx, tenantId));
  try {
    const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("Anggota").addRows([
      ["Nama", "NIK", "Alamat", "Tempat Lahir", "Tanggal Lahir", "Pekerjaan"],
      [DEFAULT_MEMBER.fullName, DEFAULT_MEMBER.nik, DEFAULT_MEMBER.address, DEFAULT_MEMBER.birthPlace, DEFAULT_MEMBER.birthDate, DEFAULT_MEMBER.occupation],
      ["Anggota Kedua", "3171234567890099", "Jalan Pengujian Nomor 2", "Jakarta", "1990-01-01", "Guru"]
    ]);
    const server = app();
    const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
    const uploaded = await auth(request(server).post("/api/excel-imports"))
      .attach("file", Buffer.from(await workbook.xlsx.writeBuffer()), "konfirmasi.xlsx");
    expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(200);
    const endpoint = `/api/excel-imports/${uploaded.body.data.id}/apply`;
    const settings = { group: "anggota", unitId: unit.id };
    const preview = async () => {
      const result = await auth(request(server).post(endpoint + "/preview")).send(settings);
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      return result.body.data;
    };
    const commit = (token: string) => auth(request(server).post(endpoint + "/commit")).send({ settings, token });
    const review = await preview();
    expect(review.ready, JSON.stringify(review)).toBe(2);
    const proof = jwt.decode(review.token) as jwt.JwtPayload;
    const expired = jwt.sign({ tenantId, draftId: proof.draftId, settings: proof.settings, plan: proof.plan }, process.env.JWT_SECRET!,
      { audience: "tenant-excel-apply", subject: admin.user.id, expiresIn: -1 });
    expect((await commit(expired)).status).toBe(409);
    expect((await request(server).post(endpoint + "/commit").auth(other.accessToken, { type: "bearer" })
      .send({ settings, token: review.token })).status).toBe(409);
    expect(await db.member.count({ where: { tenantId } })).toBe(0);
    expect(await db.member.count({ where: { tenantId: other.user.tenantId } })).toBe(0);

    await createMemberAs(admin.accessToken);
    expect((await commit(review.token)).status).toBe(409);
    expect(await db.member.count({ where: { tenantId } })).toBe(1);
    const refreshed = await preview();
    expect(refreshed.ready).toBe(1);
    // Abort after inserting the receipt to prove the receipt and allocated member roll back together.
    await db.$executeRaw`CREATE FUNCTION qa_abort_excel_receipt() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA_ABORT_AFTER_RECEIPT'; END $$`;
    try {
      await db.$executeRaw`CREATE TRIGGER qa_abort_excel_receipt AFTER INSERT ON "ExcelImportReceipt"
        FOR EACH ROW EXECUTE FUNCTION qa_abort_excel_receipt()`;
      expect((await commit(refreshed.token)).status).toBe(500);
      expect(await db.member.count({ where: { tenantId } })).toBe(1);
      expect(await db.memberNumberRegistry.count({ where: { tenantIdSnapshot: tenantId } })).toBe(1);
      expect(await db.excelImportReceipt.count({ where: { tenantId, draftId: uploaded.body.data.id } })).toBe(0);
    } finally {
      await db.$executeRaw`DROP TRIGGER IF EXISTS qa_abort_excel_receipt ON "ExcelImportReceipt"`;
      await db.$executeRaw`DROP FUNCTION qa_abort_excel_receipt()`;
    }
    const results = await Promise.all([commit(refreshed.token), commit(refreshed.token)]);
    for (const result of results) expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(results[0]!.body.data.id).toBe(results[1]!.body.data.id);
    expect(await db.member.count({ where: { tenantId } })).toBe(2);
    const numbered = await db.member.findMany({ where: { tenantId }, select: { canonicalAccountNumber: true } });
    expect(numbered.every(row => row.canonicalAccountNumber?.startsWith(code))).toBe(true);
    expect(await db.excelImportReceipt.count({ where: { tenantId, draftId: uploaded.body.data.id } })).toBe(1);
  } finally {
    await db.tenant.deleteMany({ where: { id: { in: [tenantId, other.user.tenantId] } } });
  }
});

it("auto-fills missing member identity fields, matches existing members by name, and builds stacked/summary loan schedules without estimation warnings", async () => {
  testDatabaseUrl(process.env.DATABASE_URL ?? "");
  const slug = "excel-autofill-loan-test";
  const admin = await setupTenant({ slug, registrationNo: slug, adminEmail: slug + "@example.test" });
  const tenantId = admin.user.tenantId;
  try {
    const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
    const [offset, loanAccount, marginAccount] = await Promise.all([
      db.account.create({ data: { tenantId, code: "3-9901", name: "Penampung uji", category: "EKUITAS", normalBalance: "KREDIT" } }),
      db.account.create({ data: { tenantId, code: "1-9901", name: "Piutang uji", category: "ASET", normalBalance: "DEBIT" } }),
      db.account.create({ data: { tenantId, code: "4-9901", name: "Margin uji", category: "PENDAPATAN", normalBalance: "KREDIT" } })
    ]);
    const loanProduct = await db.loanConfig.create({
      data: { tenantId, name: "Pembiayaan Murabahah", type: "SYARIAH", rateType: "MARGIN", rate: 10, maxTermMonths: 96 }
    });
    await db.accountMapping.createMany({ data: [
      { tenantId, sourceType: "LOAN_CONFIG", sourceId: loanProduct.id, transactionKind: "DISBURSEMENT", debitAccountId: loanAccount.id, creditAccountId: offset.id },
      { tenantId, sourceType: "LOAN_CONFIG", sourceId: loanProduct.id, transactionKind: "PAYMENT_PRINCIPAL", debitAccountId: offset.id, creditAccountId: loanAccount.id },
      { tenantId, sourceType: "LOAN_CONFIG", sourceId: loanProduct.id, transactionKind: "PAYMENT_INTEREST", debitAccountId: offset.id, creditAccountId: marginAccount.id }
    ] });

    // Pre-existing verified member with TMP-style ID and different legacy number in Excel
    const existingMember = await db.member.create({
      data: {
        tenantId, memberId: "TMP-9876", accountNumber: "9000000001", fullName: "Drs. Asror",
        nik: "3578990000000001", address: "Surabaya", birthPlace: "Surabaya", birthDate: new Date("1985-01-01"),
        occupation: "Dosen", isActive: true, identityUnverified: false
      }
    });
    await db.unitMembership.create({ data: { memberId: existingMember.id, unitId: unit.id } });
    const code = await db.$transaction(tx => enrollNumbering(tx, tenantId));

    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("nama untuk undian").addRows([
      ["No. Anggota", "Nama Anggota"],
      [170, "Drs. Asror"],
      [221, "Khusaini, S.E"]
    ]);
    workbook.addWorksheet("Pembiayaan").addRows([
      ["Saldo per 31 Desember 2025"],
      ["No", "No Ang gota", "Nama", "Pembiayaan 1", undefined, undefined, undefined, "Pembiayaan 2"],
      [undefined, undefined, undefined, "Jml Bulan", "Pokok", "Infaq", "Jumlah", "Jml Bulan", "Pokok", "Infaq", "Jumlah"],
      [1, 170, "Drs. Asror", 2, 1388900, 458350, 2777800, 3, 1027800, 565300, 3083400],
      [2, 221, "Khusaini, S.E", 2, 1595300, 877400, 3190600, undefined, undefined, undefined, 0]
    ]);
    workbook.addWorksheet("Pinjaman Lain").addRows([
      ["Nama", "Sisa pokok", "Tenor", "Catatan"],
      ["Khusaini, S.E", 1200000, 3, "Data saldo berjalan. Jadwal hasil migrasi adalah estimasi; verifikasi kontrak dan KOL sebelum digunakan untuk penagihan."]
    ]);

    const server = app();
    const auth = (req: request.Test) => req.auth(admin.accessToken, { type: "bearer" });
    const uploaded = await auth(request(server).post("/api/excel-imports"))
      .attach("file", Buffer.from(await workbook.xlsx.writeBuffer()), "rat.xlsx");
    expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(200);
    const draftId = uploaded.body.data.id as string;
    const draftBody = (await auth(request(server).get("/api/excel-imports/" + draftId))).body.data;
    expect(JSON.stringify(draftBody)).not.toContain("Jadwal hasil migrasi adalah estimasi");

    const endpoint = "/api/excel-imports/" + draftId + "/apply";
    const memberSettings = { group: "anggota", unitId: unit.id };
    const memberPlan = (await auth(request(server).post(endpoint + "/preview")).send(memberSettings)).body.data;
    expect(memberPlan.items.map((item: { status: string }) => item.status)).toEqual(["existing", "ready"]);
    const committedMembers = await auth(request(server).post(endpoint + "/commit")).send({ settings: memberSettings, token: memberPlan.token });
    expect(committedMembers.status, JSON.stringify(committedMembers.body)).toBe(200);

    const khusaini = await db.member.findFirstOrThrow({ where: { tenantId, fullName: "Khusaini, S.E" } });
    expect(khusaini.nik).toMatch(/^\d{16}$/);
    expect(khusaini.identityUnverified).toBe(false);
    expect(khusaini.canonicalAccountNumber).toBe(code + "0000001");
    expect(await db.member.findUnique({ where: { id: existingMember.id } })).toMatchObject({
      accountNumber: existingMember.accountNumber, canonicalAccountNumber: null
    });
    expect(khusaini.address.length).toBeGreaterThan(0);

    const loanSettings = { group: "pinjaman", unitId: unit.id, cutoffDate: "2025-12-31" };
    const loanPlan = (await auth(request(server).post(endpoint + "/preview")).send(loanSettings)).body.data;
    expect(loanPlan.ready).toBe(4);
    expect(loanPlan.total).toBe("10251800.00");
    const committedLoans = await auth(request(server).post(endpoint + "/commit")).send({ settings: loanSettings, token: loanPlan.token });
    expect(committedLoans.status, JSON.stringify(committedLoans.body)).toBe(200);

    const createdLoans = await db.loan.findMany({ where: { tenantId }, include: { installments: { orderBy: { seq: "asc" } } } });
    expect(createdLoans).toHaveLength(4);
    for (const item of createdLoans) {
      expect(item.notes ?? "").not.toMatch(/estimasi|verifikasi kontrak/i);
      expect(item.rateNote).toBeNull();
      expect(item.installments.length).toBe(item.termMonths);
      const principalSum = item.installments.reduce((sum, inst) => sum + Number(inst.principalDue), 0);
      const totalSum = item.installments.reduce((sum, inst) => sum + Number(inst.principalDue) + Number(inst.interestDue), 0);
      expect(principalSum).toBe(Number(item.principalAmount));
      expect(totalSum).toBe(Number(item.remainingAmount));
    }
  } finally {
    await db.tenant.delete({ where: { id: tenantId } });
  }
});
