import { memberSelect } from "./service.js";
import { Prisma } from "@prisma/client";
import { ErrorCode } from "@siskop/types";
import { db } from "../../lib/db.js";
import { AppError, conflict, notFound } from "../../lib/errors.js";
import { generateMemberId, lockMemberNumbering, withNumberingRetry } from "../../lib/id-generator.js";
import { recordAudit } from "../audit-log/service.js";
import { getDefaultUnitId } from "../../lib/units.js";
import { assertQuota } from "../../lib/pricing/entitlements.js";
import type { ListRegistrationRequestsQueryInput, RejectRegistrationRequestInput } from "./registration.schema.js";

const registrationRequestSelect = {
  id: true,
  tenantId: true,
  fullName: true,
  nik: true,
  address: true,
  birthPlace: true,
  birthDate: true,
  occupation: true,
  phone: true,
  ktpPhotoUrl: true,
  status: true,
  rejectionReason: true,
  submittedAt: true,
  reviewedAt: true,
  reviewedByUserId: true,
  createdMemberId: true
} satisfies Prisma.MemberRegistrationRequestSelect;

/** The public URL a QR code encodes. Path-based on the app's base domain (not
 * the tenant's subdomain) — see modules/members/public-registration.routes.ts,
 * which resolves the tenant from this same :tenantSlug segment, not Host. */
export async function getSelfRegistrationLink(tenantId: string): Promise<{ url: string }> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } });
  if (!tenant) throw notFound("Tenant tidak ditemukan");

  const base = (process.env.PUBLIC_APP_URL ?? "").replace(/\/+$/, "");
  return { url: `${base}/daftar/${tenant.slug}` };
}

export async function listRegistrationRequests(tenantId: string, query: ListRegistrationRequestsQueryInput) {
  const { page, limit, status } = query;
  const skip = (page - 1) * limit;
  const where: Prisma.MemberRegistrationRequestWhereInput = { tenantId, status };

  const [items, total] = await Promise.all([
    db.memberRegistrationRequest.findMany({
      where,
      skip,
      take: limit,
      orderBy: { submittedAt: "desc" },
      select: registrationRequestSelect
    }),
    db.memberRegistrationRequest.count({ where })
  ]);

  return { items, meta: { page, limit, total } };
}

async function getPendingRequest(tenantId: string, id: string) {
  const request = await db.memberRegistrationRequest.findFirst({ where: { id, tenantId } });
  if (!request) throw notFound("Pendaftaran tidak ditemukan");
  if (request.status !== "PENDING") throw conflict("Pendaftaran ini sudah ditinjau");
  return request;
}

/**
 * Creates the Member exactly as a teller would (the same numbering allocator and default-unit enrollment as
 * members/service.ts#createMember), then marks the request APPROVED in the
 * same transaction — a request must never be left PENDING after its Member
 * already exists. Deliberately not calling createMember() directly: that
 * function opens its own transaction, and approving a request needs the
 * member insert and the request's status update to commit together.
 */
export async function approveRegistrationRequest(tenantId: string, id: string, reviewerUserId: string) {
  const unitId = await getDefaultUnitId(tenantId);
  return withNumberingRetry(async tx => {
    await tx.$queryRaw`SELECT id FROM "TenantSubscription" WHERE "tenantId" = ${tenantId} FOR UPDATE`;
    await lockMemberNumbering(tx, tenantId);
    await tx.$queryRaw`SELECT id FROM "MemberRegistrationRequest" WHERE "tenantId" = ${tenantId} AND id = ${id} FOR UPDATE`;
    const request = await tx.memberRegistrationRequest.findFirst({ where: { id, tenantId } });
    if (!request) throw notFound("Permintaan pendaftaran tidak ditemukan");
    if (request.status === "APPROVED" && request.createdMemberId) {
      return tx.member.findFirstOrThrow({ where: { tenantId, id: request.createdMemberId }, select: memberSelect });
    }
    if (request.status !== "PENDING") throw conflict("Permintaan pendaftaran sudah ditinjau");
    await assertQuota(tx, tenantId, "MEMBERS", { lock: false });
    const duplicateNik = await tx.member.findFirst({ where: { tenantId, nik: request.nik } });
    if (duplicateNik) throw new AppError(ErrorCode.NIK_EXISTS, "NIK sudah terdaftar di koperasi ini");
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { slug: true } });
    const memberId = await generateMemberId(tenantId, tenant.slug, tx);
    const member = await tx.member.create({
      data: {
        tenantId,
        memberId,
        fullName: request.fullName,
        nik: request.nik,
        address: request.address,
        birthPlace: request.birthPlace,
        birthDate: request.birthDate,
        occupation: request.occupation,
        ktpPhotoUrl: request.ktpPhotoUrl,
        isActive: true,
        isPengurus: false,
        isPengawas: false
      },
      select: memberSelect
    });

    await tx.unitMembership.create({ data: { memberId: member.id, unitId } });

    await tx.memberRegistrationRequest.update({
      where: { id: request.id, tenantId },
      data: {
        status: "APPROVED",
        reviewedAt: new Date(),
        reviewedByUserId: reviewerUserId,
        createdMemberId: member.id
      }
    });

    await recordAudit(tx, {
      action: "member_registration.approve",
      entityType: "MemberRegistrationRequest",
      entityId: id,
      after: { status: "APPROVED", memberId: member.id }
    });
    return member;
  });
}

export async function rejectRegistrationRequest(
  tenantId: string,
  id: string,
  reviewerUserId: string,
  data: RejectRegistrationRequestInput
) {
  await getPendingRequest(tenantId, id);

  return db.memberRegistrationRequest.update({
    where: { id, tenantId, status: "PENDING" },
    data: {
      status: "REJECTED",
      rejectionReason: data.rejectionReason,
      reviewedAt: new Date(),
      reviewedByUserId: reviewerUserId
    },
    select: registrationRequestSelect
  }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      throw conflict("Pendaftaran ini sudah ditinjau");
    }
    throw error;
  });
}
