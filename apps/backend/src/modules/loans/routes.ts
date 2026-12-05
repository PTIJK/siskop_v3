import { approvalProof } from "../auth/fresh-verification.js";
import { Router, type Request, type Response, type NextFunction } from "express";
import { authClaims, requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import { z } from "zod";
import { conflict } from "../../lib/errors.js";
import { assertUnitAccess, getEffectiveUnitIds, resolveReadableUnitId } from "../../lib/unit-access.js";
import {
  approveFinancialRequest, loadFinancialApproval, loanApprovalScope,
  pendingFinancialApprovals, requestFinancialApproval, verifyFinancialActor
} from "../financial-approval/service.js";
import { resolveUnitId } from "../../lib/units.js";
import { loanDisbursementReadiness, requireLoanDisbursementReadiness } from "./disbursement-readiness.js";
import { requireParam } from "../../lib/http.js";
import {
  bmppHeadroomQuerySchema,
  createLoanConfigSchema,
  createLoanSchema,
  listLoansQuerySchema,
  loanPaymentSchema,
  previewScheduleSchema,
  updateLoanConfigSchema
} from "./schema.js";
import {
  createLoan,
  createLoanConfig,
  getBmppHeadroom,
  getLoanById,
  getLoanSchedule,
  getOverdueLoans,
  listLoanConfigs,
  listLoans,
  previewSchedule,
  recordLoanPayment,
  updateLoanConfig
} from "./service.js";

/** Forwards rejected promises to the error handler; Express 4 will not. */
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}

export function loansRoutes(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get(
    "/configs",
    requirePermission("loans", "read"),
    handle(async (req, res) => {
      const data = await listLoanConfigs(authClaims(req).tenantId);
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.post(
    "/configs",
    requirePermission("config", "update"),
    handle(async (req, res) => {
      const data = createLoanConfigSchema.parse(req.body);
      const config = await createLoanConfig(authClaims(req).tenantId, data);
      res.status(201).json({ success: true, data: config, meta: res.locals.meta });
    })
  );

  router.put(
    "/configs/:id",
    requirePermission("config", "update"),
    handle(async (req, res) => {
      const data = updateLoanConfigSchema.parse(req.body);
      const config = await updateLoanConfig(authClaims(req).tenantId, requireParam(req, "id"), data);
      res.json({ success: true, data: config, meta: res.locals.meta });
    })
  );

  router.post(
    "/configs/preview-schedule",
    requirePermission("loans", "create"),
    handle(async (req, res) => {
      const data = previewScheduleSchema.parse(req.body);
      const result = await previewSchedule(authClaims(req).tenantId, data);
      res.json({ success: true, data: result, meta: res.locals.meta });
    })
  );

  // /overdue MUST be registered before /:id to avoid the route conflict.
  router.get(
    "/overdue",
    requirePermission("loans", "read"),
    handle(async (req, res) => {
      const loans = await getOverdueLoans(authClaims(req).tenantId);
      res.json({ success: true, data: loans, meta: res.locals.meta });
    })
  );

  router.get(
    "/",
    requirePermission("loans", "read"),
    handle(async (req, res) => {
      const { unitId, ...query } = listLoansQuerySchema.extend({ unitId: z.string().cuid().optional() }).parse(req.query);
      const { tenantId, userId } = authClaims(req);
      const readableUnitId = unitId ? await resolveReadableUnitId(tenantId, userId, unitId) : undefined;
      const result = await listLoans(tenantId, query, readableUnitId);
      res.json({
        success: true,
        data: result.items,
        meta: { ...res.locals.meta, ...result.meta }
      });
    })
  );

  router.get("/disbursement-readiness", requirePermission("loans", "create"), handle(async (req, res) => {
    const auth = authClaims(req);
    const { unitId } = z.object({ unitId: z.string().cuid() }).parse(req.query);
    await resolveUnitId(auth.tenantId, unitId);
    await assertUnitAccess(auth.userId, auth.tenantId, unitId);
    const data = await loanDisbursementReadiness(auth.tenantId, unitId);
    res.json({ success: true, data, meta: res.locals.meta });
  }));

  router.get("/approvals", requirePermission("loans", "create"), handle(async (req, res) => {
    const auth = authClaims(req);
    const units = await getEffectiveUnitIds(auth.userId, auth.tenantId);
    const data = await pendingFinancialApprovals(loanApprovalScope(auth.tenantId), "LOAN_DISBURSEMENT", auth.userId, undefined, units);
    res.json({ success: true, data, meta: res.locals.meta });
  }));

  router.post("/approvals/:id/approve", requirePermission("loans", "create"), requirePermission("loans", "update"), handle(async (req, res) => {
    const auth = authClaims(req);
    const scope = loanApprovalScope(auth.tenantId);
    const kind = "LOAN_DISBURSEMENT";
    const actor = await verifyFinancialActor(auth, approvalProof.parse(req.body).idToken, kind, true);
    const row = await loadFinancialApproval(scope, kind, requireParam(req, "id"), actor);
    await resolveUnitId(auth.tenantId, row.targetId);
    await assertUnitAccess(actor.id, auth.tenantId, row.targetId);
    await requireLoanDisbursementReadiness(auth.tenantId, row.targetId);
    const { loan, fingerprint } = z.object({ loan: createLoanSchema, fingerprint: z.string() }).parse(row.payload);
    const data = await createLoan(auth.tenantId, loan, actor.id, {
      approve: async (tx, prepared) => {
        if (prepared.fingerprint !== fingerprint || prepared.unitId !== row.targetId)
          throw conflict("Rincian atau kondisi pinjaman berubah. Ajukan permintaan baru.");
        await approveFinancialRequest(tx, scope, kind, row.id, actor);
      }
    });
    if (!("id" in data)) throw conflict("Kondisi pinjaman berubah. Ajukan permintaan baru.");
    res.status(201).json({ success: true, data, meta: res.locals.meta });
  }));

  router.post(
    "/",
    requirePermission("loans", "create"),
    handle(async (req, res) => {
      const auth = authClaims(req);
      const data = createLoanSchema.parse(req.body);
      data.unitId = await resolveUnitId(auth.tenantId, data.unitId);
      await assertUnitAccess(auth.userId, auth.tenantId, data.unitId);
      const { approvalRequired: enabled } = await requireLoanDisbursementReadiness(auth.tenantId, data.unitId);
      if (enabled) data.disbursedAt ??= new Date().toISOString().slice(0, 10);
      const actor = enabled ? await verifyFinancialActor(auth, req.body?.idToken, "LOAN_DISBURSEMENT") : null;
      const result = await createLoan(auth.tenantId, data, auth.userId, actor ? {
        request: async (tx, prepared) => {
          return requestFinancialApproval(tx, loanApprovalScope(auth.tenantId), "LOAN_DISBURSEMENT", prepared.unitId,
            actor, { loan: { ...data, unitId: prepared.unitId, principalAmount: data.principalAmount.toString() }, fingerprint: prepared.fingerprint }, prepared.summary);
        }
      } : undefined);
      const status = "approvalId" in result ? 202 : "hasExistingLoan" in result || "bmppExceeded" in result ? 200 : 201;
      res.status(status).json({ success: true, data: result, meta: res.locals.meta });
    })
  );

  router.get(
    "/bmpp-headroom",
    requirePermission("loans", "read"),
    handle(async (req, res) => {
      const query = bmppHeadroomQuerySchema.parse(req.query);
      const data = await getBmppHeadroom(authClaims(req).tenantId, query);
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.get(
    "/:id",
    requirePermission("loans", "read"),
    handle(async (req, res) => {
      const loan = await getLoanById(authClaims(req).tenantId, requireParam(req, "id"));
      res.json({ success: true, data: loan, meta: res.locals.meta });
    })
  );

  router.get(
    "/:id/schedule",
    requirePermission("loans", "read"),
    handle(async (req, res) => {
      const schedule = await getLoanSchedule(authClaims(req).tenantId, requireParam(req, "id"));
      res.json({ success: true, data: schedule, meta: res.locals.meta });
    })
  );

  router.post(
    "/:id/pay",
    requirePermission("loans", "update"),
    handle(async (req, res) => {
      const data = loanPaymentSchema.parse(req.body);
      const auth = authClaims(req);
      const result = await recordLoanPayment(auth.tenantId, requireParam(req, "id"), data, auth.userId);
      res.json({ success: true, data: result, meta: res.locals.meta });
    })
  );

  return router;
}
