import type { BillingCycle, PricingSelection } from "./pricing";
import type { RegisterTenantRequest } from "./user";
import type { CooperativeKind } from "./registration-application.js";

export const NEXCOOP_CONTACT_EMAIL = "Info@inovasijayakarsa.id";

export function nexcoopEmailLink(subject: string, body: string): string {
  return `mailto:${NEXCOOP_CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/**
 * What the registration page sends. The package is a selection, never a price:
 * the server re-validates it against the published catalog and recomputes.
 */
export type OnboardingRegistration = Omit<RegisterTenantRequest, "adminEmail" | "password" | "slug" | "firstUnit"> & {
  subscription: PricingSelection;
  firstUnit?: RegisterTenantRequest["firstUnit"];
  idToken: string;
  /** Optional partner code; the server rejects one that is unknown or inactive. */
  referralCode?: string;
  cooperativeNik?: string;
  province?: string;
  city?: string;
  cooperativeKind?: CooperativeKind;
  adminNik?: string;
};

export const COOPERATIVE_REGISTRY_SOURCES = { ODS: "ODS", JATIM: "data Diskop Jatim" } as const;

export interface CooperativeRegistryMatch {
  source?: keyof typeof COOPERATIVE_REGISTRY_SOURCES;
  name: string;
  registrationNo: string;
}

export function matchesCooperativeRegistry(record: CooperativeRegistryMatch, name: string, registrationNo: string): boolean {
  const normalize = (value: string) => value.trim().toUpperCase().replace(/\s+/g, " ");
  const legalNo = (value: string) => normalize(value).replace(/\s*([/.-])\s*/g, "$1");
  return normalize(record.name) === normalize(name) && legalNo(record.registrationNo) === legalNo(registrationNo);
}

export interface FirebaseSignInRequest {
  idToken: string;
}

export interface RegistrationInvoice {
  number: string;
  subtotal: string;
  /** Null when the owner has set no VAT rate; taxAmount is then "0". */
  taxRate: string | null;
  taxAmount: string;
  total: string;
  status: "OPEN" | "PAID" | "EXPIRED" | "VOID";
  dueDate: string;
}

/** Where a new koperasi's registration stands. Free registrations await trial approval. */
export interface RegistrationStatus {
  /** A platform admin has not yet decided; there is no invoice or access until then. */
  awaitingApproval: boolean;
  tenantId?: string;
  trial?: {
    state: "LEGACY" | "PENDING_APPROVAL" | "ACTIVE" | "PAYMENT_ONLY";
    endsAt: string | null;
  };
  odsVerifiedAt?: string | null;
  jatimVerifiedAt?: string | null;
  tenantName: string;
  slug: string;
  status: "PENDING_PAYMENT" | "ACTIVE" | "PAST_DUE" | "CANCELLED";
  packageName: string;
  billingCycle: BillingCycle;
  /** The invoice awaiting payment; null for a free registration. */
  invoice: RegistrationInvoice | null;
  /** The owner's bank-transfer text. Null until the owner has entered it. */
  paymentInstructions: string | null;
  /** Present once ACTIVE and tenant domains are enabled. */
  loginUrl?: string;
}

export type OnboardingSignInResponse =
  | { next: "awaiting_payment"; status: RegistrationStatus }
  | { next: "dashboard"; session: import("./user").LoginResponse };
