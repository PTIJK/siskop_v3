import type { Prisma } from "@prisma/client";
import { z } from "zod";
import type { CooperativeKind, RegistrationApplicationDetail, RegistrationApplicationList, RegistryCheckStatus } from "@siskop/types";
import { db } from "../../lib/db.js";
import { notFound } from "../../lib/errors.js";
import { openPii } from "../../lib/pii.js";
import { withoutTenantScope } from "../../lib/tenant-scope.js";
import { recordMissedRegistrations } from "./registration-reconcile.js";

export const registrationListQuerySchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"], { message: "Status tidak dikenal" }).optional(),
  q: z.string().trim().max(150, "Pencarian maksimal 150 karakter").optional(),
  page: z.coerce.number().int().min(1, "Halaman minimal 1").default(1),
  pageSize: z.coerce.number().int().min(1).max(100, "Maksimal 100 baris per halaman").default(25)
});

/** Cross-tenant by design: mount only behind requirePlatformAdmin. */
export async function listRegistrations(
  query: z.infer<typeof registrationListQuerySchema>
): Promise<RegistrationApplicationList> {
  const { status, q, page, pageSize } = query;
  await recordMissedRegistrations();
  const where: Prisma.RegistrationApplicationWhereInput = {
    ...(status ? { status } : {}),
    ...(q ? { OR: [{ tenantName: { contains: q, mode: "insensitive" } }, { cooperativeNik: { contains: q } }] } : {})
  };
  const [rows, total, pendingCount] = await Promise.all([
    db.registrationApplication.findMany({
      where,
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize
    }),
    db.registrationApplication.count({ where }),
    db.registrationApplication.count({ where: { status: "PENDING" } })
  ]);

  return {
    items: rows.map((row) => ({
      id: row.id,
      submittedAt: row.submittedAt.toISOString(),
      tenantName: row.tenantName,
      cooperativeNik: row.cooperativeNik,
      cooperativeKind: row.cooperativeKind as CooperativeKind | null,
      operationType: row.operationType,
      province: row.province,
      city: row.city,
      packageName: row.packageName,
      status: row.status
    })),
    total,
    page,
    pageSize,
    pendingCount
  };
}

/** Every submitted field of one application. Never selects or returns credentials. */
export async function getRegistration(id: string): Promise<RegistrationApplicationDetail> {
  const row = await db.registrationApplication.findUnique({ where: { id } });
  if (!row) throw notFound("Pendaftaran tidak ditemukan");

  const addons = Object.entries((row.addons ?? {}) as Record<string, number>);
  const [features, supportPlan, decider] = await Promise.all([
    db.feature.findMany({ where: { key: { in: row.featureKeys } }, select: { key: true, name: true } }),
    row.supportPlanCode ? db.supportPlan.findUnique({ where: { code: row.supportPlanCode }, select: { name: true } }) : null,
    row.decidedById
      ? withoutTenantScope(async () =>
          db.user.findFirst({ where: { id: row.decidedById!, isPlatformAdmin: true }, select: { name: true } })
        )
      : null
  ]);
  const featureNames = new Map(features.map((f) => [f.key, f.name]));
  const nik = row.adminNikSealed ? openPii(row.adminNikSealed, row.id) : null;

  return {
    id: row.id,
    status: row.status,
    submittedAt: row.submittedAt.toISOString(),
    cooperative: {
      nik: row.cooperativeNik,
      name: row.tenantName,
      registrationNo: row.registrationNo,
      address: row.address,
      province: row.province,
      city: row.city,
      kind: row.cooperativeKind as CooperativeKind | null,
      operationType: row.operationType,
      firstUnitType: row.firstUnitType,
      referralCode: row.referralCode
    },
    registry: {
      status: row.registryStatus as RegistryCheckStatus | null,
      source: row.registrySource as "ODS" | "JATIM" | null,
      name: row.registryName,
      registrationNo: row.registryNo
    },
    admin: {
      name: row.adminName,
      email: row.adminEmail,
      nik,
      nikUnreadable: row.adminNikSealed !== null && nik === null
    },
    package: {
      code: row.packageCode,
      name: row.packageName,
      billingCycle: row.billingCycle,
      quotedAmountPerCycle: row.quotedAmountPerCycle?.toString() ?? null,
      features: row.featureKeys.map((key) => featureNames.get(key) ?? key),
      addons: addons.map(([item, qty]) => ({ item, qty })),
      supportPlan: supportPlan?.name ?? row.supportPlanCode
    },
    // Registration reads document photos on the applicant's device; nothing is uploaded.
    documents: [],
    decision: {
      decidedAt: row.decidedAt?.toISOString() ?? null,
      decidedBy: decider?.name ?? null,
      reason: row.rejectionReason,
      note: row.rejectionNote
    }
  };
}
