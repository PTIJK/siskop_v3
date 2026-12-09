import { assertStaffMfa } from "../modules/auth/staff-mfa.js";
import { assertLocalStaffAccess } from "../modules/auth/staff-password-activation.js";
import { assertTrialWorkspaceAccess, liveBooksRequirement } from "../modules/onboarding/trial-access.js";
import { selectionEnabled } from "../modules/tenant-access/config.js";
import { forbidden } from "../lib/errors.js";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { ErrorCode, type AuthClaims, type SessionClaims } from "@siskop/types";
import { unauthorized as unauthorizedError } from "../lib/errors.js";
import { assertWorkspaceTenant } from "../modules/tenant-domains/middleware.js";
import { runWithRequestContext } from "../lib/request-context.js";

// Every action is optional: a role's permissions blob only sets the actions it
// actually grants (see the SEED_ROLES default permission sets in
// tenants/provision.ts), so an absent key must read as "not granted", not fail
// validation.
const permissionActions = z.object({
  create: z.boolean().optional(),
  read: z.boolean().optional(),
  update: z.boolean().optional(),
  delete: z.boolean().optional(),
  export: z.boolean().optional()
});

const permissionsSchema = z.object({
  dashboard: permissionActions,
  members: permissionActions,
  savings: permissionActions,
  loans: permissionActions,
  reports: permissionActions,
  config: permissionActions,
  users: permissionActions,
  roles: permissionActions,
  accounting: permissionActions.optional(),
  // Phase 2 (KSU Konsumen/Toko) — optional like `accounting`: a token signed
  // before this module existed still parses, `permissions.konsumen` just
  // comes back undefined (requirePermission("konsumen", ...) then denies).
  konsumen: permissionActions.optional(),
  auditLog: permissionActions.optional(),
  // Beban Umum (general expense entry) — optional for the same reason as
  // `accounting`/`konsumen`/`auditLog` above: a token signed before this
  // module existed still parses, `permissions.expenses` just comes back
  // undefined (requirePermission("expenses", ...) then denies).
  expenses: permissionActions.optional(),
  // Koperasi pasar plan F3 — optional like `konsumen`/`auditLog` above.
  market: permissionActions.optional(),
  // Koperasi pasar plan F4 — optional like `market` above.
  collections: permissionActions.optional()
});

const claimsSchema = z.object({
  userId: z.string().min(1),
  tenantId: z.string().min(1).nullable(),
  role: z.enum(["super_admin", "tenant_admin", "accountant", "member"]),
  unitIds: z.array(z.string().min(1)),
  roleId: z.string().min(1).nullable(),
  firebaseMfa: z.boolean().optional(),
  localPasswordVersion: z.number().int().positive().optional(),
  permissions: permissionsSchema
}).refine(({ role, unitIds }) => role === "super_admin" || unitIds.length > 0, {
  path: ["unitIds"],
  message: "unitIds must not be empty"
}).refine(({ role, tenantId, roleId }) => (tenantId !== null && roleId !== null) ||
  (role === "super_admin" && tenantId === null && roleId === null), { message: "Invalid workspace scope" });

// Carrying unitIds in the token trades staleness for a saved permission lookup
// on every request: a unit-access change takes up to JWT_EXPIRES_IN (15m) to
// take effect. `permissions` (see requirePermission in middleware/rbac.ts)
// accepts that tradeoff. Real unit-access enforcement does not: it needs a
// brand-new CooperativeUnit to be usable by its creator immediately, not
// after JWT_EXPIRES_IN — see lib/unit-access.ts#assertUnitAccess, which
// re-derives the caller's unit scope from the DB on every request instead of
// trusting this claim. `unitIds` here is kept for the token's shape/audit
// value only; nothing reads it for enforcement.

export function signAccessToken(claims: SessionClaims, secret: string, expiresIn: string): string {
  return jwt.sign(claims, secret, { expiresIn } as jwt.SignOptions);
}

export function verifyAccessToken(token: string, secret: string): SessionClaims {
  const decoded = jwt.verify(token, secret);
  const parsed = claimsSchema.safeParse(decoded);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // Prefix with the field path: a *missing* claim yields zod's generic
    // "Required", which would not tell you which claim was absent.
    const detail = issue ? `${issue.path.join(".")}: ${issue.message}` : "unknown";
    throw new Error(`Invalid token claims: ${detail}`);
  }
  return parsed.data as SessionClaims;
}

declare module "express-serve-static-core" {
  interface Request {
    auth?: SessionClaims;
  }
}

/**
 * Reads `req.auth`, populated by `requireAuth`. Every route using this must be
 * mounted behind that middleware — throws (rather than returning undefined)
 * so call sites get a non-nullable `AuthClaims` without repeating the guard.
 */
export function sessionClaims(req: Request): SessionClaims {
  if (!req.auth) throw unauthorizedError();
  return req.auth;
}

export function authClaims(req: Request): AuthClaims {
  const auth = sessionClaims(req);
  if (auth.role === "super_admin" || auth.tenantId === null) throw forbidden("Workspace access required");
  return auth;
}

function unauthorized(res: Response, message: string): void {
  res.status(401).json({
    success: false,
    error: { code: ErrorCode.UNAUTHORIZED, message },
    meta: { timestamp: new Date().toISOString(), requestId: randomUUID() }
  });
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    unauthorized(res, "Missing bearer token");
    return;
  }

  let auth: SessionClaims;
  try {
    auth = verifyAccessToken(token, process.env.JWT_SECRET ?? "");
  } catch {
    unauthorized(res, "Invalid or expired token");
    return;
  }

  try {
    if (auth.localPasswordVersion) await assertLocalStaffAccess(auth.userId, auth.tenantId, auth.localPasswordVersion, auth.firebaseMfa === true);
    await assertStaffMfa(auth.role, auth.permissions, auth.firebaseMfa);
    req.auth = auth;
  } catch (error) {
    next(error);
    return;
  }

  // Seeds the ambient actor context every downstream mutation's recordAudit()
  // call reads (lib/request-context.ts) — the same requestId already handed
  // back to the client in this response's envelope (res.locals.meta, set in
  // app.ts before any router runs). Safe to wrap a synchronous next() call:
  // AsyncLocalStorage propagates the store to everything scheduled during
  // this synchronous call, which covers every downstream middleware, the
  // route handler, and every `await db.xxx()` inside it.
  runWithRequestContext(
    {
      tenantId: auth.tenantId,
      actorUserId: auth.userId,
      requestId: (res.locals.meta?.requestId as string | undefined) ?? randomUUID(),
      ip: req.ip ?? null,
      userAgent: req.headers["user-agent"] ?? null
    },
    () => {
      try {
        if (selectionEnabled() && !req.workspace && auth.role !== "super_admin") throw forbidden("Buka dashboard melalui alamat koperasi Anda.");
        assertWorkspaceTenant(req, auth.tenantId, auth.role === "super_admin");
        if (auth.role === "super_admin" || req.originalUrl.split("?")[0] === "/api/config/trial") {
          next();
          return;
        }
        if (auth.tenantId === null) throw forbidden("Workspace access required");
        const books = liveBooksRequirement(req.method, req.originalUrl, auth.permissions.config.update === true && req.body?.entryType === "PENYESUAIAN");
        void assertTrialWorkspaceAccess(auth.tenantId, books).then(() => next()).catch(next);
      } catch (error) {
        next(error);
      }
    }
  );
}
