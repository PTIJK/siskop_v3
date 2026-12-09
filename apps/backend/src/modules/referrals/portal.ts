import type { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { ReferralPartnerPortal } from "@siskop/types";
import { db } from "../../lib/db.js";
import { forbidden, unauthorized } from "../../lib/errors.js";
import { assertFirebaseSession, verifyFirebaseIdentity } from "../onboarding/firebase.js";
import { getPartner } from "./service.js";

const COOKIE = "siskop_mitra";
const AUDIENCE = "siskop-mitra";
const cookieOptions = { httpOnly: true, sameSite: "lax" as const, path: "/api/partners" };
const claimsSchema = z.object({ sub: z.string().min(1), uid: z.string().min(1), email: z.string().email(), authTime: z.number(), typ: z.literal("mitra") });
function secret() {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET is required");
  return value;
}

export async function loginPartner(idToken: string, res: Response) {
  res.clearCookie(COOKIE, cookieOptions);
  const proof = await verifyFirebaseIdentity(idToken);
  if (!proof.emailVerified) throw forbidden("Verifikasi email Anda sebelum masuk ke portal mitra.");
  // Historical rejected applications may share an email; never guess between active records.
  const partners = await db.referralPartner.findMany({
    where: { email: { equals: proof.email, mode: "insensitive" }, status: "ACTIVE" }, take: 2
  });
  if (partners.length !== 1) throw forbidden("Akses mitra belum tersedia. Pastikan pendaftaran Anda telah disetujui atau hubungi pengelola.");
  const token = jwt.sign({ uid: proof.uid, email: proof.email, authTime: proof.authTime, typ: "mitra" }, secret(), {
    algorithm: "HS256", audience: AUDIENCE, subject: partners[0]!.id, expiresIn: "8h"
  });
  res.cookie(COOKIE, token, { ...cookieOptions, secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60_000 });
}

export function logoutPartner(res: Response) {
  res.clearCookie(COOKIE, cookieOptions);
}

export async function partnerDashboard(req: Request): Promise<ReferralPartnerPortal> {
  let claims: z.infer<typeof claimsSchema>;
  try {
    const token: unknown = req.cookies?.[COOKIE];
    if (typeof token !== "string") throw new Error("missing");
    claims = claimsSchema.parse(jwt.verify(token, secret(), { algorithms: ["HS256"], audience: AUDIENCE }));
  } catch { throw unauthorized("Masuk kembali ke portal mitra."); }
  await assertFirebaseSession(claims.uid, claims.authTime);
  const partner = await db.referralPartner.findUnique({ where: { id: claims.sub } });
  if (!partner || partner.status !== "ACTIVE" || partner.email.toLowerCase() !== claims.email.toLowerCase())
    throw unauthorized("Akses mitra berubah. Silakan masuk kembali atau hubungi pengelola.");
  const p = await getPartner(partner.id);
  return {
    name: p.name, email: p.email, code: p.code, commissionRate: p.commissionRate, commissionMonths: p.commissionMonths,
    referredTenants: p.referredTenants, commissionPaid: p.commissionPaid, commissionOutstanding: p.commissionOutstanding,
    referrals: p.referrals.map(({ id, tenant, attributedAt, rate, months }) => ({ id, tenant, attributedAt, rate, months })),
    commissions: p.commissions.map(({ id, tenant, invoice, amount, status, accruedAt }) => ({ id, tenant, invoice, amount, status, accruedAt })),
    payouts: p.payouts
  };
}
