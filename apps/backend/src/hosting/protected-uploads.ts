import type { RequestHandler } from "express";
import { db } from "../lib/db.js";
import { authClaims } from "../middleware/auth.js";

export const authorizeKtpUpload: RequestHandler = (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (req.method !== "GET" && req.method !== "HEAD") { res.sendStatus(405); return; }
  const match = /^\/ktp\/([A-Za-z0-9_-]{1,128})\/[A-Za-z0-9_.-]{1,200}\.(jpg|jpeg|png|pdf)$/.exec(req.path);
  const { tenantId, permissions, role } = authClaims(req);
  if (role === "super_admin" || match?.[1] !== tenantId || req.path.includes("..")) {
    res.sendStatus(404);
    return;
  }

  const where = { tenantId, ktpPhotoUrl: `/uploads${req.path}` };
  void (async () => {
    const member = permissions.members.read && await db.member.findFirst({ where, select: { id: true } });
    const application = !member && permissions.members.create &&
      await db.memberRegistrationRequest.findFirst({ where, select: { id: true } });
    if (!member && !application) { res.sendStatus(404); return; }
    next();
  })().catch(next);
};
