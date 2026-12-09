import { db } from "../src/lib/db.js";
import { runWithRequestContext } from "../src/lib/request-context.js";
import { approveRegistration } from "../src/modules/platform/registration-decision.js";

/** Approves a tenant's registration without going through HTTP, for tests about what follows approval. */
export async function approveFor(tenantId: string): Promise<void> {
  const { id } = await db.registrationApplication.findUniqueOrThrow({ where: { tenantId } });
  await runWithRequestContext(
    { tenantId, actorUserId: "test-platform-admin", requestId: "test", ip: null, userAgent: null },
    () => approveRegistration(id, "test-platform-admin")
  );
}
