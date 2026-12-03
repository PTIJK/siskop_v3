import type { Prisma } from "@prisma/client";
import { ErrorCode } from "@siskop/types";
import type { TxClient } from "./db.js";
import { AppError } from "./errors.js";

export async function addCollectorCash(
  tx: TxClient, tenantId: string, batchId: string, collectorId: string, amount: number | Prisma.Decimal
): Promise<void> {
  const updated = await tx.collectionBatch.updateMany({
    where: { id: batchId, tenantId, collectorId, status: "OPEN" },
    data: { expectedTotal: { increment: amount } }
  });
  if (updated.count !== 1) {
    throw new AppError(ErrorCode.BATCH_NOT_OPEN, "Batch setoran hari ini sudah diserahkan/diverifikasi");
  }
}
