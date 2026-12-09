import { Router } from "express";
import { z } from "zod";
import { db } from "../../lib/db.js";
import { conflict, forbidden, notFound } from "../../lib/errors.js";
import { payoutAccountSchema } from "./schema.js";
import {
  approveFinancialRequest, approvalProof, financialApprovalEnabled, loadFinancialApproval, pendingFinancialApprovals,
  platformApprovalScope, requestFinancialApproval, verifyFinancialActor
} from "../financial-approval/service.js";
import { requireParam } from "../../lib/http.js";
import { handle, limiter, publicJsonGuard } from "../../lib/public-guards.js";
import { authClaims } from "../../middleware/auth.js";
import {
  assignTenantReferral,
  createPartner,
  partnerBankAccount,
  getReferralSettings,
  updatePartner,
  updateReferralSettings,
  updateTenantReferral,
  voidCommission
} from "./admin-service.js";
import { cancelPayout, createPayout, listPayouts, markPayoutPaid, partnerStatementCsv } from "./payout-service.js";
import { applyAsPartner, approvePartner, getPartner, listPartners, rejectPartner } from "./service.js";
import {
  createMarketingAsset,
  deleteMarketingAsset,
  listAllMarketingAssets,
  listPartnerMarketingAssets,
  loginPartner,
  logoutPartner,
  partnerDashboard,
  registerPartnerReferral,
  reorderMarketingAssets
} from "./portal.js";

/** Public partner application, mounted at /api/partners. Same guards as onboarding register. */
export function partnerPublicRoutes(): Router {
  const router = Router();
  router.use(...publicJsonGuard());
  router.use(["/login", "/logout", "/me", "/referrals", "/marketing-assets"], (req, _res, next) => {
    next(req.workspace ? forbidden("Gunakan situs pusat untuk portal mitra.") : undefined);
  });
  router.post("/login", limiter(10, 15 * 60_000), handle(async (req, res) => {
    const { idToken } = z.object({ idToken: z.string().min(1).max(10000) }).strict().parse(req.body);
    await loginPartner(idToken, res);
    res.json({ success: true, data: { signedIn: true }, meta: res.locals.meta });
  }));
  router.post("/logout", handle(async (_req, res) => {
    logoutPartner(res);
    res.json({ success: true, data: { signedOut: true }, meta: res.locals.meta });
  }));
  router.get("/me", limiter(60), handle(async (req, res) => {
    res.json({ success: true, data: await partnerDashboard(req), meta: res.locals.meta });
  }));
  router.post("/referrals", limiter(20, 15 * 60_000), handle(async (req, res) => {
    res.status(201).json({ success: true, data: await registerPartnerReferral(req, req.body), meta: res.locals.meta });
  }));
  router.get("/marketing-assets", limiter(60), handle(async (req, res) => {
    res.json({ success: true, data: await listPartnerMarketingAssets(req), meta: res.locals.meta });
  }));
  router.post(
    "/apply",
    limiter(5, 15 * 60_000),
    handle(async (req, res) => {
      res.status(201).json({ success: true, data: await applyAsPartner(req.body), meta: res.locals.meta });
    })
  );
  return router;
}

/** Platform admin review of partners, mounted under /api/platform/partners (which already requires a platform admin). */
export function partnerAdminRoutes(): Router {
  const router = Router();
  router.get(
    "/marketing-assets",
    handle(async (_req, res) => {
      res.json({ success: true, data: await listAllMarketingAssets(), meta: res.locals.meta });
    })
  );
  router.post(
    "/marketing-assets",
    handle(async (req, res) => {
      res.status(201).json({ success: true, data: await createMarketingAsset(req.body), meta: res.locals.meta });
    })
  );
  router.put(
    "/marketing-assets/reorder",
    handle(async (req, res) => {
      res.json({ success: true, data: await reorderMarketingAssets(req.body), meta: res.locals.meta });
    })
  );
  router.delete(
    "/marketing-assets/:assetId",
    handle(async (req, res) => {
      res.json({ success: true, data: await deleteMarketingAsset(requireParam(req, "assetId")), meta: res.locals.meta });
    })
  );
  router.get(
    "/",
    handle(async (req, res) => {
      res.json({ success: true, data: await listPartners(req.query), meta: res.locals.meta });
    })
  );
  router.post(
    "/",
    handle(async (req, res) => {
      res.status(201).json({ success: true, data: await createPartner(authClaims(req).userId, req.body), meta: res.locals.meta });
    })
  );
  const payoutKind = "PARTNER_PAYOUT_ACCOUNT";
  const bankRequest = z.object({ account: payoutAccountSchema, idToken: z.string().min(1).max(10000) });
  router.get("/:id/payout-account-approvals", handle(async (req, res) => {
    const data = await pendingFinancialApprovals(platformApprovalScope, payoutKind, authClaims(req).userId, requireParam(req, "id"));
    res.json({ success: true, data, meta: res.locals.meta });
  }));
  router.post("/:id/payout-account-approvals", handle(async (req, res) => {
    if (!financialApprovalEnabled()) throw notFound();
    const id = requireParam(req, "id");
    const { account, idToken } = bankRequest.parse(req.body);
    const actor = await verifyFinancialActor(authClaims(req), idToken, payoutKind);
    const data = await db.$transaction(async (tx) => {
      const partner = await tx.referralPartner.findUnique({ where: { id } });
      if (!partner) throw notFound("Mitra tidak ditemukan");
      const before = partnerBankAccount(partner);
      if (JSON.stringify(before) === JSON.stringify(account)) throw conflict("Rekening belum berubah.");
      return requestFinancialApproval(tx, platformApprovalScope, payoutKind, id, actor, { before, account }, { before, account });
    });
    res.status(202).json({ success: true, data, meta: res.locals.meta });
  }));
  router.post("/:id/payout-account-approvals/:approvalId/approve", handle(async (req, res) => {
    const id = requireParam(req, "id");
    const actor = await verifyFinancialActor(authClaims(req), approvalProof.parse(req.body).idToken, payoutKind);
    const row = await loadFinancialApproval(platformApprovalScope, payoutKind, requireParam(req, "approvalId"), actor, id);
    const { before, account } = z.object({ before: payoutAccountSchema, account: payoutAccountSchema }).parse(row.payload);
    const data = await updatePartner(actor.id, id, account, async (tx, current) => {
      if (JSON.stringify(current) !== JSON.stringify(before)) throw conflict("Rekening saat ini sudah berubah. Ajukan permintaan baru.");
      await approveFinancialRequest(tx, platformApprovalScope, payoutKind, row.id, actor);
    });
    res.json({ success: true, data, meta: res.locals.meta });
  }));

  router.patch(
    "/:id",
    handle(async (req, res) => {
      res.json({ success: true, data: await updatePartner(authClaims(req).userId, requireParam(req, "id"), req.body), meta: res.locals.meta });
    })
  );
  router.get(
    "/:id/statement.csv",
    handle(async (req, res) => {
      const { filename, csv } = await partnerStatementCsv(requireParam(req, "id"), req.query);
      res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"` });
      // BOM so Excel opens the UTF-8 file with the right encoding.
      res.send(`\uFEFF${csv}`);
    })
  );
  router.get(
    "/:id",
    handle(async (req, res) => {
      res.json({ success: true, data: await getPartner(requireParam(req, "id")), meta: res.locals.meta });
    })
  );
  router.post(
    "/:id/approve",
    handle(async (req, res) => {
      res.json({ success: true, data: await approvePartner(authClaims(req).userId, requireParam(req, "id"), req.body), meta: res.locals.meta });
    })
  );
  router.post(
    "/:id/reject",
    handle(async (req, res) => {
      res.json({ success: true, data: await rejectPartner(authClaims(req).userId, requireParam(req, "id"), req.body), meta: res.locals.meta });
    })
  );
  return router;
}

/** Routes that touch partners from the side (tenant attach, per-koperasi terms, program defaults, voids), mounted at the platform root. */
export function referralAdminRoutes(): Router {
  const router = Router();
  router.put(
    "/tenants/:id/referral",
    handle(async (req, res) => {
      res.json({ success: true, data: await assignTenantReferral(authClaims(req).userId, requireParam(req, "id"), req.body), meta: res.locals.meta });
    })
  );
  router.patch(
    "/referrals/:id",
    handle(async (req, res) => {
      res.json({ success: true, data: await updateTenantReferral(authClaims(req).userId, requireParam(req, "id"), req.body), meta: res.locals.meta });
    })
  );
  router.get(
    "/referral-settings",
    handle(async (_req, res) => {
      res.json({ success: true, data: await getReferralSettings(), meta: res.locals.meta });
    })
  );
  router.put(
    "/referral-settings",
    handle(async (req, res) => {
      res.json({ success: true, data: await updateReferralSettings(authClaims(req).userId, req.body), meta: res.locals.meta });
    })
  );
  router.get(
    "/payouts",
    handle(async (req, res) => {
      res.json({ success: true, data: await listPayouts(req.query), meta: res.locals.meta });
    })
  );
  router.post(
    "/payouts",
    handle(async (req, res) => {
      res.status(201).json({ success: true, data: await createPayout(authClaims(req).userId, req.body), meta: res.locals.meta });
    })
  );
  router.post(
    "/payouts/:id/mark-paid",
    handle(async (req, res) => {
      res.json({ success: true, data: await markPayoutPaid(authClaims(req).userId, requireParam(req, "id"), req.body), meta: res.locals.meta });
    })
  );
  router.post(
    "/payouts/:id/cancel",
    handle(async (req, res) => {
      res.json({ success: true, data: await cancelPayout(authClaims(req).userId, requireParam(req, "id"), req.body), meta: res.locals.meta });
    })
  );
  router.post(
    "/commissions/:id/void",
    handle(async (req, res) => {
      res.json({ success: true, data: await voidCommission(authClaims(req).userId, requireParam(req, "id"), req.body), meta: res.locals.meta });
    })
  );
  return router;
}
