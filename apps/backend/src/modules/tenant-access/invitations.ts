import { z } from 'zod'
import { accountEmail, localAccountPassword, localAccountsEnabled, readAccountEmailToken, sendAccountEmailToken } from '../auth/local-account-email.js'
import { createNativeStaffIdentity } from '../auth/native-staff-identity.js'
import { hashMigratedStaffPassword } from '../auth/staff-password-activation.js'
import { queueOrdinaryStaffTotpCleanup } from "../auth/staff-mfa.js"
import { withoutTenantScope } from "../../lib/tenant-scope.js"
import { db } from '../../lib/db.js'
import { conflict, forbidden, notFound } from '../../lib/errors.js'
import { verifyFirebaseIdentity } from '../onboarding/firebase.js'
import { assertQuota } from '../../lib/pricing/entitlements.js'
import { centralUrl } from './config.js'
import { digest, secretValue } from './service.js'
import type { MembershipInvitationResponse } from '@siskop/types'

export async function inviteMembership(tenantId: string, membershipId: string): Promise<MembershipInvitationResponse> {
  const user = await db.user.findFirst({ where: { tenantId, id: membershipId } })
  if (!user) throw notFound('Pengguna tidak ditemukan.')
  if (user.identityId || user.isPlatformAdmin) throw conflict('Akun sudah terhubung atau bukan akun koperasi.')
  const token = secretValue(),
    expiresAt = new Date(Date.now() + 48 * 3600_000)
  await db.$transaction(async (tx) => {
    await tx.membershipInvitation.updateMany({
      where: { membershipId, acceptedAt: null },
      data: { expiresAt: new Date() }
    })
    await tx.membershipInvitation.create({
      data: { membershipId, tokenHash: digest(token), email: user.email.toLowerCase(), expiresAt }
    })
  })
  return { invitationUrl: centralUrl(`/invite#token=${token}`), expiresAt: expiresAt.toISOString() }
}
async function openInvitation(token: string, email?: string) {
  const invitation = await db.membershipInvitation.findUnique({
    where: { tokenHash: digest(token) },
    include: { membership: { include: { tenant: true } } }
  })
  if (!invitation || invitation.acceptedAt || invitation.expiresAt <= new Date())
    throw forbidden('Undangan tidak valid atau kedaluwarsa.')
  const membership = invitation.membership
  const { tenant, tenantId } = membership
  if (
    (email !== undefined && invitation.email !== email) ||
    membership.email.toLowerCase() !== invitation.email ||
    !tenant?.isActive || !tenantId ||
    membership.identityId ||
    membership.isPlatformAdmin
  )
    throw forbidden('Undangan bukan untuk akun ini.')
  return { ...invitation, membership: { ...membership, tenant, tenantId } }
}

export async function sendLocalInvitation(token: string) {
  if (!localAccountsEnabled()) throw forbidden()
  const invitation = await openInvitation(token)
  await sendAccountEmailToken('invitation', invitation.email, { invitation: token })
}

export async function acceptLocalInvitation(emailToken: string, inputPassword: string) {
  const { email, invitation: token } = z.object({ email: accountEmail, invitation: z.string().regex(/^[\w-]{43}$/) })
    .parse(readAccountEmailToken('invitation', emailToken))
  const invitation = await openInvitation(token, email)
  const passwordHash = await hashMigratedStaffPassword(localAccountPassword.parse(inputPassword))
  await db.$transaction(async tx => {
    await assertQuota(tx, invitation.membership.tenantId, 'USERS')
    const used = await tx.membershipInvitation.updateMany({
      where: { id: invitation.id, acceptedAt: null, expiresAt: { gt: new Date() } },
      data: { acceptedAt: new Date() }
    })
    if (used.count !== 1) throw forbidden('Undangan sudah digunakan.')
    const credentials = await createNativeStaffIdentity(tx, email, passwordHash, new Date())
    const linked = await tx.user.updateMany({
      where: { id: invitation.membershipId, tenantId: invitation.membership.tenantId, identityId: null,
        firebaseUid: null, email: invitation.membership.email, isPlatformAdmin: false, tenant: { isActive: true } },
      data: { ...credentials, isActive: true }
    })
    if (linked.count !== 1) throw conflict('Keanggotaan berubah. Minta undangan baru.')
  })
  return { tenantName: invitation.membership.tenant.name, loginUrl: centralUrl() }
}

export async function acceptInvitation(token: string, idToken: string) {
  const proof = await verifyFirebaseIdentity(idToken)
  // Verify the intended recipient through the provider; email alone never links.
  if (!proof.emailVerified) throw forbidden('Verifikasi alamat email Anda sebelum menerima undangan.')
  const invitation = await openInvitation(token, proof.email)
  await db
    .$transaction(async (tx) => {
      if (proof.firebaseMfa) await queueOrdinaryStaffTotpCleanup(tx)
      const identity = await tx.accountIdentity.upsert({
        where: { firebaseUid: proof.uid },
        update: {},
        create: { firebaseUid: proof.uid }
      })
      if (!identity.isActive) throw forbidden('Akun tidak aktif.')
      const existing = await withoutTenantScope(() => tx.user.findUnique({ where: { identityId: identity.id } }))
      if (existing) throw conflict('Akun ini sudah terhubung ke koperasi.')
      // An invited user is inactive until accepted, so accepting is what takes the seat.
      await assertQuota(tx, invitation.membership.tenantId, 'USERS')
      const used = await tx.membershipInvitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, expiresAt: { gt: new Date() } },
        data: { acceptedAt: new Date() }
      })
      if (used.count !== 1) throw forbidden('Undangan sudah digunakan.')
      const linked = await tx.user.updateMany({
        where: {
          id: invitation.membershipId,
          tenantId: invitation.membership.tenantId,
          identityId: null,
          email: invitation.membership.email,
          isPlatformAdmin: false,
          tenant: { isActive: true }
        },
        data: { identityId: identity.id, isActive: true, passwordHash: null, authProvider: proof.provider }
      })
      if (linked.count !== 1) throw conflict('Keanggotaan berubah. Minta undangan baru.')
    })
    .catch((err: unknown) => {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2002')
        throw conflict('Akun ini sudah terhubung ke koperasi.')
      throw err
    })
  return { tenantName: invitation.membership.tenant.name, loginUrl: centralUrl() }
}
