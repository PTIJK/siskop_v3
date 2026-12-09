import { z } from "zod";
import { REFERRAL_MONTHS_MAX, REFERRAL_MONTHS_MIN, REFERRAL_RATE_MAX } from "@siskop/types";

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

/** 08… / 628… / +628…, with spaces and dashes tolerated; stored as 08…. */
export const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s.-]/g, ""))
  .refine((v) => /^(?:\+62|62|0)8\d{8,12}$/.test(v), "Nomor WhatsApp tidak valid")
  .transform((v) => v.replace(/^(?:\+62|62)/, "0"));

/**
 * Public, so strict: unknown fields are rejected and `website` is a honeypot
 * that real users never see. Commission terms are never client-supplied.
 */
export const partnerApplicationSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().toLowerCase().email().max(254),
    phone: phoneSchema,
    city: optionalText(100),
    province: optionalText(100),
    ktpNo: z.string().trim().regex(/^\d{16}$/, "NIK harus 16 digit"),
    npwp: optionalText(25),
    bankName: text(100),
    bankAccountNo: z.string().trim().regex(/^\d{5,25}$/, "Nomor rekening tidak valid"),
    bankAccountName: text(100),
    salesPlan: optionalText(1000),
    termsVersion: text(30),
    acceptTerms: z.literal(true, { errorMap: () => ({ message: "Syarat mitra harus disetujui" }) }),
    website: z.string().max(0).optional()
  })
  .strict();

const rate = z
  .string()
  .regex(/^\d(\.\d{1,4})?$/, "Komisi tidak valid")
  .refine((v) => Number(v) >= 0 && Number(v) <= Number(REFERRAL_RATE_MAX), `Komisi harus antara 0% dan ${Number(REFERRAL_RATE_MAX) * 100}%`);
const months = z.number().int().min(REFERRAL_MONTHS_MIN).max(REFERRAL_MONTHS_MAX);

export const approvePartnerSchema = z
  .object({
    code: z.string().trim().max(20).optional(),
    commissionRate: rate.optional(),
    commissionMonths: months.optional()
  })
  .strict();

export const rejectPartnerSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export const partnerListQuerySchema = z.object({ status: z.enum(["PENDING", "ACTIVE", "SUSPENDED", "REJECTED"]).optional() });

const reason = z.string().trim().min(3, "Alasan wajib diisi (minimal 3 karakter)").max(500);
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v));

/** Admin-created partners skip the public form's terms and honeypot but share its field rules. */
export const createPartnerSchema = partnerApplicationSchema
  .omit({ termsVersion: true, acceptTerms: true, website: true })
  .extend({
    code: z.string().trim().max(20).optional(),
    commissionRate: rate.optional(),
    commissionMonths: months.optional(),
    notes: optionalText(1000)
  });

export const payoutAccountSchema = z.object({
  bankName: text(100),
  bankAccountNo: z.string().trim().regex(/^\d{5,25}$/, "Nomor rekening tidak valid"),
  bankAccountName: text(100)
}).strict();

/** Rate, months and status changes need a reason; the service enforces it only when one actually changes. */
export const updatePartnerSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    phone: phoneSchema.optional(),
    city: nullableText(100),
    province: nullableText(100),
    npwp: nullableText(25),
    notes: nullableText(1000),
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
    commissionRate: rate.optional(),
    commissionMonths: months.optional(),
    reason: reason.optional()
  })
  .extend(payoutAccountSchema.partial().shape)
  .strict();

export const assignReferralSchema = z.object({ partnerId: z.string().min(1).max(40), reason }).strict();

export const updateReferralSchema = z.object({ rate: rate.optional(), months: months.optional(), reason }).strict();

const driveFolderId = z
  .string()
  .trim()
  .transform((v) => {
    if (!v) return null;
    const match = v.match(/\/folders\/([a-zA-Z0-9_-]{10,64})/);
    return match ? match[1]! : v;
  })
  .refine((v) => v === null || /^[a-zA-Z0-9_-]{10,64}$/.test(v), "Masukkan ID folder atau URL folder Google Drive yang valid.")
  .nullable()
  .optional();

export const referralSettingsSchema = z
  .object({ defaultRate: rate, defaultMonths: months, promoDriveFolderId: driveFolderId, reason })
  .strict();

export const voidCommissionSchema = z.object({ reason }).strict();

/** YYYY-MM-DD that is a real calendar date. */
const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Tanggal harus berformat YYYY-MM-DD")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, "Tanggal tidak valid");
const amount = z.string().regex(/^\d{1,13}(\.\d{1,2})?$/, "Jumlah tidak valid");

export const createPayoutSchema = z.object({ partnerId: z.string().min(1).max(40), periodEnd: calendarDate }).strict();

export const markPayoutPaidSchema = z
  .object({
    transferRef: z.string().trim().min(1, "Referensi transfer wajib diisi").max(100),
    paidAt: z.string().datetime().optional(),
    taxWithheld: amount.optional()
  })
  .strict();

export const cancelPayoutSchema = z.object({ reason: z.string().trim().min(3).max(500).optional() }).strict();

export const payoutListQuerySchema = z.object({
  status: z.enum(["DRAFT", "PAID", "CANCELLED"]).optional(),
  partnerId: z.string().min(1).max(40).optional()
});

export const statementQuerySchema = z.object({ from: calendarDate.optional(), to: calendarDate.optional() });
