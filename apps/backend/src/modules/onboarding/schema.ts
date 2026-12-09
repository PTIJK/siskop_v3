import { z } from "zod";
import { CooperativeType } from "@siskop/types";
import { slugSchema } from "../tenants/provision.js";
import { quoteRequestSchema } from "../pricing/schema.js";
import { citySchema, provinceCodeSchema } from "../platform/schema.js";

import { accountEmail, localAccountPassword, localAccountToken } from "../auth/local-account-email.js";
import { cooperativeNikSchema } from "./ods.js";

const RESERVED = new Set(["www", "api", "admin", "app", "static", "cdn", "localhost"]);

/**
 * Registration carries a package selection and nothing priced. quoteRequestSchema
 * is strict, so a client-supplied amount is rejected rather than ignored, and so
 * is any stray top-level price field.
 */
export const registrationSchema = z
  .object({
    subscription: quoteRequestSchema,
    tenantName: z.string().trim().min(2, "Nama koperasi minimal 2 karakter").max(150, "Nama koperasi maksimal 150 karakter"),
    // Accept older clients while the current form generates this value server-side.
    slug: slugSchema.refine((value) => !RESERVED.has(value), "Alamat workspace ini tidak tersedia").optional(),
    registrationNo: z.string().trim().min(1, "Nomor badan hukum wajib diisi").max(100, "Nomor badan hukum maksimal 100 karakter"),
    cooperativeNik: cooperativeNikSchema.optional(),
    address: z.string().trim().min(5, "Alamat koperasi minimal 5 karakter").max(500, "Alamat koperasi maksimal 500 karakter"),
    province: provinceCodeSchema.optional(),
    city: citySchema.optional(),
    type: z.enum(["SYARIAH", "KONVENSIONAL"]),
    // The form's "Jenis koperasi" answer, kept for review; units still decide what the koperasi is.
    cooperativeKind: z.enum(["KSP", "KSU"], { message: "Jenis koperasi tidak dikenal" }).optional(),
    adminName: z.string().trim().min(2, "Nama pengurus minimal 2 karakter").max(100, "Nama pengurus maksimal 100 karakter"),
    adminNik: z.string().trim().regex(/^\d{16}$/, "NIK pengurus harus 16 digit angka").optional(),
    idToken: z.string().min(1, "Sesi verifikasi akun tidak valid. Silakan ulangi.").max(10000),
    firstUnit: z.object({ type: z.nativeEnum(CooperativeType), name: z.string().trim().min(1, "Nama unit wajib diisi").max(100) }).optional(),
    // Blank means "no code"; a code that does not resolve is rejected in the service.
    referralCode: z.string().trim().max(30, "Kode mitra maksimal 30 karakter").optional()
  })
  .strict();

export const nativeRegistrationSchema = registrationSchema.omit({ idToken: true }).extend({
  credentials: z.object({ email: accountEmail, password: localAccountPassword,
    challenge: localAccountToken, code: z.string().trim().regex(/^[0-9a-f]{12}$/i) }).strict()
});

export const firebaseSignInSchema = z.object({ idToken: z.string().min(1).max(10000) });
