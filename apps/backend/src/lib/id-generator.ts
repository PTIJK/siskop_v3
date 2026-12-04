import { Prisma } from "@prisma/client";
import { db, type TxClient } from "./db.js";
import { ErrorCode } from "@siskop/types";
import { AppError, conflict } from "./errors.js";

export async function lockMemberNumbering(tx: TxClient, tenantId: string): Promise<void> {
  // Serialize numbering writers without blocking foreign keys such as AuditLog.
  await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR NO KEY UPDATE`;
}

/** Reserve a contiguous range in the tenant transaction. Old member IDs never change. */
export async function generateMemberIds(
  tenantId: string, tenantSlug: string, tx: TxClient, count: number, date = new Date()
): Promise<string[]> {
  if (!Number.isSafeInteger(count) || count < 0 || count > 9999) throw conflict("Kapasitas ID anggota periode ini habis");
  if (count === 0) return [];
  await lockMemberNumbering(tx, tenantId);
  const month = date.toISOString().slice(0, 7).replace("-", "");
  const prefix = `KOP-${tenantSlug.toUpperCase()}-${month}-`;
  const rows = await tx.$queryRaw<{ lastSeq: number }[]>`
    INSERT INTO "TenantMemberIdCounter" ("tenantId", prefix, "lastSeq")
    SELECT ${tenantId}, ${prefix}, COALESCE(MAX(CASE WHEN suffix ~ '^[0-9]{1,4}$' THEN suffix::integer END), 0)
    FROM (SELECT substr("memberId", length(${prefix}) + 1) AS suffix
          FROM "Member" WHERE "tenantId" = ${tenantId} AND starts_with("memberId", ${prefix})) existing
    ON CONFLICT ("tenantId", prefix) DO NOTHING RETURNING "lastSeq"
  `;
  if (rows[0]?.lastSeq === 9999) throw conflict("Kapasitas ID anggota periode ini habis");
  const allocated = await tx.$queryRaw<{ lastSeq: number }[]>`
    UPDATE "TenantMemberIdCounter" SET "lastSeq" = "lastSeq" + ${count}::integer
    WHERE "tenantId" = ${tenantId} AND prefix = ${prefix} AND "lastSeq" <= 9999 - ${count}::integer
    RETURNING "lastSeq"
  `;
  if (!allocated[0]) throw conflict("Kapasitas ID anggota periode ini habis");
  const end = allocated[0].lastSeq;
  return Array.from({ length: count }, (_, index) => prefix + String(end - count + 1 + index).padStart(4, "0"));
}

export async function generateMemberId(tenantId: string, slug: string, tx: TxClient): Promise<string> {
  const [id] = await generateMemberIds(tenantId, slug, tx, 1);
  return id!;
}

export async function withNumberingRetry<T>(work: (tx: TxClient) => Promise<T>, isolationLevel?: Prisma.TransactionIsolationLevel): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(work, { maxWait: 20_000, timeout: 30_000, isolationLevel });
    } catch (error) {
      const retry = error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2034" || ["40001", "40P01"].includes(String(error.meta?.code)));
      if (!retry) throw error;
      if (attempt >= 2) throw new AppError(ErrorCode.NUMBERING_UNAVAILABLE, "Penomoran sedang sibuk. Coba lagi.");
      await new Promise(resolve => setTimeout(resolve, 10 * (attempt + 1) + Math.random() * 20));
    }
  }
}
