import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { ErrorCode } from "@siskop/types";
import { authClaims, requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import { AppError } from "../../lib/errors.js";
import { requireParam } from "../../lib/http.js";
import { activatePortalAccess, emailInitialMemberPassword } from "../member-auth/service.js";
import { listProvisionalKopkarMembers } from "../migration/kopkar-rat.js";
import { createMemberSchema, listMembersQuerySchema, updateMemberSchema } from "./schema.js";
import { provisionalCorrectionSchema, saveProvisionalCorrection } from "./provisional-corrections.js";
import { registrationRoutes } from "./registration.routes.js";
import { saveKtp } from "../../lib/upload-storage.js";
import {
  createMember,
  deactivateMember,
  getMemberById,
  listMembers,
  resolveMemberAccount,
  updateMember,
  uploadMemberKtp
} from "./service.js";

/** Forwards rejected promises to the error handler; Express 4 will not. */
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (["image/jpeg", "image/png", "application/pdf"].includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new AppError(ErrorCode.INVALID_FILE_TYPE, "File harus JPG, PNG, atau PDF"));
    }
  }
});

export function membersRoutes(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get(
    "/",
    requirePermission("members", "read"),
    handle(async (req, res) => {
      const query = listMembersQuerySchema.parse(req.query);
      const result = await listMembers(authClaims(req).tenantId, query);
      res.json({
        success: true,
        data: result.items,
        meta: { ...res.locals.meta, ...result.meta }
      });
    })
  );

  router.post(
    "/",
    requirePermission("members", "create"),
    handle(async (req, res) => {
      const data = createMemberSchema.parse(req.body);
      const key = z.string().min(1).max(128).optional().parse(req.get("Idempotency-Key"));
      const member = await createMember(authClaims(req).tenantId, data, key);
      res.status(201).json({ success: true, data: member, meta: res.locals.meta });
    })
  );

  // Registered before /:id so "/self-registration-link" and
  // "/registration-requests" aren't shadowed by the single-segment :id route
  // below — same ordering discipline loans.routes.ts uses for /overdue.
  router.use(registrationRoutes());

  router.get(
    "/provisional-rat",
    requirePermission("members", "read"),
    handle(async (req, res) => {
      res.setHeader("Cache-Control", "private, no-store");
      z.strictObject({}).parse(req.query);
      const data = await listProvisionalKopkarMembers(authClaims(req).tenantId);
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.put(
    "/provisional-rat/:sourceRow",
    requirePermission("members", "read"),
    requirePermission("members", "update"),
    handle(async (req, res) => {
      res.setHeader("Cache-Control", "private, no-store");
      const { tenantId, userId } = authClaims(req);
      const sourceRow = z.coerce.number().int().min(4).max(10000).parse(requireParam(req, "sourceRow"));
      const data = await saveProvisionalCorrection(tenantId, userId, sourceRow, provisionalCorrectionSchema.parse(req.body));
      res.json({ success: true, data, meta: res.locals.meta });
    })
  );

  router.get("/resolve-account", requirePermission("members", "read"), rateLimit({ windowMs: 60_000, limit: 60 }), handle(async (req, res) => {
    const number = z.string().min(1).max(128).regex(/^[^\s]+$/).parse(req.query.number);
    const data = await resolveMemberAccount(authClaims(req).tenantId, number);
    res.set("Cache-Control", "private, no-store");
    res.json({ success: true, data, meta: res.locals.meta });
  }));

  router.get(
    "/:id",
    requirePermission("members", "read"),
    handle(async (req, res) => {
      const member = await getMemberById(authClaims(req).tenantId, requireParam(req, "id"));
      res.json({ success: true, data: member, meta: res.locals.meta });
    })
  );

  router.put(
    "/:id",
    requirePermission("members", "update"),
    handle(async (req, res) => {
      const data = updateMemberSchema.parse(req.body);
      const member = await updateMember(authClaims(req).tenantId, requireParam(req, "id"), data);
      res.json({ success: true, data: member, meta: res.locals.meta });
    })
  );

  router.delete(
    "/:id",
    requirePermission("members", "delete"),
    handle(async (req, res) => {
      await deactivateMember(authClaims(req).tenantId, requireParam(req, "id"));
      res.json({
        success: true,
        data: { message: "Anggota berhasil dinonaktifkan" },
        meta: res.locals.meta
      });
    })
  );

  router.post(
    "/:id/portal-access/email",
    requirePermission("members", "update"),
    handle(async (req, res) => {
      const { email } = z.object({ email: z.string().trim().email().max(254) }).strict().parse(req.body);
      await emailInitialMemberPassword(authClaims(req).tenantId, requireParam(req, "id"), email);
      res.json({ success: true, data: { sent: true }, meta: res.locals.meta });
    })
  );

  router.post(
    "/:id/portal-access",
    requirePermission("members", "update"),
    handle(async (req, res) => {
      const result = await activatePortalAccess(authClaims(req).tenantId, requireParam(req, "id"));
      res.json({
        success: true,
        data: { defaultPassword: result.defaultPassword, mustChangePassword: true as const },
        meta: res.locals.meta
      });
    })
  );

  router.post(
    "/:id/upload-ktp",
    requirePermission("members", "update"),
    upload.single("ktp"),
    handle(async (req, res) => {
      if (!req.file) throw new AppError(ErrorCode.INVALID_FILE_TYPE, "File KTP wajib diunggah");
      const tenantId = authClaims(req).tenantId;
      const url = await saveKtp(tenantId, req.file.buffer);
      const member = await uploadMemberKtp(tenantId, requireParam(req, "id"), url);
      res.json({ success: true, data: member, meta: res.locals.meta });
    })
  );

  return router;
}
