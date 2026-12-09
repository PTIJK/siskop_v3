// `Member` deliberately carries no `userId`/login — members are managed by
// staff (tenant_admin/accountant/teller), they do not self-service log in.
// Also deliberately carries no `unitId`: a person joins the koperasi, not the
// shop. Unit participation is auto-enrolled into the tenant's sole unit via
// `UnitMembership` at creation time (no picker UI in Phase 1).
export interface Member {
  id: string;
  tenantId: string;
  memberId: string;
  accountNumber: string;
  canonicalAccountNumber?: string | null;
  accountNumberVersion?: "LEGACY" | "V1";
  fullName: string;
  nik: string | null;
  address: string;
  birthPlace: string;
  /** ISO date, e.g. `1985-03-15`. */
  birthDate: string | null;
  occupation: string;
  ktpPhotoUrl?: string | null;
  isActive: boolean;
  identityUnverified?: boolean;
  /**
   * Related-party concentration limit (Permenkop UKM 8/2023): a pengurus/
   * pengawas member's cumulative active-loan principal is capped at 10% of
   * the tenant's modalDisetor. See lib/regulatory-config.ts (backend).
   */
  isPengurus: boolean;
  isPengawas: boolean;
  /** Koperasi pasar plan F3 — a pasar trader's kind of goods, e.g. "Sayur". Null otherwise. */
  commodity?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateMemberRequest {
  fullName: string;
  nik: string;
  address: string;
  birthPlace: string;
  /** `YYYY-MM-DD` */
  birthDate: string;
  occupation: string;
  isPengurus?: boolean;
  isPengawas?: boolean;
  commodity?: string;
}

export type UpdateMemberRequest = Partial<CreateMemberRequest>;

export interface ListMembersQuery {
  page?: number;
  limit?: number;
  search?: string;
  sortBy?: "fullName" | "memberId" | "createdAt";
  sortOrder?: "asc" | "desc";
  isActive?: boolean;
}

// ── Self-Service Registration ───────────────────────────────────────────────
// A prospective member's own submission via the public QR form — never
// creates a Member directly. A teller/admin reviews the queue and approves
// (which does create the Member, via the same ID-generation path as manual
// entry) or rejects it. See modules/members/registration.* (backend).

export type MemberRegistrationStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface MemberRegistrationRequest {
  id: string;
  tenantId: string;
  fullName: string;
  nik: string;
  address: string;
  birthPlace: string;
  /** ISO date, e.g. `1985-03-15`. */
  birthDate: string;
  occupation: string;
  phone?: string | null;
  ktpPhotoUrl?: string | null;
  status: MemberRegistrationStatus;
  rejectionReason?: string | null;
  submittedAt: string;
  reviewedAt?: string | null;
  reviewedByUserId?: string | null;
  createdMemberId?: string | null;
}

export interface ListRegistrationRequestsQuery {
  page?: number;
  limit?: number;
  status?: MemberRegistrationStatus;
}

export interface RejectRegistrationRequestInput {
  rejectionReason: string;
}

export interface SelfRegistrationLink {
  url: string;
}

/** The shared field set — same validation rules as CreateMemberRequest,
 * minus isPengurus/isPengawas (staff-only concepts a prospect doesn't set),
 * plus the optional public contact phone. */
export interface PublicMemberRegistrationInput {
  fullName: string;
  nik: string;
  address: string;
  birthPlace: string;
  /** `YYYY-MM-DD` */
  birthDate: string;
  occupation: string;
  phone?: string;
}

export interface PublicMemberRegistrationResult {
  message: string;
  /** Last 4 digits only, e.g. `************0001` — the NIK is never echoed back in full. */
  nikMasked: string;
  /** True if this NIK already belongs to a Member or another PENDING request in the tenant — informational only, never blocks submission. */
  nikWarning: boolean;
}

export interface PublicTenantBranding {
  tenantName: string;
  tenantLogoUrl: string | null;
  selfRegistrationEnabled: boolean;
}

export const KOPKAR_RAT_TENANT_ID = "cmvpy390900018h9b1zq0c87x";

export interface ProvisionalMemberIdentity {
  fullName: string;
  nik: string | null;
  address: string | null;
  birthPlace: string | null;
  birthDate: string | null;
  occupation: string | null;
}

/** A source record and any saved review corrections in the member directory. */
export interface ProvisionalMember extends ProvisionalMemberIdentity {
  temporaryId: string;
  legacyNo: string | null;
  sourceRow: number;
  revision: number;
}
