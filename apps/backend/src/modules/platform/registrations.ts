import type { Prisma } from "@prisma/client";
import { z } from "zod";
import type { CooperativeKind, RegistrationApplicationList } from "@siskop/types";
import { db } from "../../lib/db.js";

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
