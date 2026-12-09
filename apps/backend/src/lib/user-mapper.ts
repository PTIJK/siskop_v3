import type { User as DbUser, Role as DbRole, UserUnit as DbUserUnit } from "@prisma/client";
import type { Permissions, User, UserRole } from "@siskop/types";
import { unauthorized } from "./errors.js";

export type UserWithRole = DbUser & { role: DbRole | null; unitAssignments: DbUserUnit[] };

/**
 * `AuthClaims.role` (coarse, fixed) is derived here, not stored — the tenant's
 * actual RBAC role (`roleId`/`permissions`, seeded per-tenant with names like
 * "Super Admin"/"Teller") is a separate, per-tenant-customizable axis. Members
 * never log in (no `Member.userId`), so "member" is never produced here.
 */
export function deriveUserRole(user: Pick<DbUser, "isPlatformAdmin"> & { role: Pick<DbRole, "name"> | null }): UserRole {
  if (user.isPlatformAdmin) return "super_admin";
  if (!user.role) throw unauthorized("Account has no workspace role");
  if (user.role.name === "Teller" || user.role.name === "Viewer" || user.role.name === "Kolektor") return "accountant";
  return "tenant_admin";
}

const noWorkspacePermissions: Permissions = {
  dashboard: {}, members: {}, savings: {}, loans: {}, reports: {}, config: {}, users: {}, roles: {}
};

export function staffPermissions(user: { isPlatformAdmin: boolean; role: { permissions: unknown } | null }): Permissions {
  if (user.isPlatformAdmin) return noWorkspacePermissions;
  if (!user.role) throw unauthorized("Account has no workspace role");
  return user.role.permissions as Permissions;
}

export function toPublicUser(user: UserWithRole): User {
  // Built field-by-field rather than by deleting passwordHash, so a column
  // added to the model later cannot leak by default.
  return {
    id: user.id,
    tenantId: user.tenantId,
    email: user.email,
    name: user.name,
    authProvider: user.authProvider,
    role: deriveUserRole(user),
    roleId: user.roleId,
    roleName: user.isPlatformAdmin ? "Platform Administrator" : user.role?.name ?? "",
    permissions: staffPermissions(user),
    unitIds: user.isPlatformAdmin ? [] : user.unitAssignments.map((a) => a.unitId),
    isActive: user.isActive,
    isPlatformAdmin: user.isPlatformAdmin,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString()
  };
}
