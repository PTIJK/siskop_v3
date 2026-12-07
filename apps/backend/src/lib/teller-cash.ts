import { Prisma } from "@prisma/client";
import type { TxClient } from "./db.js";
import { assertUnitAccess } from "./unit-access.js";
import { conflict, validationError } from "./errors.js";

const MAX_CASH = new Prisma.Decimal("9999999999999.99");

/** In the same transaction as the source payment and its journal. */
export async function applyTellerCash(
  tx: TxClient, tenantId: string, tellerId: string, unitId: string, delta: Prisma.Decimal
): Promise<string> {
  if (delta.decimalPlaces() > 2) throw validationError("Nominal tunai maksimal dua desimal");
  // Reuse the transaction connection when the pool is occupied by concurrent payments.
  await assertUnitAccess(tellerId, tenantId, unitId, tx);
  // Reject excess withdrawals and overflow while holding the same row lock as closing.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "TellerCashSession"
    SET "expectedAmount" = "expectedAmount" + ${delta}
    WHERE "tenantId" = ${tenantId} AND "tellerId" = ${tellerId} AND "unitId" = ${unitId}
      AND "closedAt" IS NULL AND "expectedAmount" + ${delta} BETWEEN 0 AND ${MAX_CASH}
    RETURNING id
  `;
  if (!rows[0]) throw conflict("Buka sesi kas di unit ini dan pastikan saldo kas mencukupi serta dalam batas pencatatan.");
  return rows[0].id;
}
