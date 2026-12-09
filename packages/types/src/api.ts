export const ErrorCode = {
  UNAUTHORIZED: "UNAUTHORIZED",
  MFA_REQUIRED: "MFA_REQUIRED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  CONFLICT: "CONFLICT",
  WORKSPACE_MOVED: "WORKSPACE_MOVED",
  RATE_LIMIT: "RATE_LIMIT",
  INTERNAL_ERROR: "INTERNAL_ERROR",
  NUMBERING_UNAVAILABLE: "NUMBERING_UNAVAILABLE",
  // Ported KSP business-rule codes (Members/Savings/Loans) — each maps to the
  // 4xx status closest to the old system's behavior; NOT_FOUND/CONFLICT above
  // are reused (with a specific message) for entity-not-found/duplicate cases
  // rather than adding one code per entity.
  NIK_EXISTS: "NIK_EXISTS",
  INSUFFICIENT_BALANCE: "INSUFFICIENT_BALANCE",
  CANNOT_WITHDRAW_POKOK: "CANNOT_WITHDRAW_POKOK",
  MEMBER_HAS_NO_POKOK_SAVING: "MEMBER_HAS_NO_POKOK_SAVING",
  TERM_EXCEEDS_MAX: "TERM_EXCEEDS_MAX",
  LOAN_NOT_ACTIVE: "LOAN_NOT_ACTIVE",
  INVALID_FILE_TYPE: "INVALID_FILE_TYPE",
  MIGRATION_FILE_INVALID: "MIGRATION_FILE_INVALID",
  MIGRATION_PREVIEW_MISMATCH: "MIGRATION_PREVIEW_MISMATCH",
  JOURNAL_ENTRY_UNBALANCED: "JOURNAL_ENTRY_UNBALANCED",
  // Phase-2 SaaS packaging — a tenant's SubscriptionPackage gates these.
  FEATURE_NOT_ENTITLED: "FEATURE_NOT_ENTITLED",
  PACKAGE_LIMIT_EXCEEDED: "PACKAGE_LIMIT_EXCEEDED",
  // Pricing V2 volume limit (members/users/saving types/loan types); details: { item, limit, used }.
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
  // Konsumen/Toko POS — "Kredit Anggota" (member store credit) eligibility.
  MEMBER_HAS_NO_ACTIVE_SAVING: "MEMBER_HAS_NO_ACTIVE_SAVING",
  MEMBER_CREDIT_LIMIT_EXCEEDED: "MEMBER_CREDIT_LIMIT_EXCEEDED",
  // Regulatory guardrails (Permenkop UKM 8/2023) — see lib/regulatory-config.ts.
  RATE_EXCEEDS_REGULATORY_CAP: "RATE_EXCEEDS_REGULATORY_CAP",
  RELATED_PARTY_LIMIT_EXCEEDED: "RELATED_PARTY_LIMIT_EXCEEDED",
  // Koperasi pasar plan (docs/2026-09-26-koperasi-pasar-dev-plan.md) F2 — installment schedule.
  RATE_NOTE_REQUIRED: "RATE_NOTE_REQUIRED",
  PAYMENT_EXCEEDS_REMAINING: "PAYMENT_EXCEEDS_REMAINING",
  // Koperasi pasar plan F4 — Kolektor & setoran.
  NOT_ASSIGNED_COLLECTOR: "NOT_ASSIGNED_COLLECTOR",
  BATCH_NOT_OPEN: "BATCH_NOT_OPEN",
  // Koperasi pasar plan F5 — Sewa & retribusi. PAYMENT_EXCEEDS_REMAINING
  // (above) is reused for a Charge overpay.
  STALL_ALREADY_OCCUPIED: "STALL_ALREADY_OCCUPIED",
  // Payment gateway not connected yet (webhook and checkout stubs).
  NOT_IMPLEMENTED: "NOT_IMPLEMENTED",
  // Subscription unpaid or missing; details: { reason, status }.
  PAYMENT_REQUIRED: "PAYMENT_REQUIRED",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ApiError {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: ApiError;
  // page/limit/total are present on paginated list endpoints (Members/
  // Savings/Loans), merged alongside timestamp/requestId in the same object.
  // totalOutstanding is specific to GET /konsumen/pos/credit (the tenant-wide
  // Piutang Anggota total, independent of the current page/search filter).
  // unreadCount is specific to GET /api/notifications.
  meta: {
    timestamp: string;
    requestId: string;
    page?: number;
    limit?: number;
    total?: number;
    totalOutstanding?: string;
    unreadCount?: number;
  };
}

export interface Paginated<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}
