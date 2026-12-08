import { z } from "zod";
import { approvalProof, consumeVerification, readAuthenticatorProof, verifyAuthenticatorFor } from "../auth/fresh-verification.js";
import { requireFirebaseUserUpdatePermission } from "../onboarding/firebase.js";
import { staffMfaDefault, staffMfaPolicy, staffMfaRolloutDeferred } from "../auth/staff-mfa.js";
import { reconcileOrdinaryStaffTotp } from "../auth/staff-totp-cleanup.js";
import { bankVAProvisioningEnabled } from "../../lib/bank-va-profile.js";
import { sendTrialAccessEmail } from "../onboarding/trial-email.js";
import { db } from "../../lib/db.js";
import { TRIAL_MS } from "../onboarding/trial.js";
import { conflict, forbidden, notFound } from "../../lib/errors.js";
import { recordAudit } from "../audit-log/service.js";
import { Router, type Request, type Response, type NextFunction } from "express";
import { authClaims, requireAuth } from "../../middleware/auth.js";
import { requirePlatformAdmin } from "../../middleware/rbac.js";
import { requireParam } from "../../lib/http.js";
import { platformDashboardRoutes } from "../platform-dashboard/routes.js";
import { getRegistration, listRegistrations, registrationListQuerySchema } from "./registrations.js";
import { invoiceAdminRoutes } from "../billing/admin-routes.js";
import { partnerAdminRoutes, referralAdminRoutes } from "../referrals/routes.js";
import { migrationRoutes } from "../migration/routes.js";
import { pricingAdminRoutes } from "../pricing-admin/routes.js";
import { tenantSubscriptionSchema } from "../pricing-admin/schema.js";
import { getTenantSubscription, setTenantSubscription } from "../pricing-admin/service.js";
import {
  createPackageSchema,
  createPlatformAdminSchema,
  updatePackageSchema,
  updatePlatformAdminSchema,
  updateTenantStatusSchema
} from "./schema.js";
import {
  createPackage,
  createPlatformAdmin,
  createTenant,
  deactivatePackage,
  deactivatePlatformAdmin,
  listPackages,
  listPlatformAdmins,
  listTenants,
  updatePackage,
  updatePlatformAdmin,
  updateTenantStatus
} from "./service.js";

/** Forwards rejected promises to the error handler; Express 4 will not. */
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}

export function platformRoutes(): Router {
  const router = Router();
  router.use(requireAuth, requirePlatformAdmin);

  router.get("/security/staff-mfa", handle(async (_req, res) => {
    res.set("Cache-Control", "private, no-store");
    const policy = await staffMfaPolicy();
    const defaultMode = staffMfaDefault();
    const ordinaryOnlyOff = policy ? !policy.staffMfaRequired : defaultMode === "ordinary-off";
    res.json({ success: true, data: {
      required: policy?.staffMfaRequired ?? (defaultMode === "required"),
      cleanupPending: policy?.ordinaryTotpCleanupPending ?? ordinaryOnlyOff,
      ordinaryOnlyOff
    }, meta: res.locals.meta });
  }));

  router.put("/security/staff-mfa", handle(async (req, res) => {
    if (staffMfaRolloutDeferred()) throw conflict("Perubahan kebijakan dan penghapusan autentikator staf masih ditunda.");
    const { required, idToken } = approvalProof.extend({ required: z.boolean() }).strict().parse(req.body);
    const { userId, tenantId } = authClaims(req);
    const admin = await db.user.findFirst({ where: { id: userId, tenantId, isActive: true, isPlatformAdmin: true } });
    if (!admin) throw forbidden("Hanya admin platform aktif yang dapat mengubah pengaturan autentikator.");
    const proof = await verifyAuthenticatorFor(await readAuthenticatorProof(idToken), admin);
    if (!required) await requireFirebaseUserUpdatePermission();
    await db.$transaction(async (tx) => {
      await consumeVerification(tx, proof);
      await tx.platformSecuritySetting.upsert({
        where: { id: "singleton" },
        create: { staffMfaRequired: required, ordinaryTotpCleanupPending: !required },
        update: {
          staffMfaRequired: required, ordinaryTotpCleanupPending: !required,
          ordinaryTotpCleanupCursor: null, ordinaryTotpCleanupRetryNeeded: false,
          ordinaryTotpCleanupVersion: { increment: 1 }
        }
      });
      await recordAudit(tx, {
        action: "platform.staff_mfa.updated", entityType: "PlatformSecuritySetting", entityId: "singleton", after: { required }
      });
    });
    res.set("Cache-Control", "private, no-store");
    const cleanupPending = !required && await reconcileOrdinaryStaffTotp().catch(() => {
      console.error("Ordinary staff authenticator cleanup could not start");
      return true;
    });
    res.json({ success: true, data: { required, cleanupPending, ordinaryOnlyOff: !required }, meta: res.locals.meta });
  }));

  router.get("/tenants/:id/numbering", handle(async (req, res) => {
    const id = requireParam(req, "id");
    const data = await db.$transaction(async tx => {
      const tenant = await tx.tenant.findUnique({
        where: { id },
        select: { numberingAllocatorEnabled: true, canonicalAccountDisplay: true }
      });
      if (!tenant) throw notFound("Koperasi tidak ditemukan");
      const allocation = await tx.cooperativeNumberRegistry.findUnique({
        where: { tenantId: id }, select: { code: true, lastMemberSeq: true }
      });
      const codes = await tx.cooperativeCodeCounter.findUniqueOrThrow({ where: { id: 1 }, select: { lastCode: true } });
      const run = await tx.numberingRun.findFirst({
        where: { tenantIdSnapshot: id }, orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        select: { state: true, processed: true }
      });
      const total = await tx.member.count({ where: { tenantId: id } });
      const numbered = await tx.member.count({ where: { tenantId: id, canonicalAccountNumber: { not: null } } });
      return {
        ...tenant, allocation, codesUsed: codes.lastCode, codeCapacity: 999, memberCapacity: 9999999,
        run, total, numbered, bankEnabled: bankVAProvisioningEnabled
      };
    }, { isolationLevel: "RepeatableRead" });
    res.set("Cache-Control", "private, no-store");
    res.json({ success: true, data, meta: res.locals.meta });
  }));

  // Pricing V2 owner console (catalog draft, publish, history).
  router.use("/pricing", pricingAdminRoutes());

  // Subscription invoices: list, mark paid, void, reissue.
  router.use("/invoices", invoiceAdminRoutes());

  // Cross-tenant dashboard: growth, regions, revenue, attention, performance.
  router.use("/dashboard", platformDashboardRoutes());

  // Koperasi migration from the standard workbook templates (preview = dry run, execute = commit).
  router.use("/migration", migrationRoutes());

  // Referral partners: application review (approve / reject) and, later, payouts.
  router.use("/partners", partnerAdminRoutes());
  router.use(referralAdminRoutes());

  router.get(
    "/registrations",
    handle(async (req, res) => {
      res.set("Cache-Control", "private, no-store");
      const data = await listRegistrations(registrationListQuerySchema.parse(req.query));
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.get(
    "/registrations/:id",
    handle(async (req, res) => {
      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, data: await getRegistration(requireParam(req, "id")), meta: res.locals.meta });
    })
  );

  router.get(
    "/trials",
    handle(async (_req, res) => {
      const rows = await db.tenant.findMany({
        where: { trialRequestedAt: { not: null }, trialApprovedAt: null },
        select: {
          id: true,
          name: true,
          trialRequestedAt: true,
          trialApprovedAt: true,
          trialEndsAt: true,
          users: {
            where: { isPlatformAdmin: false },
            select: { name: true, email: true },
            orderBy: { createdAt: "asc" },
            take: 1
          }
        },
        orderBy: { trialRequestedAt: "desc" },
        take: 100
      });
      const data = rows.map(({ users, ...rest }) => ({
        ...rest,
        ownerName: users[0]?.name ?? null,
        ownerEmail: users[0]?.email ?? null
      }));
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.post(
    "/tenants/:id/approve-trial",
    handle(async (req, res) => {
      const tenantId = requireParam(req, "id");
      const now = new Date();
      const data = await db.$transaction(async (tx) => {
        const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
        if (!tenant?.trialRequestedAt) throw conflict("Koperasi ini bukan pendaftar trial.");
        if (tenant.trialApprovedAt) return tenant;
        const updated = await tx.tenant.updateMany({
          where: { id: tenantId, trialApprovedAt: null },
          data: { isActive: true, trialApprovedAt: now, trialEndsAt: new Date(now.getTime() + TRIAL_MS) }
        });
        if (updated.count) {
          await tx.registrationApplication.updateMany({
            where: { tenantId, status: "PENDING" },
            data: { status: "APPROVED", decidedAt: now, decidedById: authClaims(req).userId }
          });
          await recordAudit(tx, {
            action: "trial.approve", entityType: "Tenant", entityId: tenantId,
            after: { approvedAt: now.toISOString() }
          });
        }
        return tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      });
      if (data.trialEndsAt) await sendTrialAccessEmail(tenantId, data.trialEndsAt);
      res.json({ success: true, data: { approvedAt: data.trialApprovedAt, endsAt: data.trialEndsAt }, meta: res.locals.meta });
    })
  );

  router.get(
    "/tenants/:id/subscription",
    handle(async (req, res) => {
      const data = await getTenantSubscription(requireParam(req, "id"));
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.put(
    "/tenants/:id/subscription",
    handle(async (req, res) => {
      const data = await setTenantSubscription(authClaims(req).userId, requireParam(req, "id"), tenantSubscriptionSchema.parse(req.body));
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.get(
    "/tenants",
    handle(async (_req, res) => {
      const data = await listTenants();
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.post(
    "/tenants",
    handle(async (req, res) => {
      const tenant = await createTenant(req.body);
      res.status(201).json({ success: true, data: tenant, meta: res.locals.meta });
    })
  );

  router.put(
    "/tenants/:id",
    handle(async (req, res) => {
      const data = updateTenantStatusSchema.parse(req.body);
      const tenant = await updateTenantStatus(requireParam(req, "id"), data);
      res.json({ success: true, data: tenant, meta: res.locals.meta });
    })
  );

  // ── Subscription Packages ─────────────────────────────────────────────────────

  router.get(
    "/packages",
    handle(async (_req, res) => {
      const data = await listPackages();
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.post(
    "/packages",
    handle(async (req, res) => {
      const data = createPackageSchema.parse(req.body);
      const pkg = await createPackage(data);
      res.status(201).json({ success: true, data: pkg, meta: res.locals.meta });
    })
  );

  router.put(
    "/packages/:id",
    handle(async (req, res) => {
      const data = updatePackageSchema.parse(req.body);
      const pkg = await updatePackage(requireParam(req, "id"), data);
      res.json({ success: true, data: pkg, meta: res.locals.meta });
    })
  );

  router.delete(
    "/packages/:id",
    handle(async (req, res) => {
      const pkg = await deactivatePackage(requireParam(req, "id"));
      res.json({ success: true, data: pkg, meta: res.locals.meta });
    })
  );

  // ── Platform Admin Users ───────────────────────────────────────────────────────

  router.get(
    "/admins",
    handle(async (_req, res) => {
      const data = await listPlatformAdmins();
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.post(
    "/admins",
    handle(async (req, res) => {
      const data = createPlatformAdminSchema.parse(req.body);
      const auth = authClaims(req);
      const admin = await createPlatformAdmin({ tenantId: auth.tenantId, roleId: auth.roleId }, data);
      res.status(201).json({ success: true, data: admin, meta: res.locals.meta });
    })
  );

  router.put(
    "/admins/:id",
    handle(async (req, res) => {
      const data = updatePlatformAdminSchema.parse(req.body);
      const admin = await updatePlatformAdmin(requireParam(req, "id"), data);
      res.json({ success: true, data: admin, meta: res.locals.meta });
    })
  );

  router.delete(
    "/admins/:id",
    handle(async (req, res) => {
      const auth = authClaims(req);
      await deactivatePlatformAdmin(requireParam(req, "id"), auth.userId);
      res.json({ success: true, data: { deactivated: true }, meta: res.locals.meta });
    })
  );

  return router;
}
