export type TenantType = "SYARIAH" | "KONVENSIONAL";

export interface Tenant {
  id: string;
  name: string;
  /**
   * Hostname-safe identifier used as the login subdomain: `demo` serves
   * `demo.localhost:3000`. Resolved from the request's `Host` header
   * (`slugFromHost`), never from the request body.
   */
  slug: string;
  address: string;
  /** Official cooperative registry number, e.g. `KOP/001/DEMO/2020`. */
  registrationNo: string;
  type: TenantType;
  /** Display label (e.g. "Koperasi Simpan Pinjam") — not the same axis as CooperativeUnit.type. */
  cooperativeType: string;
  logoUrl?: string | null;
  isActive: boolean;
  createdAt: string;
}

export type DomainStatus = "PENDING" | "VERIFIED" | "FAILED";

/** A tenant's whitelabel branding config — gated behind the SubscriptionPackage.whitelabelEnabled entitlement (writes only). */
export interface WhitelabelConfig {
  id: string;
  tenantId: string;
  customDomain: string | null;
  domainStatus: DomainStatus;
  primaryColor: string | null;
  hideBranding: boolean;
  emailSenderName: string | null;
  emailSenderAddress: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertWhitelabelConfigRequest {
  customDomain?: string | null;
  primaryColor?: string | null;
  hideBranding?: boolean;
  emailSenderName?: string | null;
  emailSenderAddress?: string | null;
}

export type TenantSetupStep = "UNIT" | "CAPITAL" | "SAVINGS" | "LOANS" | "BOOKKEEPING" | "CALENDAR" | "TEAM" | "DATA";

export interface WorkspaceSetup {
  setupStep: TenantSetupStep | null;
  /** Optional while older API deployments are still serving the guide. */
  completedSteps?: TenantSetupStep[];
  unavailableSteps?: TenantSetupStep[];
}

export interface SkipWorkspaceSetupRequest {
  step: Exclude<TenantSetupStep, "CAPITAL" | "DATA">;
}

export interface OpeningBooksReview {
  mode: "fresh" | "reconcile";
  members: number;
  savings: string;
  principal: string;
  loansWithoutSchedule: number;
  journalVersion: number;
  approvers: "not_required" | "ready" | "missing" | "unavailable" | "trial_limited";
}

/** Permenkop UKM No. 2/2024 Pasal 12 mandatory-audit threshold (Rp5 miliar) compliance field. */
export interface ModalDisetorInfo {
  /** Decimal string, e.g. "5000000000". */
  modalDisetor: string | null;
  /** The regulatory threshold as a decimal string — the backend owns it, not the UI. */
  auditThreshold: string;
  /** modalDisetor >= auditThreshold. */
  auditRequired: boolean;
  auditThresholdNotifiedAt: string | null;
}

export interface UpdateModalDisetorRequest {
  /** Decimal string (a JSON number is also accepted); at most 2 decimal places. */
  modalDisetor: string | null;
}

/** Gates POST /api/public/register/:tenantSlug, the QR self-registration form. */
export interface SelfRegistrationConfig {
  selfRegistrationEnabled: boolean;
}
