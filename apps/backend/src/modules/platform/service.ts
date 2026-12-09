import type { Prisma, Tenant as DbTenant, SubscriptionPackage as DbPackage } from "@prisma/client";
import type {
  CreatePlatformAdminRequest,
  PlatformAdmin,
  PlatformTenantSummary,
  SubscriptionPackage,
  Tenant,
  UpdatePlatformAdminRequest
} from "@siskop/types";
import { db } from "../../lib/db.js";
import { conflict, notFound, validationError } from "../../lib/errors.js";
import { withManagedIdentity } from "../identity-provisioning/service.js";
import { withoutTenantScope } from "../../lib/tenant-scope.js";
import { toPublicUser } from "../../lib/user-mapper.js";
import { provisionTenantInTx } from "../tenants/provision.js";
import { awaitingApproval } from "../onboarding/approval.js";
import {
  createTenantSchema,
  type CreatePackageInput,
  type CreateTenantInput,
  type UpdatePackageInput,
  type UpdateTenantStatusInput
} from "./schema.js";


function toPublicTenant(tenant: DbTenant): Tenant {
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    address: tenant.address,
    registrationNo: tenant.registrationNo,
    type: tenant.type,
    cooperativeType: tenant.cooperativeType,
    logoUrl: tenant.logoUrl,
    isActive: tenant.isActive,
    createdAt: tenant.createdAt.toISOString()
  };
}

export async function listTenants(): Promise<PlatformTenantSummary[]> {
  const [tenants, subscriptions, openRegInvoices, staffUsers, waiting] = await Promise.all([
    db.tenant.findMany({
      include: { _count: { select: { units: true, users: true } }, package: true },
      orderBy: { createdAt: "desc" }
    }),
    withoutTenantScope(() =>
      db.tenantSubscription.findMany({ select: { tenantId: true, status: true } })
    ),
    withoutTenantScope(() =>
      db.invoice.findMany({
        where: { type: "REGISTRATION", status: "OPEN" },
        select: { tenantId: true }
      })
    ),
    withoutTenantScope(() =>
      db.user.findMany({
        where: { isPlatformAdmin: false },
        select: { tenantId: true, name: true, email: true },
        distinct: ["tenantId"],
        orderBy: [{ tenantId: "asc" }, { createdAt: "asc" }]
      })
    ),
    db.registrationApplication.findMany({ where: { status: "PENDING" }, select: { tenantId: true } })
  ]);
  const waitingByTenant = new Set(waiting.map((w) => w.tenantId));

  const subStatusByTenant = new Map(subscriptions.map((s) => [s.tenantId, s.status]));
  const openRegByTenant = new Set(openRegInvoices.map((i) => i.tenantId));
  const ownerByTenant = new Map(staffUsers.map((u) => [u.tenantId, { name: u.name, email: u.email }]));

  return tenants.map((t) => {
    const owner = ownerByTenant.get(t.id);
    return {
      ...toPublicTenant(t),
      unitCount: t._count.units,
      userCount: t._count.users,
      packageId: t.packageId,
      packageName: t.package?.name ?? null,
      nextBillingDate: t.nextBillingDate?.toISOString() ?? null,
      province: t.province,
      city: t.city,
      subscriptionStatus: subStatusByTenant.get(t.id) ?? null,
      hasOpenRegistrationInvoice: openRegByTenant.has(t.id),
      trialPending: waitingByTenant.has(t.id) || Boolean(t.trialRequestedAt && !t.trialApprovedAt),
      ownerName: owner?.name ?? null,
      ownerEmail: owner?.email ?? null
    };
  });
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as Prisma.PrismaClientKnownRequestError).code === "P2002"
  );
}

/** Provisions a new koperasi and its first admin login, on behalf of a platform admin. */
export async function createTenant(input: CreateTenantInput): Promise<Tenant> {
  const data = createTenantSchema.parse(input);
  const tenant = await withManagedIdentity({ email: data.adminEmail, name: data.adminName, password: data.adminPassword }, async (identity, tx) => {
      const { tenant, roles } = await provisionTenantInTx(tx, {
        name: data.tenantName,
        slug: data.slug,
        registrationNo: data.registrationNo,
        address: data.address,
        type: data.type,
        cooperativeType: data.cooperativeType,
        firstUnit: data.firstUnit
      });

      const superAdminRole = roles.find((r) => r.name === "Super Admin");
      if (!superAdminRole) throw new Error("Super Admin role was not seeded");

      if (data.province || data.city) {
        await tx.tenant.update({ where: { id: tenant.id }, data: { province: data.province ?? null, city: data.city ?? null } });
      }

      await tx.user.create({
        data: {
          tenantId: tenant.id,
          roleId: superAdminRole.id,
          name: data.adminName,
          ...identity
        }
      });

      return tenant;
    }).catch((err: unknown) => {
      if (isUniqueViolation(err)) {
        throw conflict("A cooperative with that slug, registration number, or admin email already exists");
      }
      throw err;
    });

  return toPublicTenant(tenant);
}

/** Platform admin toggling a tenant's active status and/or assigned subscription package. */
export async function updateTenantStatus(tenantId: string, data: UpdateTenantStatusInput): Promise<Tenant> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw notFound("Koperasi tidak ditemukan");

  if ((data.packageId !== undefined || data.nextBillingDate !== undefined) &&
      await withoutTenantScope(() => db.tenantSubscription.findUnique({ where: { tenantId }, select: { id: true } }))) {
    throw validationError("Ubah paket dan tanggal tagihan melalui menu Langganan.");
  }

  if (data.isActive === true && !tenant.isActive) {
    if ((tenant.trialRequestedAt && !tenant.trialApprovedAt) || await awaitingApproval(tenantId)) {
      throw conflict("Setujui pendaftaran terlebih dahulu di menu Pendaftaran Koperasi.");
    }
    const [sub, openRegInvoice] = await withoutTenantScope(() =>
      Promise.all([
        db.tenantSubscription.findUnique({ where: { tenantId }, select: { status: true } }),
        db.invoice.findFirst({ where: { tenantId, type: "REGISTRATION", status: "OPEN" }, select: { id: true } })
      ])
    );
    if (sub?.status === "PENDING_PAYMENT" || openRegInvoice) {
      throw conflict("Koperasi belum dapat diaktifkan karena faktur pendaftaran belum lunas. Tandai lunas di menu Faktur.");
    }
  }

  if (data.packageId) {
    const pkg = await db.subscriptionPackage.findUnique({ where: { id: data.packageId } });
    if (!pkg) throw notFound("Paket langganan tidak ditemukan");
  }

  const updated = await db.tenant.update({
    where: { id: tenantId },
    data: {
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(data.packageId !== undefined ? { packageId: data.packageId } : {}),
      ...(data.nextBillingDate !== undefined ? { nextBillingDate: data.nextBillingDate } : {}),
      ...(data.province !== undefined ? { province: data.province } : {}),
      ...(data.city !== undefined ? { city: data.city } : {})
    }
  });
  return toPublicTenant(updated);
}

// ── Subscription Packages ─────────────────────────────────────────────────────

function toPublicPackage(pkg: DbPackage): SubscriptionPackage {
  return {
    id: pkg.id,
    name: pkg.name,
    price: pkg.price.toString(),
    modules: pkg.modules as SubscriptionPackage["modules"],
    maxUsers: pkg.maxUsers,
    maxMembers: pkg.maxMembers,
    maxSavingConfigs: pkg.maxSavingConfigs,
    whitelabelEnabled: pkg.whitelabelEnabled,
    customSubdomainEnabled: pkg.customSubdomainEnabled,
    isActive: pkg.isActive,
    createdAt: pkg.createdAt.toISOString()
  };
}

export async function listPackages(): Promise<SubscriptionPackage[]> {
  const packages = await db.subscriptionPackage.findMany({ orderBy: { createdAt: "asc" } });
  return packages.map(toPublicPackage);
}

export async function createPackage(data: CreatePackageInput): Promise<SubscriptionPackage> {
  const created = await db.subscriptionPackage.create({
    data: { ...data, maxSavingConfigs: data.maxSavingConfigs ?? null, isActive: true }
  });
  return toPublicPackage(created);
}

export async function updatePackage(id: string, data: UpdatePackageInput): Promise<SubscriptionPackage> {
  const pkg = await db.subscriptionPackage.findUnique({ where: { id } });
  if (!pkg) throw notFound("Paket langganan tidak ditemukan");

  const updated = await db.subscriptionPackage.update({ where: { id }, data });
  return toPublicPackage(updated);
}

export async function deactivatePackage(id: string): Promise<SubscriptionPackage> {
  const pkg = await db.subscriptionPackage.findUnique({ where: { id } });
  if (!pkg) throw notFound("Paket langganan tidak ditemukan");

  const updated = await db.subscriptionPackage.update({ where: { id }, data: { isActive: false } });
  return toPublicPackage(updated);
}

// ── Platform Admin Users ───────────────────────────────────────────────────────
//
// A platform admin has global access through isPlatformAdmin, with no cooperative membership.
//
// These are the one legitimate class of cross-tenant User query, so they run
// through withoutTenantScope() to opt out of the tenant-scope guard in
// lib/tenant-scope.ts — every other call in this module keeps the guard on.

export async function listPlatformAdmins(): Promise<PlatformAdmin[]> {
  const users = await withoutTenantScope(() =>
    db.user.findMany({
      where: { isPlatformAdmin: true },
      include: { role: true, unitAssignments: true },
      orderBy: { createdAt: "desc" }
    })
  );
  return users.map(toPublicUser);
}

export async function createPlatformAdmin(data: CreatePlatformAdminRequest): Promise<PlatformAdmin> {
  const existing = await withoutTenantScope(() =>
    db.user.findFirst({ where: { email: { equals: data.email, mode: "insensitive" }, isPlatformAdmin: true } })
  );
  if (existing) throw conflict(`Email ${data.email} sudah terdaftar sebagai platform admin`);

  const created = await withManagedIdentity(data, (identity, tx) => withoutTenantScope(async () => {
    const firebaseIdentity = identity.firebaseUid && !identity.identityId
      ? await tx.accountIdentity.create({ data: { firebaseUid: identity.firebaseUid } })
      : null;
    return tx.user.create({
      data: { name: data.name, ...identity, ...(firebaseIdentity ? { identityId: firebaseIdentity.id } : {}), isPlatformAdmin: true },
      include: { role: true, unitAssignments: true }
    });
  })).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw conflict(`Email ${data.email} sudah terdaftar sebagai platform admin`);
    throw error;
  });
  return toPublicUser(created);
}

export async function updatePlatformAdmin(id: string, data: UpdatePlatformAdminRequest): Promise<PlatformAdmin> {
  const user = await withoutTenantScope(() => db.user.findFirst({ where: { id, isPlatformAdmin: true } }));
  if (!user) throw notFound("Platform admin tidak ditemukan");

  if (data.email && data.email !== user.email) {
    if (user.firebaseUid || user.identityId) throw validationError("Email masuk dikelola melalui Firebase.");
    const duplicate = await withoutTenantScope(() =>
      db.user.findFirst({ where: { email: { equals: data.email, mode: "insensitive" }, isPlatformAdmin: true } })
    );
    if (duplicate) throw conflict(`Email ${data.email} sudah digunakan`);
  }

  const updated = await withoutTenantScope(() =>
    db.user.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.email !== undefined ? { email: data.email } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {})
      },
      include: { role: true, unitAssignments: true }
    })
  );
  return toPublicUser(updated);
}

export async function deactivatePlatformAdmin(id: string, requestingUserId: string): Promise<void> {
  const user = await withoutTenantScope(() => db.user.findFirst({ where: { id, isPlatformAdmin: true } }));
  if (!user) throw notFound("Platform admin tidak ditemukan");

  if (id === requestingUserId) {
    throw conflict("Anda tidak dapat menonaktifkan akun sendiri");
  }

  await withoutTenantScope(() => db.user.update({ where: { id }, data: { isActive: false } }));
}
