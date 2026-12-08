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
