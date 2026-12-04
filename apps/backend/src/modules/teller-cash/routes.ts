import { Prisma } from "@prisma/client";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../../lib/db.js";
import { conflict, notFound } from "../../lib/errors.js";
import { requireParam } from "../../lib/http.js";
import { moneySchema } from "../../lib/money.js";
import { assertUnitAccess, resolveReadableUnitId } from "../../lib/unit-access.js";
import { resolveUnitId } from "../../lib/units.js";
import { authClaims, requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import { recordAudit } from "../audit-log/service.js";

const unitQuery = z.object({ unitId: z.string().min(1) });
const opening = unitQuery.extend({ amount: moneySchema("Saldo awal") });
const closing = z.object({ amount: moneySchema("Uang fisik") });

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: (error?: unknown) => void) => fn(req, res).catch(next);
}

export function tellerCashRoutes(): Router {
  const router = Router();
  router.use(requireAuth, requirePermission("savings", "create"));

  router.get("/", handle(async (req, res) => {
    const { tenantId, userId: tellerId } = authClaims(req);
    const { unitId } = unitQuery.parse(req.query);
    await resolveReadableUnitId(tenantId, tellerId, unitId);
    const where = { tenantId, tellerId, unitId };
    const [active, history] = await Promise.all([
      db.tellerCashSession.findFirst({ where: { ...where, closedAt: null } }),
      db.tellerCashSession.findMany({ where: { ...where, closedAt: { not: null } }, orderBy: { closedAt: "desc" }, take: 10 })
    ]);
    res.json({ success: true, data: { active, history }, meta: res.locals.meta });
  }));

  router.post("/", handle(async (req, res) => {
    const { tenantId, userId: tellerId } = authClaims(req);
    const { unitId, amount } = opening.parse(req.body);
    await resolveUnitId(tenantId, unitId);
    await assertUnitAccess(tellerId, tenantId, unitId);
    try {
      const data = await db.$transaction(async tx => {
        const session = await tx.tellerCashSession.create({
          data: { tenantId, unitId, tellerId, openingAmount: amount, expectedAmount: amount }
        });
        await recordAudit(tx, {
          action: "tellerCash.open", entityType: "TellerCashSession", entityId: session.id,
          after: { unitId, openingAmount: amount }
        });
        return session;
      });
      res.status(201).json({ success: true, data, meta: res.locals.meta });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw conflict("Masih ada sesi kas terbuka di unit ini");
      }
      throw error;
    }
  }));

  router.post("/:id/close", handle(async (req, res) => {
    const { tenantId, userId: tellerId } = authClaims(req);
    const id = requireParam(req, "id");
    const { amount: countedAmount } = closing.parse(req.body);
    const data = await db.$transaction(async tx => {
      const where = { tenantId, tellerId, id };
      const rows = await tx.$queryRaw<{ expectedAmount: Prisma.Decimal; closedAt: Date | null }[]>`
        SELECT "expectedAmount", "closedAt" FROM "TellerCashSession"
        WHERE id = ${id} AND "tenantId" = ${tenantId} AND "tellerId" = ${tellerId}
        FOR UPDATE
      `;
      const session = rows[0];
      if (!session) throw notFound("Sesi kas tidak ditemukan");
      if (session.closedAt) throw conflict("Sesi kas sudah ditutup");
      const variance = countedAmount.sub(session.expectedAmount);
      const closed = await tx.tellerCashSession.update({ where, data: { closedAt: new Date(), countedAmount, variance } });
      await recordAudit(tx, {
        action: "tellerCash.close", entityType: "TellerCashSession", entityId: id,
        after: { countedAmount, expectedAmount: session.expectedAmount, variance }
      });
      return closed;
    });
    res.json({ success: true, data, meta: res.locals.meta });
  }));
  return router;
}
