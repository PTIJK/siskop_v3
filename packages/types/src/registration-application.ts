export type RegistrationApplicationStatus = "PENDING" | "APPROVED" | "REJECTED";

/** The answer to "Jenis koperasi" on the registration form. */
export type CooperativeKind = "KSP" | "KSU";

export interface RegistrationApplicationRow {
  id: string;
  submittedAt: string;
  tenantName: string;
  /** Nomor Induk Koperasi, never a person's NIK. */
  cooperativeNik: string | null;
  cooperativeKind: CooperativeKind | null;
  operationType: "KONVENSIONAL" | "SYARIAH";
  province: string | null;
  city: string | null;
  packageName: string;
  status: RegistrationApplicationStatus;
}

export interface RegistrationApplicationList {
  items: RegistrationApplicationRow[];
  total: number;
  page: number;
  pageSize: number;
  /** Every waiting application, whatever the current filter. */
  pendingCount: number;
}

export type RegistryCheckStatus = "MATCH" | "MISMATCH" | "NOT_FOUND" | "NOT_CHECKED";

/** Everything a platform admin reviews. Nulls are fields the applicant left blank or we did not yet record. */
export interface RegistrationApplicationDetail {
  id: string;
  status: RegistrationApplicationStatus;
  submittedAt: string;
  cooperative: {
    nik: string | null;
    name: string;
    registrationNo: string;
    address: string | null;
    province: string | null;
    city: string | null;
    kind: CooperativeKind | null;
    operationType: "KONVENSIONAL" | "SYARIAH";
    firstUnitType: string | null;
    referralCode: string | null;
  };
  registry: {
    status: RegistryCheckStatus | null;
    source: "ODS" | "JATIM" | null;
    name: string | null;
    registrationNo: string | null;
  };
  admin: {
    name: string | null;
    email: string | null;
    nik: string | null;
    /** A NIK was submitted but the server key can no longer read it. */
    nikUnreadable: boolean;
  };
  package: {
    code: string;
    name: string;
    billingCycle: "MONTHLY" | "YEARLY" | null;
    /** Decimal string; the price shown at registration, not the invoice. */
    quotedAmountPerCycle: string | null;
    features: string[];
    addons: { item: string; qty: number }[];
    supportPlan: string | null;
  };
  documents: { name: string; url: string }[];
  decision: {
    decidedAt: string | null;
    decidedBy: string | null;
    reason: string | null;
    note: string | null;
  };
}

/** Standard rejection reasons (docs/approval-pendaftaran.md section 5). */
export const REJECTION_REASONS = {
  NIK_TIDAK_SESUAI: "NIK koperasi tidak sesuai",
  BADAN_HUKUM_TIDAK_VALID: "Nomor badan hukum tidak dapat diverifikasi",
  PENGURUS_TIDAK_VALID: "Data pengurus tidak dapat diverifikasi",
  PENDAFTARAN_GANDA: "Pendaftaran ganda",
  LAINNYA: "Lainnya"
} as const;

export type RejectionReason = keyof typeof REJECTION_REASONS;
