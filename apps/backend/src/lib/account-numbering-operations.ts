import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { type TxClient } from "./db.js";
import { conflict } from "./errors.js";
import { lockMemberNumbering, withNumberingRetry } from "./id-generator.js";

/** Hash identifiers and financial rows in PostgreSQL, without converting Decimal to JS numbers. */
async function financialFingerprint(tx: TxClient, tenantId: string) {
  const [row] = await tx.$queryRaw<{ digest: string }[]>`
    SELECT md5(concat_ws(':',
      (SELECT string_agg(md5((to_jsonb(m) - 'accountNumber' - 'canonicalAccountNumber' - 'updatedAt')::text), '' ORDER BY id)
        FROM "Member" m WHERE "tenantId" = ${tenantId}),
      (SELECT string_agg(md5(row_to_json(u)::text), '' ORDER BY u.id)
        FROM "UnitMembership" u JOIN "Member" m ON m.id = u."memberId" WHERE m."tenantId" = ${tenantId}),
      (SELECT string_agg(md5(row_to_json(s)::text), '' ORDER BY id) FROM "Saving" s WHERE "tenantId" = ${tenantId}),
      (SELECT string_agg(md5(row_to_json(r)::text), '' ORDER BY id) FROM "SavingTransaction" r WHERE "tenantId" = ${tenantId}),
      (SELECT string_agg(md5(row_to_json(l)::text), '' ORDER BY id) FROM "Loan" l WHERE "tenantId" = ${tenantId}),
      (SELECT string_agg(md5(row_to_json(r)::text), '' ORDER BY id) FROM "LoanPayment" r WHERE "tenantId" = ${tenantId}),
      (SELECT string_agg(md5(row_to_json(r)::text), '' ORDER BY id) FROM "LoanInstallment" r WHERE "tenantId" = ${tenantId}),
      (SELECT string_agg(md5(row_to_json(j)::text), '' ORDER BY id) FROM "JournalLine" j WHERE "tenantId" = ${tenantId}),
      (SELECT string_agg(md5(row_to_json(j)::text), '' ORDER BY id) FROM "JournalEntry" j WHERE "tenantId" = ${tenantId})
    )) AS digest
  `;
  return row!.digest;
}

export async function numberingReport(tx: TxClient, tenantId: string) {
  const [report] = await tx.$queryRaw<{
    total: number; numbered: number; inactive: number; conflicts: number; code: string | null;
    lastSeq: number; codeCount: number; legacyAliases: number; collisions: number; fingerprint: string;
  }[]>`
    SELECT count(m.id)::int AS total, count(m."canonicalAccountNumber")::int AS numbered,
      count(*) FILTER (WHERE m."isActive" = false)::int AS inactive,
      count(*) FILTER (WHERE
        (m."canonicalAccountNumber" IS NOT NULL AND (r.number IS NULL OR v.value IS NULL OR c.code IS NULL OR r.sequence > c."lastMemberSeq"))
        OR p.value IS NULL)::int AS conflicts,
      (SELECT code FROM "CooperativeNumberRegistry" WHERE "tenantId" = ${tenantId}) AS code,
      COALESCE((SELECT "lastMemberSeq" FROM "CooperativeNumberRegistry" WHERE "tenantId" = ${tenantId}),0) AS "lastSeq",
      (SELECT "lastCode" FROM "CooperativeCodeCounter" WHERE id=1) AS "codeCount",
      (SELECT count(*)::int FROM "MemberAccountAlias" WHERE "tenantIdSnapshot" = ${tenantId}) AS "legacyAliases",
      (SELECT count(*)::int FROM "AccountIdentifierReservation" x JOIN "CooperativeNumberRegistry" k
        ON k."tenantId" = ${tenantId}
        WHERE x.kind='LEGACY' AND x.value ~ '^[0-9]{10}$'
          AND left(x.value,3)=k.code AND right(x.value,7) > lpad(k."lastMemberSeq"::text,7,'0')) AS collisions,
      COALESCE(md5(string_agg(md5(m.id || ':' || m."accountNumber" || ':' || COALESCE(m."canonicalAccountNumber", '')), '' ORDER BY m.id)),md5('')) AS fingerprint
    FROM "Member" m
    LEFT JOIN "AccountIdentifierReservation" p ON p.value=m."accountNumber" AND p."memberIdSnapshot"=m.id AND p."tenantIdSnapshot"=m."tenantId"
    LEFT JOIN "MemberNumberRegistry" r ON r.number=m."canonicalAccountNumber" AND r."memberPk"=m.id AND r."tenantIdSnapshot"=m."tenantId"
    LEFT JOIN "AccountIdentifierReservation" v ON v.value=r.number AND v."memberIdSnapshot"=m.id AND v."tenantIdSnapshot"=m."tenantId" AND v.kind='V1'
    LEFT JOIN "CooperativeNumberRegistry" c ON c.code=r."cooperativeCode" AND c."tenantId"=m."tenantId"
    WHERE m."tenantId" = ${tenantId}
  `;
  const digest = await financialFingerprint(tx, tenantId);
  const utilization = (value: number, capacity: number) =>
    [95, 90, 80].find(threshold => value * 100 >= threshold * capacity) ?? null;
  return {
    ...report!, financialFingerprint: digest,
    planHash: createHash("sha256").update(JSON.stringify({ ...report, digest })).digest("hex"),
    capacityAlert: { cooperatives: utilization(report!.codeCount, 999), members: utilization(report!.lastSeq, 9999999) }
  };
}

export async function enrollNumbering(tx: TxClient, tenantId: string) {
  const [row] = await tx.$queryRaw<{ code: string }[]>`SELECT enroll_cooperative_numbering(${tenantId}) AS code`;
  await tx.tenant.update({ where: { id: tenantId }, data: { numberingAllocatorEnabled: true } });
  return row!.code;
}

export async function startNumberingRun(tenantId: string, planHash: string, actor: string) {
  return withNumberingRetry(async tx => {
    await lockMemberNumbering(tx, tenantId);
    const report = await numberingReport(tx, tenantId);
    if (!report.code || report.conflicts || report.planHash !== planHash) throw conflict("Rencana penomoran berubah atau belum siap");
    const id = randomUUID();
    await tx.$executeRaw`
      INSERT INTO "NumberingRun"(id,"tenantIdSnapshot",mode,"planHash",actor,state)
      VALUES (${id},${tenantId},'BACKFILL',${planHash},${actor},'RUNNING')
    `;
    return id;
  }, Prisma.TransactionIsolationLevel.RepeatableRead);
}

export async function backfillNumberingBatch(tenantId: string, runId: string, limit = 500) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new RangeError("Invalid batch size");
  return withNumberingRetry(async tx => {
    await lockMemberNumbering(tx, tenantId);
    const [run] = await tx.$queryRaw<{ state: string }[]>`
      SELECT state FROM "NumberingRun" WHERE id=${runId} AND "tenantIdSnapshot"=${tenantId}
    `;
    if (!run) throw conflict("Run penomoran tidak ditemukan");
    if (run.state === "DONE") return 0;
    const before = await financialFingerprint(tx, tenantId);
    const pending = await tx.$queryRaw<{ id: string; accountNumber: string }[]>`
      SELECT id,"accountNumber" FROM "Member" WHERE "tenantId"=${tenantId} AND "canonicalAccountNumber" IS NULL
      ORDER BY "createdAt",id LIMIT ${limit} FOR UPDATE
    `;
    for (const row of pending) {
      const [allocated] = await tx.$queryRaw<{ number: string }[]>`
        SELECT allocate_number_for_member(${tenantId},${row.id}) AS number
      `;
      await tx.member.update({ where: { id: row.id, tenantId }, data: { canonicalAccountNumber: allocated!.number } });
      await tx.$executeRaw`INSERT INTO "NumberingRunItem" VALUES (${runId},${row.id},${row.accountNumber},${allocated!.number})`;
    }
    if (await financialFingerprint(tx, tenantId) !== before) throw conflict("Rekonsiliasi keuangan gagal");
    await tx.$executeRaw`
      UPDATE "NumberingRun" SET "processed"="processed"+${pending.length}::integer,
        state=CASE WHEN ${pending.length}::integer = 0 THEN 'DONE' ELSE 'RUNNING' END,
        "finishedAt"=CASE WHEN ${pending.length}::integer = 0 THEN CURRENT_TIMESTAMP ELSE NULL END
      WHERE id=${runId}
    `;
    return pending.length;
  }, Prisma.TransactionIsolationLevel.RepeatableRead);
}

export async function setNumberingDisplay(tenantId: string, canonical: boolean) {
  return withNumberingRetry(async tx => {
    await lockMemberNumbering(tx, tenantId);
    const before = await numberingReport(tx, tenantId);
    if (before.conflicts || (canonical && (!before.code || before.total !== before.numbered))) {
      throw conflict("Penomoran belum lolos rekonsiliasi");
    }
    if (canonical) await tx.$executeRaw`
      UPDATE "Member" SET "accountNumber"="canonicalAccountNumber"
      WHERE "tenantId"=${tenantId} AND "accountNumber" IS DISTINCT FROM "canonicalAccountNumber"
    `;
    else await tx.$executeRaw`
      UPDATE "Member" m SET "accountNumber"=a.value FROM "MemberAccountAlias" a
      WHERE m."tenantId"=${tenantId} AND a."tenantIdSnapshot"=${tenantId} AND a."memberPk"=m.id
        AND m."accountNumber" IS DISTINCT FROM a.value
    `;
    await tx.tenant.update({ where: { id: tenantId }, data: { canonicalAccountDisplay: canonical } });
    const after = await numberingReport(tx, tenantId);
    if (after.conflicts || after.financialFingerprint !== before.financialFingerprint) throw conflict("Rekonsiliasi gagal");
    return after;
  }, Prisma.TransactionIsolationLevel.RepeatableRead);
}
