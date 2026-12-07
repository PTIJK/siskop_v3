import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { authClaims, requireAuth } from "../../middleware/auth.js";
import { forbidden, unauthorized } from "../../lib/errors.js";
import { slugFromHost } from "./tenant-host.js";
import { assertWorkspaceTenant, trustedRequestOrigin } from "../tenant-domains/middleware.js";
import { clearRefreshCookie, REFRESH_COOKIE_NAME, setRefreshCookie } from "./refresh-cookie.js";
import { changePassword, getMe, login, refreshSession, registerTenant, updateProfile } from "./service.js";
import { db } from "../../lib/db.js";
import { limiter } from "../../lib/public-guards.js";
import { createLocalFinancialProof } from "./fresh-verification.js";

const loginBody = z.object({
  email: z.string().email(),
  password: z.string().min(1)
});

const updateProfileBody = z.object({
  name: z.string().min(1, "Nama wajib diisi"),
  email: z.string().email("Email tidak valid")
});

const changePasswordBody = z.object({
  currentPassword: z.string().min(1, "Password saat ini wajib diisi"),
  newPassword: z.string().min(8, "Password baru minimal 8 karakter")
});

/** Forwards rejected promises to the error handler; Express 4 will not. */
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}

export function authRoutes(): Router {
  const router = Router();

  router.post(
    "/register",
    handle(async (req, res) => {
      if (process.env.NODE_ENV !== "test" && !(process.env.NODE_ENV === "development" && process.env.ALLOW_LEGACY_REGISTRATION === "true")) {
        throw forbidden("Daftar melalui halaman paket untuk melanjutkan ke pembayaran");
      }
      const { refreshToken, ...session } = await registerTenant(req.body);
      setRefreshCookie(res, refreshToken);
      res.status(201).json({ success: true, data: session, meta: res.locals.meta });
    })
  );

  router.post(
    "/login",
    handle(async (req, res) => {
      const { email, password } = loginBody.parse(req.body);
      // The tenant comes from the Host header, never the body — a caller must
      // not be able to name the tenant it wants to authenticate against.
      const { refreshToken, ...session } = await login(
        req.workspace?.slug ?? slugFromHost(req.headers.host),
        email,
        password,
        {
          requestId: res.locals.meta?.requestId as string | undefined,
          ip: req.ip ?? null,
          userAgent: req.headers["user-agent"] ?? null
        }
      );
      assertWorkspaceTenant(req, session.user.tenantId, session.user.isPlatformAdmin);
      setRefreshCookie(res, refreshToken);
      res.json({ success: true, data: session, meta: res.locals.meta });
    })
  );

  router.post(
    "/refresh",
    handle(async (req, res) => {
      // httpOnly, so this is the only place the token can come from — a body
      // field here would just reopen the XSS exposure this cookie closes.
      const token = req.cookies?.[REFRESH_COOKIE_NAME];
      if (typeof token !== "string" || !token) throw unauthorized("Missing refresh token");

      const { refreshToken, ...rest } = await refreshSession(token, req.workspace?.tenantId);
      setRefreshCookie(res, refreshToken);
      res.json({ success: true, data: rest, meta: res.locals.meta });
    })
  );

  router.post(
    "/logout",
    handle(async (_req, res) => {
      clearRefreshCookie(res);
      res.json({ success: true, data: { loggedOut: true }, meta: res.locals.meta });
    })
  );

  router.get(
    "/me",
    requireAuth,
    handle(async (req, res) => {
      const auth = authClaims(req);

      // Scoped by tenantId as well as id: rule 1 holds even when the id alone
      // would be sufficient, so the pattern stays uniform across every module.
      const user = await getMe(auth.userId, auth.tenantId);
      if (!user) throw unauthorized();

      res.json({ success: true, data: { ...user,
        ...(auth.localPasswordVersion && auth.firebaseMfa ? { localAuthenticator: true } : {}) }, meta: res.locals.meta });
    })
  );

  router.post("/local-financial-proof", requireAuth, limiter(10, 15 * 60_000), handle(async (req, res) => {
    const auth = authClaims(req);
    if (!auth.localPasswordVersion || !auth.firebaseMfa || !req.workspace || auth.tenantId !== req.workspace.tenantId ||
        req.get("Origin") !== trustedRequestOrigin(req)) throw forbidden();
    const user = await db.user.findFirst({ where: { id: auth.userId, tenantId: auth.tenantId, isActive: true },
      select: { email: true, identity: { select: { firebaseUid: true } } } });
    if (!user?.identity) throw unauthorized();
    const token = await createLocalFinancialProof(req.body, user.email, user.identity.firebaseUid, auth.localPasswordVersion);
    res.json({ success: true, data: { token }, meta: res.locals.meta });
  }));

  router.put(
    "/me",
    requireAuth,
    handle(async (req, res) => {
      const auth = authClaims(req);
      const data = updateProfileBody.parse(req.body);
      const user = await updateProfile(auth.userId, auth.tenantId, data);
      res.json({ success: true, data: user, meta: res.locals.meta });
    })
  );

  router.put(
    "/me/password",
    requireAuth,
    handle(async (req, res) => {
      const auth = authClaims(req);
      const { currentPassword, newPassword } = changePasswordBody.parse(req.body);
      await changePassword(auth.userId, auth.tenantId, currentPassword, newPassword);
      res.json({ success: true, data: { changed: true }, meta: res.locals.meta });
    })
  );

  return router;
}
