import { z } from "zod";
import { CooperativeType, EQUITY_CLASSES } from "@siskop/types";

export const skipWorkspaceSetupSchema = z.object({ step: z.enum(["UNIT", "SAVINGS", "LOANS", "BOOKKEEPING", "CALENDAR", "TEAM", "DATA"]) }).strict();

// ── Units ────────────────────────────────────────────────────────────────────

export const createUnitSchema = z.object({
  type: z.nativeEnum(CooperativeType),
  name: z.string().min(1, "Nama unit wajib diisi")
});

export const updateUnitSchema = z.object({
  type: z.nativeEnum(CooperativeType).optional(),
  name: z.string().min(1).optional(),
  isActive: z.boolean().optional(),
  isHidden: z.boolean().optional()
});

// ── Roles ────────────────────────────────────────────────────────────────────

const modulePermissionsSchema = z.object({
  create: z.boolean().optional(),
  read: z.boolean().optional(),
  update: z.boolean().optional(),
  delete: z.boolean().optional(),
  export: z.boolean().optional()
});

const permissionsSchema = z.object({
  dashboard: modulePermissionsSchema,
  members: modulePermissionsSchema,
  savings: modulePermissionsSchema,
  loans: modulePermissionsSchema,
  reports: modulePermissionsSchema,
  config: modulePermissionsSchema,
  users: modulePermissionsSchema,
  roles: modulePermissionsSchema,
  accounting: modulePermissionsSchema.optional(),
  // Phase 2 (KSU Konsumen/Toko) — optional like `accounting`, additive.
  konsumen: modulePermissionsSchema.optional(),
  // Beban Umum (general expense entry) — optional like `accounting`/`konsumen`,
  // additive. Without this, RolesTab.tsx's "Beban Umum" toggle would silently
  // fail to persist: this schema validates POST/PUT /api/config/roles bodies.
  expenses: modulePermissionsSchema.optional(),
  // Every module the Permissions type knows must be listed here: zod drops unknown keys, and a
  // role save replaces the whole permissions blob, so a missing key is silently wiped on the next
  // save (enabling Toko used to remove Pasar). RolesTab.tsx offers all of these toggles.
  auditLog: modulePermissionsSchema.optional(),
  market: modulePermissionsSchema.optional(),
  collections: modulePermissionsSchema.optional()
});

export const createRoleSchema = z.object({
  name: z.string().min(2, "Nama role minimal 2 karakter"),
  permissions: permissionsSchema
});

export const updateRoleSchema = z.object({
  name: z.string().min(2).optional(),
  permissions: permissionsSchema.optional()
});

// ── Accounts (Chart of Accounts) ───────────────────────────────────────────────

const EQUITY_CLASS_ONLY_ON_EKUITAS = "Klasifikasi ekuitas hanya untuk akun kategori EKUITAS";

export const createAccountSchema = z
  .object({
    code: z.string().min(1, "Kode akun wajib diisi"),
    name: z.string().min(2, "Nama akun minimal 2 karakter"),
    category: z.enum(["ASET", "KEWAJIBAN", "EKUITAS", "PENDAPATAN", "BEBAN"]),
    normalBalance: z.enum(["DEBIT", "KREDIT"]),
    parentId: z.string().cuid("Parent ID tidak valid").optional(),
    isHeader: z.boolean().default(false),
    isCashEquivalent: z.boolean().default(false),
    equityClass: z.enum(EQUITY_CLASSES).optional()
  })
  .refine((data) => data.equityClass === undefined || data.category === "EKUITAS", {
    message: EQUITY_CLASS_ONLY_ON_EKUITAS,
    path: ["equityClass"]
  });

// Whether a non-null equityClass fits the account's (possibly unchanged)
// category is checked in updateAccount — this schema doesn't know the stored one.
export const updateAccountSchema = z.object({
  code: z.string().min(1).optional(),
  name: z.string().min(2).optional(),
  category: z.enum(["ASET", "KEWAJIBAN", "EKUITAS", "PENDAPATAN", "BEBAN"]).optional(),
  normalBalance: z.enum(["DEBIT", "KREDIT"]).optional(),
  parentId: z.string().cuid().nullable().optional(),
  isHeader: z.boolean().optional(),
  isCashEquivalent: z.boolean().optional(),
  isActive: z.boolean().optional(),
  equityClass: z.enum(EQUITY_CLASSES).nullable().optional()
});

// ── Account Mappings ─────────────────────────────────────────────────────────

export const upsertAccountMappingSchema = z.object({
  sourceType: z.enum(["SAVING_CONFIG", "LOAN_CONFIG", "SYSTEM"]),
  sourceId: z.string().cuid("Source ID tidak valid").optional(),
  transactionKind: z.enum([
    "DEPOSIT",
    "WITHDRAWAL",
    // Daily interest credited to a DAILY-period SavingConfig by the
    // scheduler — see lib/kol.ts's sibling job and
    // modules/savings/service.ts#runDailySavingInterestAccrual.
    "SAVING_INTEREST",
    "DISBURSEMENT",
    "PAYMENT_PRINCIPAL",
    "PAYMENT_INTEREST",
    "PAYMENT_PENALTY",
    // Phase 2 (KSU Konsumen/Toko) — posted by lib/journal.ts#postPosSale
    // under a tenant-wide SYSTEM mapping (sourceId: null), not a per-config one.
    "SALE_REVENUE",
    "SALE_COGS",
    // Kredit Anggota (member store credit) — SALE_RECEIVABLE replaces
    // SALE_REVENUE's debit side (Piutang instead of Kas) for a MEMBER_CREDIT
    // sale; MEMBER_CREDIT_REPAYMENT reverses it as the member pays down.
    "SALE_RECEIVABLE",
    "MEMBER_CREDIT_REPAYMENT",
    // A Toko restock — Dr Persediaan / Cr Kas (or Utang Usaha) via lib/journal.ts#postStockPurchase.
    "STOCK_PURCHASE"
  ]),
  debitAccountId: z.string().cuid("Akun debit tidak valid"),
  creditAccountId: z.string().cuid("Akun kredit tidak valid")
});

// ── SHU Distribution ─────────────────────────────────────────────────────────

export const upsertShuDistributionConfigSchema = z
  .object({
    jasaSimpananPercent: z.coerce.number().min(0).max(100),
    jasaPinjamanPercent: z.coerce.number().min(0).max(100),
    cadanganPercent: z.coerce.number().min(0).max(100),
    lainnyaPercent: z.coerce.number().min(0).max(100)
  })
  .refine(
    (d) => Math.abs(d.jasaSimpananPercent + d.jasaPinjamanPercent + d.cadanganPercent + d.lainnyaPercent - 100) < 0.01,
    { message: "Total persentase alokasi SHU harus 100%" }
  );

// ── Whitelabel ───────────────────────────────────────────────────────────────

export const upsertWhitelabelConfigSchema = z.object({
  customDomain: z.string().min(1).nullable().optional(),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Warna harus format hex, contoh #1D4ED8")
    .nullable()
    .optional(),
  hideBranding: z.boolean().optional(),
  emailSenderName: z.string().min(1).nullable().optional(),
  emailSenderAddress: z.string().email("Email tidak valid").nullable().optional()
});

// ── Modal Disetor ────────────────────────────────────────────────────────────

// Money stays a decimal string end to end (never a float). The pattern also
// mirrors the Decimal(15,2) column: ≤13 integer digits, ≤2 decimal places, so
// an out-of-range value is a 422 here rather than a Postgres overflow 500.
const MODAL_DISETOR_PATTERN = /^\d{1,13}(\.\d{1,2})?$/;

export const updateModalDisetorSchema = z.object({
  modalDisetor: z
    .union([z.string().trim(), z.number().finite()])
    .transform((v) => String(v))
    .refine((v) => !v.startsWith("-"), "Modal disetor tidak boleh negatif")
    .refine(
      (v) => MODAL_DISETOR_PATTERN.test(v),
      "Modal disetor harus berupa angka non-negatif (maks. 13 digit, 2 desimal)"
    )
    .nullable()
});

// ── Self Registration ───────────────────────────────────────────────────────

export const updateSelfRegistrationSchema = z.object({
  selfRegistrationEnabled: z.boolean()
});

// ── Operating calendar (hari libur & hari tutup) ─────────────────────────────

const holidayDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal: YYYY-MM-DD")
  // Reject dates that Date would silently roll over (2026-02-30 → March 2).
  .refine((v) => new Date(`${v}T00:00:00.000Z`).toISOString().startsWith(v), "Tanggal tidak valid");

export const createHolidaySchema = z.object({
  date: holidayDate,
  name: z.string().trim().min(1, "Nama hari libur wajib diisi").max(100)
});

export const importHolidaysSchema = z.object({
  holidays: z.array(createHolidaySchema).min(1).max(100)
});

export const listHolidaysQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional()
});

export const updateOperatingDaysSchema = z.object({
  closedWeekdays: z
    .array(z.number().int().min(0).max(6))
    .transform((days) => [...new Set(days)].sort((a, b) => a - b))
    .refine((days) => days.length < 7, "Minimal satu hari dalam seminggu harus buka")
});

export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;
export type ImportHolidaysInput = z.infer<typeof importHolidaysSchema>;
export type ListHolidaysQuery = z.infer<typeof listHolidaysQuerySchema>;
export type UpdateOperatingDaysInput = z.infer<typeof updateOperatingDaysSchema>;
export type CreateUnitInput = z.infer<typeof createUnitSchema>;
export type UpdateUnitInput = z.infer<typeof updateUnitSchema>;
export type CreateRoleInput = z.infer<typeof createRoleSchema>;
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;
export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
export type UpsertAccountMappingInput = z.infer<typeof upsertAccountMappingSchema>;
export type UpsertShuDistributionConfigInput = z.infer<typeof upsertShuDistributionConfigSchema>;
export type UpsertWhitelabelConfigInput = z.infer<typeof upsertWhitelabelConfigSchema>;
export type UpdateModalDisetorInput = z.infer<typeof updateModalDisetorSchema>;
export type UpdateSelfRegistrationInput = z.infer<typeof updateSelfRegistrationSchema>;
