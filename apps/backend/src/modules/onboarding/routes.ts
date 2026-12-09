import { stagingIdentityToken } from "./staging-local.js";
import { accountEmail, localAccountsEnabled, sendRegistrationEmailCode } from "../auth/local-account-email.js";
import { approvalProof } from "../auth/fresh-verification.js";
import { assertStaffTotpEnrollmentAllowed } from "../auth/staff-totp-cleanup.js";
import { Router } from "express";
import { z } from "zod";
import { forbidden } from "../../lib/errors.js";
import { handle, limiter, publicJsonGuard } from "../../lib/public-guards.js";
import { clearRefreshCookie, setRefreshCookie } from "../auth/refresh-cookie.js";
import { selectionEnabled } from "../tenant-access/config.js";
import { clearRegistrationCookie, setRegistrationCookie, tenantFromRegistrationCookie, tenantFromRegistrationToken } from "./cookie.js";
import { cooperativeNikSchema, lookupCooperative } from "./ods.js";
import { checkReferralCode, firebaseSignIn, register, status } from "./service.js";

/**
 * Public registration and the pre-activation status page. Prices come from
 * GET /api/public/pricing; payment is confirmed by the platform owner
 * (see docs/package-modules/PRICING-V2-IMPLEMENTATION-SPEC.md section 7 and 8).
 */
export function onboardingRoutes(): Router {
  const router = Router();
  router.use(...publicJsonGuard());
  router.post("/local-identity", limiter(10, 15 * 60_000), handle(async (req, res) => {
    res.json({ success: true, data: { idToken: await stagingIdentityToken(req.body) }, meta: res.locals.meta });
  }));

  router.post(
    "/cooperative-registry",
    limiter(12),
    handle(async (req, res) => {
      const nik = cooperativeNikSchema.parse(req.body?.nik);
      try {
        const match = await lookupCooperative(nik);
        res.json({ success: true, data: { match }, meta: res.locals.meta });
      } catch {
        res.status(503).json({
          success: false,
          error: { code: "INTERNAL_ERROR", message: "ODS Koperasi belum dapat dihubungi. Coba lagi atau lanjutkan pendaftaran." },
          meta: res.locals.meta
        });
      }
    })
  );

  router.post("/registration-email", limiter(6, 15 * 60_000), handle(async (req, res) => {
    const { email } = z.object({ email: accountEmail }).strict().parse(req.body);
    const challenge = await sendRegistrationEmailCode(email);
    res.set("Cache-Control", "no-store");
    res.json({ success: true, data: { challenge }, meta: res.locals.meta });
  }));

  router.post(
    "/register",
    limiter(10, 15 * 60_000),
    handle(async (req, res) => {
      const tenantId = await register(req.body, localAccountsEnabled());
      setRegistrationCookie(res, tenantId);
      res.status(201).json({ success: true, data: await status(tenantId), meta: res.locals.meta });
    })
  );

  router.get(
    "/referral/:code",
    limiter(10, 15 * 60_000),
    handle(async (req, res) => {
      res.json({ success: true, data: await checkReferralCode(String(req.params.code).slice(0, 40)), meta: res.locals.meta });
    })
  );

  router.post("/authenticator-enrollment", limiter(10), handle(async (req, res) => {
    await assertStaffTotpEnrollmentAllowed(approvalProof.parse(req.body).idToken);
    res.set("Cache-Control", "private, no-store");
    res.json({ success: true, data: { allowed: true }, meta: res.locals.meta });
  }));

  for (const path of ["/login", "/firebase-resume"]) {
    router.post(
      path,
      limiter(10, 15 * 60_000),
      handle(async (req, res) => {
        if (selectionEnabled() && !req.workspace && path === "/login") throw forbidden("Gunakan halaman masuk terbaru untuk memilih koperasi.");
        const resume = path === "/firebase-resume";
        const tenantId = resume ? z.string().cuid().optional().parse(req.body?.tenantId) : undefined;
        if (tenantId && req.workspace && tenantId !== req.workspace.tenantId) {
          throw forbidden("Tautan ini untuk koperasi lain. Buka tautan dari halaman pendaftaran.");
        }
        const result = await firebaseSignIn(req.body, resume, req.workspace?.tenantId ?? tenantId);
        if (result.next === "awaiting_payment") {
          clearRefreshCookie(res);
          setRegistrationCookie(res, result.tenantId);
          res.json({ success: true, data: { next: result.next, status: result.status }, meta: res.locals.meta });
        } else {
          const { refreshToken, ...session } = result.session;
          setRefreshCookie(res, refreshToken);
          clearRegistrationCookie(res);
          res.json({ success: true, data: { next: "dashboard", session }, meta: res.locals.meta });
        }
      })
    );
  }

  router.post(
    "/resume-link",
    limiter(20),
    handle(async (req, res) => {
      const tenantId = tenantFromRegistrationToken(req.body?.token);
      const data = await status(tenantId);
      setRegistrationCookie(res, tenantId);
      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.get(
    "/status",
    limiter(60),
    handle(async (req, res) => {
      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, data: await status(tenantFromRegistrationCookie(req)), meta: res.locals.meta });
    })
  );

  return router;
}
