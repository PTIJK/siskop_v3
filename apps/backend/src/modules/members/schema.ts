import { z } from "zod";

// The fields a member's identity is made of, shared verbatim between staff
// entry (createMemberSchema below) and the public self-registration form
// (modules/members/public-registration.schema.ts) — one set of validation
// rules for both, per CLAUDE.md/ENGINEER-INSTRUCTIONS' "don't duplicate
// validation" guidance.
export const memberFieldsSchema = z.object({
  fullName: z.string().min(2, "Nama minimal 2 karakter"),
  nik: z.string().length(16, "NIK harus 16 digit").regex(/^\d+$/, "NIK harus berupa angka"),
  address: z.string().min(10, "Alamat harus lengkap"),
  birthPlace: z.string().min(2, "Tempat lahir wajib diisi"),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal: YYYY-MM-DD"),
  occupation: z.string().min(2, "Pekerjaan wajib diisi")
});

export const createMemberSchema = memberFieldsSchema.extend({
  accountNumber: z.never().optional(),
  canonicalAccountNumber: z.never().optional(),
  accountNumberVersion: z.never().optional(),
  isPengurus: z.boolean().default(false),
  isPengawas: z.boolean().default(false),
  // Koperasi pasar plan F3 — a pasar trader's kind of goods. Staff-only, like
  // isPengurus/isPengawas above, so it stays out of memberFieldsSchema (shared
  // with public self-registration).
  commodity: z.string().min(1).optional()
});

export const updateMemberSchema = createMemberSchema.partial().extend({ verifyIdentity: z.literal(true).optional() });

export const listMembersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().optional(),
  sortBy: z.enum(["fullName", "memberId", "createdAt"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
  isActive: z.coerce.boolean().optional(),
  identityUnverified: z.literal("true").optional()
});

export type CreateMemberInput = z.infer<typeof createMemberSchema>;
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;
export type ListMembersQueryInput = z.infer<typeof listMembersQuerySchema>;
