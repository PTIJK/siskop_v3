import crypto from "node:crypto";
import type { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { PartnerMarketingAsset, ReferralPartnerPortal } from "@siskop/types";
import { db } from "../../lib/db.js";
import { withoutTenantScope } from "../../lib/tenant-scope.js";
import { forbidden, unauthorized } from "../../lib/errors.js";
import { assertFirebaseSession, verifyFirebaseIdentity } from "../onboarding/firebase.js";
import { getPartner } from "./service.js";

const COOKIE = "siskop_mitra";
const AUDIENCE = "siskop-mitra";
const cookieOptions = { httpOnly: true, sameSite: "lax" as const, path: "/api/partners" };
const claimsSchema = z.object({ sub: z.string().min(1), uid: z.string().min(1), email: z.string().email(), authTime: z.number(), typ: z.literal("mitra") });

const registerReferralSchema = z.object({
  name: z.string().trim().min(2).max(150),
  cooperativeType: z.enum(["KSP", "KSPPS", "KSU", "KOPKAR", "KONSUMEN"]).default("KSP"),
  cooperativeNik: z.string().trim().regex(/^\d{13}$/).optional().or(z.literal("")),
  registrationNo: z.string().trim().max(100).optional().or(z.literal("")),
  address: z.string().trim().min(5).max(500),
  province: z.string().trim().min(2).max(100),
  city: z.string().trim().min(2).max(100),
  staffName: z.string().trim().min(2).max(100),
  staffNik: z.string().trim().regex(/^\d{16}$/).optional().or(z.literal("")),
  staffPhone: z.string().trim().regex(/^(?:\+62|62|0)8\d{8,12}$/),
  staffEmail: z.string().trim().email().max(254)
});

function secret() {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET is required");
  return value;
}

async function requirePartner(req: Request) {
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
  return partner;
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
  const partner = await requirePartner(req);
  const p = await getPartner(partner.id);
  return {
    name: p.name, email: p.email, code: p.code, commissionRate: p.commissionRate, commissionMonths: p.commissionMonths,
    referredTenants: p.referredTenants, commissionPaid: p.commissionPaid, commissionOutstanding: p.commissionOutstanding,
    referrals: p.referrals.map(({ id, tenant, attributedAt, rate, months, pipelineStage, contactName, contactPhone }) => ({
      id, tenant, attributedAt, rate, months, pipelineStage, contactName, contactPhone
    })),
    commissions: p.commissions.map(({ id, tenant, invoice, amount, status, accruedAt }) => ({ id, tenant, invoice, amount, status, accruedAt })),
    payouts: p.payouts
  };
}

export async function registerPartnerReferral(req: Request, body: unknown) {
  const partner = await requirePartner(req);
  const input = registerReferralSchema.parse(body);
  const suffix = crypto.randomBytes(3).toString("hex");
  const baseSlug = input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 36) || "koperasi";
  const slug = `${baseSlug}-${suffix}`;
  const registrationNo = input.registrationNo || `MITRA-${suffix.toUpperCase()}`;
  const now = new Date();
  const windowEndsAt = new Date(now);
  windowEndsAt.setMonth(windowEndsAt.getMonth() + partner.commissionMonths);

  return withoutTenantScope(() =>
    db.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: input.name,
          slug,
          address: input.address,
          registrationNo,
          odsCooperativeNik: input.cooperativeNik || null,
          type: input.cooperativeType === "KSPPS" ? "SYARIAH" : "KONVENSIONAL",
          cooperativeType: input.cooperativeType,
          province: input.province,
          city: input.city,
          isActive: false
        }
      });
      const referral = await tx.tenantReferral.create({
        data: {
          tenantId: tenant.id,
          partnerId: partner.id,
          codeUsed: partner.code ?? "MITRA",
          rate: partner.commissionRate,
          months: partner.commissionMonths,
          attributedAt: now,
          windowEndsAt,
          source: "REGISTRATION",
          pipelineStage: "PENDING_CMO",
          contactName: input.staffName,
          contactPhone: input.staffPhone,
          contactEmail: input.staffEmail,
          contactNik: input.staffNik || null
        }
      });
      return { id: referral.id, tenantId: tenant.id, name: tenant.name, pipelineStage: referral.pipelineStage };
    })
  );
}

const marketingAssetInput = z.object({
  title: z.string().trim().min(2).max(150),
  category: z.enum(["Brosur", "Presentasi", "Banner", "Video", "Dokumen"]).default("Brosur"),
  url: z.string().trim().url().max(1000)
});

function toAsset(a: { id: string; title: string; category: string; url: string; sortOrder: number; createdAt: Date }): PartnerMarketingAsset {
  return { id: a.id, title: a.title, category: a.category, url: a.url, sortOrder: a.sortOrder, createdAt: a.createdAt.toISOString() };
}

export async function listAllMarketingAssets(): Promise<PartnerMarketingAsset[]> {
  const rows = await db.partnerMarketingAsset.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }] });
  return rows.map(toAsset);
}

export async function listPartnerMarketingAssets(req: Request): Promise<PartnerMarketingAsset[]> {
  await requirePartner(req);
  return listAllMarketingAssets();
}

export async function createMarketingAsset(body: unknown): Promise<PartnerMarketingAsset> {
  const input = marketingAssetInput.parse(body);
  const last = await db.partnerMarketingAsset.findFirst({ orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
  const created = await db.partnerMarketingAsset.create({
    data: { ...input, sortOrder: (last?.sortOrder ?? -1) + 1 }
  });
  return toAsset(created);
}

export async function reorderMarketingAssets(body: unknown): Promise<PartnerMarketingAsset[]> {
  const { ids } = z.object({ ids: z.array(z.string().min(1)).max(200) }).parse(body);
  await db.$transaction(
    ids.map((id, index) => db.partnerMarketingAsset.update({ where: { id }, data: { sortOrder: index } }))
  );
  return listAllMarketingAssets();
}

export async function deleteMarketingAsset(id: string): Promise<{ deleted: true }> {
  await db.partnerMarketingAsset.delete({ where: { id } });
  return { deleted: true };
}
