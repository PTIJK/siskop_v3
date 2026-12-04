import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { ErrorCode } from "@siskop/types";
import { db } from "../../lib/db.js";
import { AppError, conflict, notFound, validationError } from "../../lib/errors.js";
import { generateMemberId, lockMemberNumbering, withNumberingRetry } from "../../lib/id-generator.js";
import { recordAudit } from "../audit-log/service.js";
import { getDefaultUnitId } from "../../lib/units.js";
import { assertQuota } from "../../lib/pricing/entitlements.js";
import { dateKey, parseDateKey, businessDate } from "../../lib/operating-calendar.js";
import { memberFieldsSchema, type CreateMemberInput, type ListMembersQueryInput, type UpdateMemberInput } from "./schema.js";

// `Prisma.$extends()`-wrapped clients (see lib/db.ts) don't carry the `omit`
// query option through their generated types, so the passwordHash column
// (added for the mobile self-service portal, see modules/member-auth) is
// kept off the wire with an explicit select instead — same technique
// savings/loans already use for the nested `member` relation.
export const memberSelect = {
  id: true,
  tenantId: true,
  memberId: true,
  accountNumber: true,
  canonicalAccountNumber: true,
  fullName: true,
  nik: true,
  address: true,
  birthPlace: true,
  birthDate: true,
  occupation: true,
  ktpPhotoUrl: true,
  isActive: true,
  identityUnverified: true,
  isPengurus: true,
  isPengawas: true,
  commodity: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true
} satisfies Prisma.MemberSelect;

export function withAccountNumberVersion<T extends { accountNumber: string; canonicalAccountNumber: string | null }>(member: T) {
  return { ...member, accountNumberVersion: member.canonicalAccountNumber === member.accountNumber ? "V1" as const : "LEGACY" as const };
}

export async function resolveMemberAccount(tenantId: string, number: string) {
  return db.$transaction(async tx => {
    const [member] = await tx.$queryRaw<{ id: string; canonicalAccountNumber: string | null }[]>`
      SELECT m.id,m."canonicalAccountNumber"
      FROM "AccountIdentifierReservation" r JOIN "Member" m ON m.id = r."memberIdSnapshot" AND m."tenantId" = r."tenantIdSnapshot"
      WHERE r.value = ${number} AND r."tenantIdSnapshot" = ${tenantId}
    `;
    if (!member) throw notFound("Anggota tidak ditemukan");
    await recordAudit(tx, { action: "member.account_resolved", entityType: "Member", entityId: member.id });
    return member;
  });
}

export async function listMembers(tenantId: string, query: ListMembersQueryInput) {
  const { page, limit, search, sortBy, sortOrder, isActive, identityUnverified } = query;
  const skip = (page - 1) * limit;

  const alias = search ? await db.$queryRaw<{ id: string }[]>`
    SELECT "memberPk" AS id FROM "MemberAccountAlias" WHERE "tenantIdSnapshot" = ${tenantId} AND value = ${search} AND "memberPk" IS NOT NULL
  ` : [];
  const where: Prisma.MemberWhereInput = {
    tenantId,
    ...(search
      ? {
          OR: [
            { fullName: { contains: search, mode: "insensitive" } },
            { nik: { contains: search } },
            { memberId: { contains: search, mode: "insensitive" } },
            { canonicalAccountNumber: { contains: search } },
            { id: { in: alias.map(row => row.id) } }
          ]
        }
      : {}),
    ...(isActive !== undefined ? { isActive } : {}),
    ...(identityUnverified && { identityUnverified: true })
  };

  const [items, total] = await Promise.all([
    db.member.findMany({ where, skip, take: limit, orderBy: { [sortBy]: sortOrder }, select: memberSelect }),
    db.member.count({ where })
  ]);

  return { items: items.map(withAccountNumberVersion), meta: { page, limit, total } };
}

export async function getMemberById(tenantId: string, id: string) {
  const member = await db.member.findFirst({
    where: { id, tenantId },
    select: {
      ...memberSelect,
      savings: { where: { isActive: true }, include: { savingConfig: true } },
      loans: {
        where: { status: { in: ["ACTIVE", "PENDING"] } },
        include: { loanConfig: true },
        take: 1,
        orderBy: { createdAt: "desc" }
      }
    }
  });

  if (!member) throw notFound("Anggota tidak ditemukan");
  return withAccountNumberVersion(member);
}

export async function createMember(tenantId: string, data: CreateMemberInput, key?: string) {
  const unitId = await getDefaultUnitId(tenantId);
  const payloadHash = key ? createHash("sha256").update(JSON.stringify(data)).digest("hex") : null;
  return withNumberingRetry(async tx => {
    await tx.$queryRaw`SELECT id FROM "TenantSubscription" WHERE "tenantId" = ${tenantId} FOR UPDATE`;
    await lockMemberNumbering(tx, tenantId);
    if (key) {
      const [previous] = await tx.$queryRaw<{ payloadHash: string; memberPk: string }[]>`
        SELECT "payloadHash","memberPk" FROM "MemberCreationRequest" WHERE "tenantId" = ${tenantId} AND key = ${key}
      `;
      if (previous) {
        if (previous.payloadHash !== payloadHash) throw conflict("Idempotency-Key sudah dipakai untuk data lain");
        const member = await tx.member.findFirst({ where: { tenantId, id: previous.memberPk }, select: memberSelect });
        if (!member) throw notFound("Anggota tidak ditemukan");
        return withAccountNumberVersion(member);
      }
    }
    await assertQuota(tx, tenantId, "MEMBERS", { lock: false });
    const duplicateNik = await tx.member.findFirst({ where: { tenantId, nik: data.nik } });
    if (duplicateNik) throw new AppError(ErrorCode.NIK_EXISTS, "NIK sudah terdaftar di koperasi ini");
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { slug: true } });
    const memberId = await generateMemberId(tenantId, tenant.slug, tx);
    const member = await tx.member.create({
      data: {
        tenantId,
        memberId,
        fullName: data.fullName,
        nik: data.nik,
        address: data.address,
        birthPlace: data.birthPlace,
        birthDate: new Date(data.birthDate),
        occupation: data.occupation,
        isActive: true,
        isPengurus: data.isPengurus,
        isPengawas: data.isPengawas,
        commodity: data.commodity ?? null
      },
      select: memberSelect
    });

    // Auto-enrolled into the tenant's sole unit — no picker UI in Phase 1
    // (CLAUDE.md rule 2b / merge plan "unit scoping").
    await tx.unitMembership.create({ data: { memberId: member.id, unitId } });

    await recordAudit(tx, {
      action: "member.create",
      entityType: "Member",
      entityId: member.id,
      after: { fullName: member.fullName, nik: member.nik, memberId: member.memberId }
    });

    if (key) await tx.$executeRaw`
      INSERT INTO "MemberCreationRequest" VALUES (${tenantId},${key},${payloadHash},${member.id})
    `;
    return withAccountNumberVersion(member);
  });
}

const memberEditableFields = (m: {
  fullName: string;
  nik: string | null;
  address: string;
  birthPlace: string;
  birthDate: Date | null;
  occupation: string;
  isPengurus: boolean;
  isPengawas: boolean;
  identityUnverified: boolean;
}) => ({
  fullName: m.fullName,
  nik: m.nik,
  address: m.address,
  birthPlace: m.birthPlace,
  birthDate: m.birthDate,
  occupation: m.occupation,
  isPengurus: m.isPengurus,
  isPengawas: m.isPengawas,
  identityUnverified: m.identityUnverified
});

export async function updateMember(tenantId: string, id: string, data: UpdateMemberInput) {
  return db.$transaction(async (tx) => {
    const member = await tx.member.findFirst({ where: { id, tenantId } });
    if (!member) throw notFound("Anggota tidak ditemukan");

    if (data.nik && data.nik !== member.nik) {
      const duplicateNik = await tx.member.findFirst({ where: { tenantId, nik: data.nik } });
      if (duplicateNik) throw new AppError(ErrorCode.NIK_EXISTS, "NIK sudah terdaftar di koperasi ini");
    }

    if (data.verifyIdentity) {
      if (!member.identityUnverified) throw validationError("Anggota ini tidak menunggu verifikasi identitas.");
      const verified = memberFieldsSchema.parse({ ...memberEditableFields(member), birthDate: member.birthDate && dateKey(member.birthDate), ...data });
      const dob = parseDateKey(verified.birthDate);
      if (!Number.isFinite(dob.valueOf()) || dateKey(dob) !== verified.birthDate || dob > businessDate()) {
        throw validationError("Tanggal lahir tidak valid.");
      }
    }

    const updated = await tx.member.update({
      where: { id, tenantId },
      data: {
        ...(data.fullName && { fullName: data.fullName }),
        ...(data.nik && { nik: data.nik }),
        ...(data.address && { address: data.address }),
        ...(data.birthPlace && { birthPlace: data.birthPlace }),
        ...(data.birthDate && { birthDate: new Date(data.birthDate) }),
        ...(data.verifyIdentity && { identityUnverified: false }),
        ...(data.occupation && { occupation: data.occupation }),
        ...(data.isPengurus !== undefined && { isPengurus: data.isPengurus }),
        ...(data.isPengawas !== undefined && { isPengawas: data.isPengawas }),
        ...(data.commodity !== undefined && { commodity: data.commodity })
      },
      select: memberSelect
    });

    await recordAudit(tx, {
      action: "member.update",
      entityType: "Member",
      entityId: id,
      before: memberEditableFields(member),
      after: memberEditableFields(updated)
    });

    return updated;
  });
}

export async function deactivateMember(tenantId: string, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const member = await tx.member.findFirst({ where: { id, tenantId } });
    if (!member) throw notFound("Anggota tidak ditemukan");

    await tx.member.update({ where: { id, tenantId }, data: { isActive: false } });
    await recordAudit(tx, {
      action: "member.deactivate",
      entityType: "Member",
      entityId: id,
      before: { isActive: member.isActive },
      after: { isActive: false }
    });
  });
}

export async function uploadMemberKtp(tenantId: string, id: string, filePath: string) {
  const member = await db.member.findFirst({ where: { id, tenantId } });
  if (!member) throw notFound("Anggota tidak ditemukan");

  return db.member.update({ where: { id, tenantId }, data: { ktpPhotoUrl: filePath }, select: memberSelect });
}
