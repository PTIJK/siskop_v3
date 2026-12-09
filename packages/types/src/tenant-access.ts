export interface TenantMembershipSummary {
  tenantId: string
  membershipId: string
  name: string
  slug: string
  logoUrl: string | null
  roleName: string
}
export interface TenantMembershipPage {
  items: TenantMembershipSummary[]
  total: number
  filteredTotal: number
  page: number
}
export interface StaffTenantRedirect {
  next: 'tenant_redirect'
  /** Retained for clients using the original browser-bound handoff. */
  startUrl: string
  /** Present when the backend supports direct form handoff. */
  handoff?: { attempt: string }
}
export type StaffLoginResult =
  | StaffTenantRedirect
  | { next: 'no_access' }
  | { next: 'dashboard'; session: import('./user.js').LoginResponse }
  | { next: 'awaiting_payment'; status: import('./onboarding.js').RegistrationStatus }
export type LocalStaffLoginResult = (StaffLoginResult & { recoveryCodes?: string[] })
  | { next: 'change_password'; enrollment: { challenge: string; secret: string; url: string } | null }
  | { next: 'authenticator_code' }
  | { next: 'setup_authenticator'; enrollment: { challenge: string; secret: string; url: string } }
export type StaffPasswordMigrationResult = (StaffLoginResult & { recoveryCodes: string[] })
  | { next: 'legacy_login' }
  | { next: 'setup_authenticator'; enrollment: { challenge: string; secret: string; url: string } }
export interface TenantAccessConfig {
  localAccounts?: boolean
  legacyFirebase?: boolean
  enabled: boolean
  switching: boolean
  centralUrl: string
  localStaffPassword?: boolean
  localStaffTotp?: boolean
  staffPasswordMigration?: boolean
}
export interface MembershipInvitationResponse {
  invitationUrl: string
  expiresAt: string
}
