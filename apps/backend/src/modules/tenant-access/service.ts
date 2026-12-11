import { createHash, randomBytes } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { Permissions, TenantMembershipPage } from '@siskop/types'
import { db } from '../../lib/db.js'
import { withoutTenantScope } from '../../lib/tenant-scope.js'
import { forbidden, unauthorized } from '../../lib/errors.js'
import { getEffectiveUnitIds } from '../../lib/unit-access.js'
import { assertStaffMfa } from '../auth/staff-mfa.js'
import { deriveUserRole } from '../../lib/user-mapper.js'
import { sessionFor } from '../auth/service.js'
import { assertFirebaseSession, verifyFirebaseIdentity } from '../onboarding/firebase.js'
import { stagingLocalIdentityEnabled } from '../onboarding/staging-local.js'
import { trialAccess } from '../onboarding/trial.js'
import { awaitingApproval } from '../onboarding/approval.js'
import { status as registrationStatus } from '../onboarding/service.js'
import { centralUrl, tenantOrigin } from './config.js'
import { migrateStaffPassword } from '../auth/staff-password-migration.js'
import { assertLocalStaffSession, authenticateStaffPassword, hasMigratedStaffPassword, replaceStaffTemporaryPassword } from '../auth/staff-password-activation.js'

export const secretValue = () => randomBytes(32).toString('base64url')
export const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
const future = (ms: number) => new Date(Date.now() + ms)
const include = { role: true, unitAssignments: true, tenant: true } as const

function isWorkspaceMember<T extends { isPlatformAdmin: boolean; tenantId: string | null; tenant: unknown; role: unknown }>(
  user: T | null | undefined
): user is T & { tenantId: string; tenant: NonNullable<T['tenant']>; role: NonNullable<T['role']> } {
  return !!user && !user.isPlatformAdmin && !!user.tenantId && !!user.tenant && !!user.role
}

export async function identitySession(token: string | undefined) {
  if (!token) throw unauthorized()
  const session = await db.identitySession.findUnique({
    where: { tokenHash: digest(token) },
    include: { identity: true }
  })
  return validateIdentitySession(session)
}
async function validateIdentitySession(
  session: Prisma.IdentitySessionGetPayload<{ include: { identity: true } }> | null
) {
  if (
    !session ||
    !session.identity.isActive ||
    session.expiresAt <= new Date() ||
    session.lastSeenAt.getTime() < Date.now() - 30 * 60_000
  )
    throw unauthorized('Sesi pemilihan koperasi berakhir. Silakan masuk kembali.')
  if (session.localPasswordVersion) await assertLocalStaffSession(session.identity.firebaseUid, session.localPasswordVersion, session.firebaseMfa)
  else await assertFirebaseSession(session.identity.firebaseUid, session.authTime)
  await db.identitySession.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
  return session
}
function eligibleWhere(identityId: string): Prisma.UserWhereInput {
  return {
    identityId,
    identity: { isActive: true },
    isActive: true,
    isPlatformAdmin: false,
    tenant: { isActive: true },
    // Match getEffectiveUnitIds: explicit assignments, otherwise active tenant units.
    OR: [
      { unitAssignments: { some: {} } },
      { unitAssignments: { none: {} }, tenant: { units: { some: { isActive: true } } } }
    ]
  }
}
export async function memberships(identityId: string, search = '', page = 1): Promise<TenantMembershipPage> {
  const eligible = eligibleWhere(identityId)
  const filtered: Prisma.UserWhereInput = {
    AND: [
      eligible,
      ...(search
        ? [
            {
              tenant: {
                OR: [
                  { name: { contains: search, mode: 'insensitive' as const } },
                  { slug: { contains: search, mode: 'insensitive' as const } }
                ]
              }
            }
          ]
        : [])
    ]
  }
  // Global discovery is constrained to the verified identity; SQL paginates before loading rows.
  return withoutTenantScope(() =>
    db.$transaction(
      async (tx) => {
        const total = await tx.user.count({ where: eligible })
        const filteredTotal = search ? await tx.user.count({ where: filtered }) : total
        const users = await tx.user.findMany({
          where: filtered,
          include: { tenant: true, role: true },
          orderBy: [{ tenant: { name: 'asc' } }, { id: 'asc' }],
          skip: (page - 1) * 20,
          take: 20
        })
        return {
          total,
          filteredTotal,
          page,
          items: users.filter(isWorkspaceMember).map((u) => ({
            tenantId: u.tenantId,
            membershipId: u.id,
            name: u.tenant.name,
            slug: u.tenant.slug,
            logoUrl: u.tenant.logoUrl,
            roleName: u.role.name
          }))
        }
      },
      { isolationLevel: 'RepeatableRead' }
    )
  )
}
export async function selectTenant(
  session: Awaited<ReturnType<typeof identitySession>>,
  tenantId: string,
  expectedMembershipId?: string
) {
  const user = await withoutTenantScope(() =>
    db.user.findFirst({ where: { AND: [eligibleWhere(session.identityId), { tenantId }] }, include })
  )
  if (!isWorkspaceMember(user) || (expectedMembershipId && user.id !== expectedMembershipId))
    throw forbidden('Akun ini tidak cocok dengan akses yang dipilih. Masuk dengan akun yang membuka pemilih koperasi.')
  const attempt = await db.tenantLoginAttempt.create({
    data: {
      identitySessionId: session.id,
      membershipId: user.id,
      origin: tenantOrigin(user.tenant.slug),
      expiresAt: future(5 * 60_000)
    }
  })
  return {
    next: 'tenant_redirect' as const,
    startUrl: `${attempt.origin}/auth/start?attempt=${attempt.id}`,
    // Cloudflare Access needs a tenant GET before the browser can send a protected POST.
    ...(stagingLocalIdentityEnabled() ? {} : { handoff: { attempt: attempt.id } })
  }
}
export async function login(idToken: string) {
  const proof = await verifyFirebaseIdentity(idToken)
  if (proof.provider === 'password' && await hasMigratedStaffPassword(proof.uid))
    throw unauthorized('Gunakan kata sandi NexKop untuk masuk.')
  return beginLogin(proof)
}

export async function migrateAndLoginWithStaffPassword(input: unknown) {
  const migrated = await migrateStaffPassword(input)
  if (migrated.next) return { result: migrated, token: undefined }
  return { ...await beginLogin(migrated.proof), recoveryCodes: migrated.recoveryCodes }
}

export async function loginWithStaffPassword(input: unknown, resume?: { tenantId?: string }) {
  const proof = await authenticateStaffPassword(input)
  if (proof.next) return { result: proof, token: undefined }
  const response = await beginLogin(proof, resume)
  return proof.recoveryCodes ? { ...response, recoveryCodes: proof.recoveryCodes } : response
}

export async function activateAndLoginWithStaffPassword(input: unknown) {
  const { proof, recoveryCodes } = await replaceStaffTemporaryPassword(input)
  return { ...await beginLogin(proof), recoveryCodes }
}

async function beginLogin(proof: { uid: string; authTime: number; firebaseMfa: boolean; localPasswordVersion?: Date }, resume?: { tenantId?: string }) {
  const identity = await db.accountIdentity.findUnique({ where: { firebaseUid: proof.uid } })
  if (!identity) return { result: { next: 'no_access' as const } }
  if (!identity.isActive) throw unauthorized('Akun tidak aktif.')
  const bindings = await withoutTenantScope(() =>
    db.user.findMany({ where: { identityId: identity.id }, include, take: 2 })
  )
  if (bindings.length > 1) throw forbidden('Akun terhubung ke beberapa koperasi. Hubungi pengelola koperasi.')
  const user = bindings.find((binding) => binding.isActive)
  const member = isWorkspaceMember(user) ? user : null
  if (resume && (!member || member.role.name !== 'Super Admin' ||
      (resume.tenantId && member.tenantId !== resume.tenantId))) throw unauthorized()
  if (user && !user.isPlatformAdmin && !member) throw unauthorized()
  if (member) {
    const access = trialAccess(member.tenant)
    const registration = resume || access === 'PENDING_APPROVAL' || access === 'PAYMENT_ONLY' || await awaitingApproval(member.tenantId)
      ? await db.tenantSubscription.findFirst({ where: { tenantId: member.tenantId, createdVia: 'REGISTRATION' }, select: { id: true } })
      : null
    if (resume && !registration) throw unauthorized()
    if (registration) return { result: { next: 'awaiting_payment' as const, tenantId: member.tenantId, status: await registrationStatus(member.tenantId) } }
  }
  if (user?.isPlatformAdmin)
    return { result: { next: 'dashboard' as const, session: await sessionFor(user, proof.authTime, proof.firebaseMfa, proof.localPasswordVersion) } }
  if (member?.tenant.isActive)
    await assertStaffMfa(deriveUserRole(member), member.role.permissions as unknown as Permissions, proof.firebaseMfa, proof.localPasswordVersion !== undefined && member.authProvider === "google.com")
  await db.identitySession.deleteMany({
    where: { OR: [{ expiresAt: { lt: new Date() } }, { lastSeenAt: { lt: new Date(Date.now() - 30 * 60_000) } }] }
  })
  await db.tenantLoginAttempt.deleteMany({ where: { expiresAt: { lt: new Date() } } })
  const token = secretValue()
  const session = await db.identitySession.create({
    data: {
      tokenHash: digest(token),
      identityId: identity.id,
      authTime: Math.floor(proof.authTime),
      firebaseMfa: proof.firebaseMfa === true,
      localPasswordVersion: proof.localPasswordVersion,
      expiresAt: future(8 * 60 * 60_000)
    },
    include: { identity: true }
  })
  const available = await memberships(identity.id)
  if (available.total === 1) return { token, result: await selectTenant(session, available.items[0]!.tenantId) }
  const pending = await withoutTenantScope(() =>
    db.user.findFirst({
      where: { identityId: identity.id, isActive: true, tenant: { subscription: { status: 'PENDING_PAYMENT' } } }
    })
  )
  if (pending?.tenantId)
    return { token, result: { next: 'awaiting_payment' as const, tenantId: pending.tenantId, status: await registrationStatus(pending.tenantId) } }
  return { token, result: { next: 'no_access' as const } }
}
async function attemptFor(id: string, origin?: string) {
  const attempt = await db.tenantLoginAttempt.findUnique({
    where: { id },
    include: { membership: { include }, identitySession: { include: { identity: true } } }
  })
  if (!attempt || attempt.consumedAt || attempt.expiresAt <= new Date())
    throw unauthorized('Tautan masuk kedaluwarsa. Silakan ulangi.')
  if (origin && origin !== attempt.origin) throw forbidden('Alamat koperasi tidak cocok.')
  const u = attempt.membership
  if (
    !isWorkspaceMember(u) ||
    !u.isActive ||
    !u.tenant.isActive ||
    u.identityId !== attempt.identitySession.identityId ||
    tenantOrigin(u.tenant.slug) !== attempt.origin ||
    !(await getEffectiveUnitIds(u.id, u.tenantId)).length
  )
    throw forbidden('Akses atau alamat koperasi berubah. Silakan masuk kembali.')
  await validateIdentitySession(attempt.identitySession)
  return { ...attempt, membership: u }
}
export async function startAttempt(id: string, origin: string) {
  await attemptFor(id, origin)
  const binding = secretValue(),
    verifier = secretValue(),
    state = secretValue()
  const changed = await db.tenantLoginAttempt.updateMany({
    where: { id, bindingHash: null, codeHash: null, consumedAt: null },
    data: { bindingHash: digest(binding), challenge: digest(verifier), stateHash: digest(state) }
  })
  if (changed.count !== 1) throw unauthorized('Tautan sudah dibuka. Silakan ulangi proses masuk.')
  return { binding: `${binding}.${verifier}`, authorizeUrl: centralUrl(`/auth/authorize#attempt=${id}&state=${state}`) }
}
export async function authorizeAttempt(
  id: string,
  state: string,
  session: Awaited<ReturnType<typeof identitySession>>
) {
  const attempt = await attemptFor(id)
  if (session.id !== attempt.identitySessionId || attempt.stateHash !== digest(state) || !attempt.bindingHash)
    throw unauthorized()
  const code = secretValue()
  const changed = await db.tenantLoginAttempt.updateMany({
    where: { id, codeHash: null, consumedAt: null },
    data: { codeHash: digest(code), codeExpiresAt: future(60_000) }
  })
  if (changed.count !== 1) throw unauthorized('Tautan sudah digunakan. Silakan ulangi.')
  return { callbackUrl: `${attempt.origin}/auth/callback#attempt=${id}&state=${state}&code=${code}` }
}

/** Issued only by a same-origin central form POST with the initiating identity cookie.
 * Direct tickets have a code but no browser-binding fields; the two protocols
 * cannot convert into one another after either has started.
 */
export async function issueDirectTicket(id: string, session: Awaited<ReturnType<typeof identitySession>>) {
  const attempt = await attemptFor(id)
  if (attempt.identitySessionId !== session.id) throw unauthorized()
  const code = secretValue()
  const changed = await db.tenantLoginAttempt.updateMany({
    where: { id, bindingHash: null, stateHash: null, challenge: null, codeHash: null, consumedAt: null },
    data: { codeHash: digest(code), codeExpiresAt: future(60_000) }
  })
  if (changed.count !== 1) throw unauthorized('Tautan sudah digunakan. Silakan ulangi.')
  return { action: `${attempt.origin}/api/tenant-access/accept`, attempt: id, code }
}

/** Only the form receiver may call this, after checking the exact central Origin.
 * Possession of a ticket alone is deliberately insufficient at the HTTP boundary.
 */
export async function acceptDirectTicket(id: string, code: string, origin: string) {
  const attempt = await attemptFor(id, origin)
  if (attempt.bindingHash || attempt.stateHash || attempt.challenge ||
      attempt.codeHash !== digest(code) || !attempt.codeExpiresAt || attempt.codeExpiresAt <= new Date())
    throw unauthorized()
  return consumeAttempt(attempt)
}

export async function redeemAttempt(
  id: string,
  code: string,
  state: string,
  cookie: string | undefined,
  origin: string
) {
  const attempt = await attemptFor(id, origin)
  const [binding, verifier] = (cookie ?? '').split('.')
  if (
    !binding ||
    !verifier ||
    digest(binding) !== attempt.bindingHash ||
    digest(verifier) !== attempt.challenge ||
    digest(state) !== attempt.stateHash ||
    digest(code) !== attempt.codeHash ||
    !attempt.codeExpiresAt ||
    attempt.codeExpiresAt <= new Date()
  )
    throw unauthorized()
  return consumeAttempt(attempt)
}

async function consumeAttempt(attempt: Awaited<ReturnType<typeof attemptFor>>) {
  // Derive permissions before consuming; the transactional conditional update allows one winner.
  const localVersion = attempt.identitySession.localPasswordVersion ?? undefined
  const session = await sessionFor(attempt.membership, localVersion ? undefined : attempt.identitySession.authTime,
    attempt.identitySession.firebaseMfa, localVersion)
  await db.$transaction(async (tx) => {
    const changed = await tx.tenantLoginAttempt.updateMany({
      where: {
        id: attempt.id,
        consumedAt: null,
        codeExpiresAt: { gt: new Date() },
        expiresAt: { gt: new Date() },
        membership: {
          isActive: true,
          identityId: attempt.identitySession.identityId,
          tenant: { isActive: true, slug: attempt.membership.tenant.slug }
        }
      },
      data: { consumedAt: new Date() }
    })
    if (changed.count !== 1) throw unauthorized()
    await tx.user.update({
      where: { id: attempt.membershipId, tenantId: attempt.membership.tenantId },
      data: { lastLoginAt: new Date() }
    })
  })
  return session
}
export async function logout(token: string | undefined) {
  if (token) await db.identitySession.deleteMany({ where: { tokenHash: digest(token) } })
}
