import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const { db } = await import('/app/apps/backend/dist/lib/db.js');
const { provisionTenantInTx } = await import('/app/apps/backend/dist/modules/tenants/provision.js');
const { createStagingAccount, stagingLocalIdentityEnabled } = await import('/app/apps/backend/dist/modules/onboarding/staging-local.js');
const { generateStandardCoaInTx } = await import('/app/apps/backend/dist/modules/config/service.js');
const { getPublishedCatalog } = await import('/app/apps/backend/dist/lib/pricing/catalog.js');
const { buildSubscriptionSnapshot, quote } = await import('/app/apps/backend/dist/lib/pricing/engine.js');
const target = new URL(process.env.DATABASE_URL);
assert(stagingLocalIdentityEnabled() && target.hostname === 'postgres' && target.pathname === '/siskop_staging');
assert(process.env.SISKOP_LOAD_TEST === '8000');
const cooperative = process.env.SISKOP_LOAD_TEST_COOP;
assert(cooperative === undefined || /^(?:0[1-9]|1[0-3])$/.test(cooperative));
const slug = cooperative ? `loadtest13-${cooperative}` : 'loadtest8k';
const memberCount = cooperative ? 500 : 8000, staffCount = cooperative ? 10 : 100, borrowers = memberCount / 5;
const marker = cooperative ? `SYNTHETIC-LOADTEST-${slug}` : 'SYNTHETIC-LOADTEST-8000';
const identityPrefix = cooperative ? `nexcoop-${slug}` : 'nexcoop-lt8k';
const emailPrefix = cooperative ? slug : 'loadtest';
const numberPrefix = cooperative ? `LT13-${cooperative}` : 'LT8K';
const ident = (kind, n) => `('c' || substr(md5('${identityPrefix}-${kind}-' || (${n})::text),1,24))`;
try {
  const existing = await db.tenant.findUnique({ where: { slug } });
  const password = randomBytes(24).toString('base64url');
  const catalog = await getPublishedCatalog();
  const selection = { packageCode: 'enterprise', billingCycle: 'MONTHLY' };
  const meta = existing ? await db.$transaction(async tx => {
    assert.equal(existing.registrationNo, marker);
    const tenantId = existing.id;
    assert.equal(await tx.member.count({ where: { tenantId } }), 0, 'Never replace populated fixtures');
    const users = await tx.user.findMany({ where: { tenantId }, select: { email: true, id: true, firebaseUid: true } });
    assert.equal(users.length, staffCount);
    const bcrypt = createRequire('/app/apps/backend/package.json')('bcryptjs');
    await tx.accountIdentity.updateMany({ where: { firebaseUid: { in: users.map(x=>x.firebaseUid) } }, data: {
      localPasswordHash: await bcrypt.hash(password,12), localPasswordChangedAt: new Date() } });
    const unit = await tx.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
    const configs = await Promise.all(['POKOK','SUKARELA'].map(type=>tx.savingConfig.findFirstOrThrow({ where: { tenantId,type } })));
    const loanConfig = await tx.loanConfig.findFirstOrThrow({ where: { tenantId } });
    return { tenantId, unitId: unit.id, configs: configs.map(x=>x.id), loanConfigId: loanConfig.id, users };
  }, { timeout: 30000 }) : await db.$transaction(async tx => {
    const { tenant, roles } = await provisionTenantInTx(tx, { name: `Koperasi Sintetis ${slug}`, slug,
      registrationNo: marker, address: 'Data sintetis khusus staging', type: 'KONVENSIONAL', firstUnit: { type: 'KSP', name: 'Simpan Pinjam Uji' } });
    const tenantId = tenant.id;
    const role = roles.find(r => r.name === 'Super Admin');
    const unit = await tx.cooperativeUnit.findFirstOrThrow({ where: { tenantId } });
    const pkg = await tx.subscriptionPackage.findUniqueOrThrow({ where: { code: 'enterprise' } });
    await tx.tenant.update({ where: { id: tenantId }, data: { packageId: pkg.id, setupStep: null } });
    await tx.tenantSubscription.create({ data: { tenantId, packageId: pkg.id, pricingVersion: catalog.version, billingCycle: 'MONTHLY',
      snapshot: buildSubscriptionSnapshot(selection, catalog, { publicOnly: false }), amountPerCycle: quote(selection, catalog, { publicOnly: false }).amountPerCycle,
      status: 'ACTIVE', startsAt: new Date(), createdVia: 'ADMIN' } });
    const account = await createStagingAccount(tx, { email: `${emailPrefix}001@example.test`, password }, true);
    const users = [];
    for (let n = 1; n <= staffCount; n++) {
      const email = `${emailPrefix}${String(n).padStart(3, '0')}@example.test`;
      const identity = n === 1 ? account : await tx.accountIdentity.create({ data: { firebaseUid: `local:${slug}-${n}`,
        localEmail: email, localPasswordHash: account.localPasswordHash, localEmailVerifiedAt: new Date(), localPasswordChangedAt: new Date() } });
      const user = await tx.user.create({ data: { tenantId, roleId: role.id, email, name: `Staf Uji ${n}`, firebaseUid: identity.firebaseUid, authProvider: 'password' } });
      users.push({ email, id: user.id });
    }
    const configs = [];
    for (const type of ['POKOK', 'SUKARELA']) configs.push(await tx.savingConfig.create({ data: { tenantId, name: `Uji ${type}`, type, rateType: 'BUNGA', rate: 0, periodUnit: 'MONTHLY' } }));
    const loanConfig = await tx.loanConfig.create({ data: { tenantId, name: 'Pinjaman Uji', type: 'KONVENSIONAL', rateType: 'BUNGA', rate: 0, maxTermMonths: 12 } });
    await generateStandardCoaInTx(tx, tenantId);
    return { tenantId, unitId: unit.id, configs: configs.map(c => c.id), loanConfigId: loanConfig.id, users };
  }, { timeout: 90000 });
  for (const id of [meta.tenantId, meta.unitId, ...meta.configs, meta.loanConfigId, meta.users[0].id]) assert.match(id, /^c[a-z0-9]{24}$/);
  const t = `'${meta.tenantId}'`, u = `'${meta.unitId}'`, actor = `'${meta.users[0].id}'`;
  const sql = [
    `INSERT INTO "Member" (id,"tenantId","memberId","accountNumber","fullName",nik,address,"birthPlace","birthDate",occupation,"createdAt","updatedAt")
     SELECT ${ident('member','n')},${t},'${numberPrefix}-'||lpad(n::text,6,'0'),'${numberPrefix}-ACC-'||lpad(n::text,6,'0'),'Anggota Sintetis '||lpad(n::text,6,'0'),
     '99${cooperative ?? '00'}0000'||lpad(n::text,8,'0'),'Alamat sintetis','Kota Uji',DATE '1990-01-01','Pengujian',now()-interval '24 months',now() FROM generate_series(1,${memberCount}) n`,
    `INSERT INTO "UnitMembership" (id,"memberId","unitId") SELECT ${ident('membership','n')},${ident('member','n')},${u} FROM generate_series(1,${memberCount}) n`,
    `INSERT INTO "Saving" (id,"tenantId","unitId","memberId","savingConfigId",balance,"createdAt","updatedAt")
     SELECT ${ident('saving','n*2+k')},${t},${u},${ident('member','n')},CASE WHEN k=0 THEN '${meta.configs[0]}' ELSE '${meta.configs[1]}' END,
     CASE WHEN k=0 THEN 100000 ELSE 240000 END,now()-interval '24 months',now() FROM generate_series(1,${memberCount}) n CROSS JOIN generate_series(0,1) k`,
    `INSERT INTO "SavingTransaction" (id,"savingId","tenantId",type,amount,note,"createdBy","createdAt")
     SELECT ${ident('savingtxn','n*25+k')},${ident('saving','n*2+CASE WHEN k=0 THEN 0 ELSE 1 END')},${t},'DEPOSIT',CASE WHEN k=0 THEN 100000 ELSE 10000 END,
     'SYNTHETIC-HISTORY',${actor},date_trunc('month',now())-make_interval(months=>CASE WHEN k=0 THEN 24 ELSE 24-k END)
     FROM generate_series(1,${memberCount}) n CROSS JOIN generate_series(0,24) k`,
    `INSERT INTO "Loan" (id,"tenantId","unitId","memberId","loanConfigId","principalAmount","totalAmount","termMonths","monthlyPayment","remainingAmount",status,"disbursedAt","createdAt","updatedAt")
     SELECT ${ident('loan','n')},${t},${u},${ident('member','n')},'${meta.loanConfigId}',1200000,1200000,12,100000,600000,'ACTIVE',date_trunc('month',now())-interval '6 months',date_trunc('month',now())-interval '6 months',now() FROM generate_series(1,${borrowers}) n`,
    `INSERT INTO "LoanInstallment" (id,"tenantId","loanId",seq,"dueDate","principalDue","interestDue","principalPaid","interestPaid",status,"paidOffAt")
     SELECT ${ident('installment','n*12+k')},${t},${ident('loan','n')},k,date_trunc('month',now())+make_interval(months=>k-6),100000,0,CASE WHEN k<=6 THEN 100000 ELSE 0 END,0,
     CASE WHEN k<=6 THEN 'PAID'::"InstallmentStatus" ELSE 'UNPAID'::"InstallmentStatus" END,CASE WHEN k<=6 THEN date_trunc('month',now())+make_interval(months=>k-6) ELSE NULL END
     FROM generate_series(1,${borrowers}) n CROSS JOIN generate_series(1,12) k`,
    `INSERT INTO "LoanPayment" (id,"loanId","tenantId",amount,penalty,"paidAt","dueDate",note,"createdBy","createdAt")
     SELECT ${ident('payment','n*12+k')},${ident('loan','n')},${t},100000,0,date_trunc('month',now())+make_interval(months=>k-6),date_trunc('month',now())+make_interval(months=>k-6),'SYNTHETIC-HISTORY',${actor},date_trunc('month',now())+make_interval(months=>k-6)
     FROM generate_series(1,${borrowers}) n CROSS JOIN generate_series(1,6) k`,
    `INSERT INTO "LoanPaymentAllocation" (id,"paymentId","installmentId",principal,interest) SELECT ${ident('allocation','n*12+k')},${ident('payment','n*12+k')},${ident('installment','n*12+k')},100000,0 FROM generate_series(1,${borrowers}) n CROSS JOIN generate_series(1,6) k`,
    `INSERT INTO "JournalEntry" (id,"tenantId","unitId","entryDate","sourceType","sourceId",description,"entryNo")
     SELECT 'c'||substr(md5('lt8k-journal-'||src.id),1,24),${t},${u},src.dt,src.kind::"JournalSourceType",src.id,'SYNTHETIC-HISTORY',row_number() OVER(ORDER BY src.dt,src.id)
     FROM (SELECT id,"createdAt" dt,'SAVING_TRANSACTION' kind FROM "SavingTransaction" WHERE "tenantId"=${t}
       UNION ALL SELECT id,"disbursedAt",'LOAN_DISBURSEMENT' FROM "Loan" WHERE "tenantId"=${t}
       UNION ALL SELECT id,"paidAt",'LOAN_PAYMENT' FROM "LoanPayment" WHERE "tenantId"=${t}) src`,
    `INSERT INTO "JournalLine" (id,"journalEntryId","tenantId","accountId",debit,credit)
     SELECT 'c'||substr(md5('lt8k-line-'||e.id||side.n),1,24),e.id,${t},CASE WHEN side.n=0 THEN mapping."debitAccountId" ELSE mapping."creditAccountId" END,
     CASE WHEN side.n=0 THEN coalesce(st.amount,lp.amount,l."principalAmount") ELSE 0 END,CASE WHEN side.n=1 THEN coalesce(st.amount,lp.amount,l."principalAmount") ELSE 0 END
     FROM "JournalEntry" e
     LEFT JOIN "SavingTransaction" st ON e."sourceType"='SAVING_TRANSACTION' AND st.id=e."sourceId"
     LEFT JOIN "Saving" s ON s.id=st."savingId"
     LEFT JOIN "LoanPayment" lp ON e."sourceType"='LOAN_PAYMENT' AND lp.id=e."sourceId"
     LEFT JOIN "Loan" l ON l.id=CASE WHEN e."sourceType"='LOAN_DISBURSEMENT' THEN e."sourceId" ELSE lp."loanId" END
     JOIN "AccountMapping" mapping ON mapping."tenantId"=${t} AND mapping."sourceId"=CASE WHEN st.id IS NOT NULL THEN s."savingConfigId" ELSE l."loanConfigId" END
       AND mapping."transactionKind"=CASE WHEN st.id IS NOT NULL THEN 'DEPOSIT'::"MappingTransactionKind" WHEN lp.id IS NOT NULL THEN 'PAYMENT_PRINCIPAL'::"MappingTransactionKind" ELSE 'DISBURSEMENT'::"MappingTransactionKind" END
     CROSS JOIN (VALUES(0),(1)) side(n) WHERE e."tenantId"=${t}`,
    `UPDATE "Tenant" SET "journalSeq"=(SELECT count(*) FROM "JournalEntry" WHERE "tenantId"=${t}) WHERE id=${t}`
  ];
  await db.$transaction(async tx => { for (const statement of sql) await tx.$executeRawUnsafe(statement); }, { timeout: 240000 });
  const members = await db.member.findMany({ where: { tenantId: meta.tenantId }, take: 1000, select: { id: true } });
  const savings = await db.saving.findMany({ where: { tenantId: meta.tenantId, savingConfigId: meta.configs[1] }, take: 1000, select: { id: true } });
  const loans = await db.loan.findMany({ where: { tenantId: meta.tenantId }, take: 1000, select: { id: true } });
  console.log(JSON.stringify({ ...meta, slug, password, members: members.map(x=>x.id), savings: savings.map(x=>x.id), loans: loans.map(x=>x.id) }));
} finally { await db.$disconnect(); }
