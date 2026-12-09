import { db, type TxClient } from "../../lib/db.js";

/** True while a self-registration still waits for a platform admin's decision. */
export async function awaitingApproval(tenantId: string, tx: TxClient | typeof db = db): Promise<boolean> {
  const application = await tx.registrationApplication.findUnique({ where: { tenantId }, select: { status: true } });
  return application?.status === "PENDING";
}
