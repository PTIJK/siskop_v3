import express from 'express'
import { firebaseHosting } from '../src/hosting/firebase.js'
import { createHash, createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { db } from '../src/lib/db.js'
import { selectTenant } from '../src/modules/tenant-access/service.js'
import { inviteMembership, acceptInvitation } from '../src/modules/tenant-access/invitations.js'
import { assertFirebaseSession, verifyFirebaseIdentity } from '../src/modules/onboarding/firebase.js'
import { registerTenant } from '../src/modules/auth/service.js'
import { unauthorized } from '../src/lib/errors.js'
import { withoutTenantScope } from '../src/lib/tenant-scope.js'
import { hashMigratedStaffPassword, issueGoogleStaffTemporaryPassword } from '../src/modules/auth/staff-password-activation.js'
import { openTotp, totpAt } from '../src/modules/auth/local-totp.js'
import { verifyAccessToken } from '../src/middleware/auth.js'
import { verifyFinancialActor } from '../src/modules/financial-approval/service.js'
import { consumeVerification } from '../src/modules/auth/fresh-verification.js'

vi.mock('../src/modules/onboarding/firebase.js', () => ({
  verifyFirebaseIdentity: vi.fn(async (uid: string) => ({
    uid: uid === "mfa-person-uid" ? "person-uid" : uid,
    email: 'person@test.example',
    provider: 'google.com',
    authTime: Math.floor(Date.now() / 1000),
    emailVerified: true,
    firebaseMfa: uid === "mfa-person-uid"
  })),
  assertFirebaseSession: vi.fn(async () => {})
}))
const base = 'koperasi.inovasijayakarsa.id'
const key = 'test-tenant-access-gateway-secret-32-characters'
const central = 'https://siskop-d0f8c.web.app'
const app = createApp()
function signed(method: string, path: string, slug = 'alpha') {
  const host = `${slug}.${base}`,
    time = String(Date.now())
  return {
    'x-siskop-host': host,
    'x-siskop-time': time,
    'x-siskop-signature': createHmac('sha256', key).update([time, method, path, host].join('\n')).digest('base64url'),
    Origin: `https://${host}`
  }
}
const cookie = (res: request.Response) =>
  (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ')
const register = (slug: string) =>
  registerTenant({
    tenantName: slug,
    slug,
    registrationNo: slug,
    address: 'Jakarta',
    type: 'KONVENSIONAL',
    adminName: 'Staff',
    adminEmail: `${slug}@test.example`,
    password: 'Test-only-123',
    firstUnit: { type: 'KSP', name: 'Simpan pinjam' }
  })
beforeEach(async () => {
  if (!new URL(process.env.DATABASE_URL ?? 'postgresql://localhost/missing').pathname.endsWith('_test'))
    throw new Error('Use an isolated _test database.')
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('JWT_SECRET', 'test-secret')
  vi.stubEnv('JWT_REFRESH_SECRET', 'test-refresh')
  vi.stubEnv('TENANT_BASE_DOMAIN', base)
  vi.stubEnv('TENANT_DOMAINS_ENABLED', 'true')
  vi.stubEnv('TENANT_LOGIN_SELECTION_ENABLED', 'true')
  vi.stubEnv('TENANT_SWITCHING_ENABLED', 'true')
  vi.stubEnv('TENANT_GATEWAY_SECRET', key)
  vi.stubEnv('PUBLIC_APP_URL', central)
  await db.tenant.deleteMany({})
  await db.accountIdentity.deleteMany({})
})
afterEach(() => vi.unstubAllEnvs())
async function fixtures() {
  const a = await register('alpha')
  const b = await register('beta')
  const identity = await db.accountIdentity.create({ data: { firebaseUid: 'person-uid' } })
  await db.user.update({
    where: { id: a.user.id, tenantId: a.user.tenantId },
    data: { identityId: identity.id, firebaseUid: 'person-uid' }
  })
  return { a, b, identity }
}
async function login() {
  return request(app).post('/api/tenant-access/login').set('Origin', central).send({ idToken: 'person-uid' })
}
async function prepare(roleName?: string) {
  const f = await fixtures()
  if (roleName) {
    const role = await db.role.findFirstOrThrow({ where: { tenantId: f.a.user.tenantId, name: roleName } })
    await db.user.update({ where: { id: f.a.user.id, tenantId: f.a.user.tenantId }, data: { roleId: role.id } })
  }
  const response = await login()
  expect(response.status).toBe(200)
  const attempt = new URL(response.body.data.startUrl).searchParams.get('attempt')
  const path = '/api/tenant-access/start'
  const started = await request(app).post(path).set(signed('POST', path)).send({ attempt })
  expect(started.status).toBe(200)
  const state = new URLSearchParams(new URL(started.body.data.authorizeUrl).hash.slice(1)).get('state')
  const auth = await request(app)
    .post('/api/tenant-access/authorize')
    .set('Origin', central)
    .set('Cookie', cookie(response))
    .send({ attempt, state })
  expect(auth.status).toBe(200)
  const code = new URLSearchParams(new URL(auth.body.data.callbackUrl).hash.slice(1)).get('code')
  return { ...f, attempt, state, code, binding: cookie(started) }
}
describe('tenant selection and browser-bound handoff', () => {
  it('redirects a single-tenant Teller to its slug and keeps the Teller role after handoff', async () => {
    const p = await prepare('Teller')
    const role = await db.role.findFirstOrThrow({ where: { tenantId: p.a.user.tenantId, name: 'Teller' } })
    const config = await request(app).get('/api/tenant-access/config')
    expect(config.body.data.enabled).toBe(true)
    const path = '/api/tenant-access/redeem'
    const res = await request(app).post(path).set(signed('POST', path)).set('Cookie', p.binding)
      .send({ attempt: p.attempt, state: p.state, code: p.code })
    expect(res.status).toBe(200)
    expect(res.body.data.user).toMatchObject({ tenantId: p.a.user.tenantId, roleId: role.id, roleName: 'Teller' })
    expect(res.body.data.user.permissions).toEqual(role.permissions)
  })
  it('auto-selects one membership without issuing a central tenant session', async () => {
    await fixtures()
    const res = await login()
    expect(res.status).toBe(200)
    expect(res.body.data.next).toBe('tenant_redirect')
    expect(new URL(res.body.data.startUrl).host).toBe(`alpha.${base}`)
    expect(res.body.data.session).toBeUndefined()
    expect(cookie(res)).not.toMatch(/siskop_refresh_token=[^;]/)
  })
  it('starts with a tenant navigation on Cloudflare Access staging', async () => {
    const { a, identity } = await fixtures()
    await login().then(response => expect(response.status).toBe(200))
    const session = await db.identitySession.findFirstOrThrow({
      where: { identityId: identity.id }, include: { identity: true }
    })
    const stagingOrigin = 'https://nextcoop.tech'
    vi.stubEnv('PUBLIC_APP_URL', stagingOrigin)
    vi.stubEnv('TENANT_BASE_DOMAIN', 'nextcoop.tech')
    vi.stubEnv('IDENTITY_PROVIDER', 'staging-local')
    vi.stubEnv('SISKOP_HOSTING', 'hostinger-staging')
    vi.stubEnv('STAGING_IDENTITY_SECRET', 'test-staging-identity-secret-32-characters')
    vi.stubEnv('FIREBASE_PROJECT_ID', '')
    vi.stubEnv('FIREBASE_AUTH_EMULATOR_HOST', '')
    vi.stubEnv('FIREBASE_ACCOUNT_PROVISIONING_ENABLED', 'false')
    const response = await selectTenant(session, a.user.tenantId)
    expect(response).toMatchObject({
      next: 'tenant_redirect',
      startUrl: expect.stringMatching(/^https:\/\/alpha\.nextcoop\.tech\/auth\/start\?attempt=/)
    })
    expect(response.handoff).toBeUndefined()
  })
  it('lists only eligible memberships and rejects an unowned selection', async () => {
    const { b } = await fixtures()
    const res = await login()
    const memberships = await request(app).get('/api/tenant-access/memberships').set('Cookie', cookie(res))
    expect(memberships.body.data.total).toBe(1)
    const rejected = await request(app)
      .post('/api/tenant-access/select')
      .set('Origin', central)
      .set('Cookie', cookie(res))
      .send({ tenantId: b.user.tenantId })
    expect(rejected.status).toBe(403)
  })
  it('rejects duplicate staff email across koperasi regardless of case, and rejects duplicate identity', async () => {
    const { a, b, identity } = await fixtures()
    const where = { id: b.user.id, tenantId: b.user.tenantId }
    await expect(db.user.update({ where, data: { email: a.user.email.toUpperCase() } })).rejects.toMatchObject({
      code: 'P2002', meta: { target: ['lower(btrim(email))'] }
    })
    await expect(db.user.update({ where, data: { identityId: identity.id } })).rejects.toMatchObject({ code: 'P2002' })
    expect((await login()).body.data.next).toBe('tenant_redirect')
  })
  it('redeems once on the right host and rejects another browser and tenant', async () => {
    const p = await prepare()
    const path = '/api/tenant-access/redeem'
    const body = { attempt: p.attempt, code: p.code, state: p.state }
    expect((await request(app).post(path).set(signed('POST', path)).send(body)).status).toBe(401)
    expect(
      (
        await request(app)
          .post(path)
          .set(signed('POST', path, 'beta'))
          .set('Cookie', p.binding)
          .send(body)
      ).status
    ).toBe(403)
    const results = await Promise.all(
      [1, 2].map(() => request(app).post(path).set(signed('POST', path)).set('Cookie', p.binding).send(body))
    )
    expect(results.map((r) => r.status).sort()).toEqual([200, 401])
    expect(results.find((r) => r.status === 200)?.body.data.user.tenantId).toBe(p.a.user.tenantId)
  })
  it('rechecks revoked membership before issuing a destination session', async () => {
    const p = await prepare()
    await db.user.update({ where: { id: p.a.user.id, tenantId: p.a.user.tenantId }, data: { isActive: false } })
    const path = '/api/tenant-access/redeem'
    expect(
      (
        await request(app)
          .post(path)
          .set(signed('POST', path))
          .set('Cookie', p.binding)
          .send({ attempt: p.attempt, code: p.code, state: p.state })
      ).status
    ).toBe(403)
  })
  it('rejects expired codes and cross-origin selection', async () => {
    const p = await prepare()
    await db.tenantLoginAttempt.update({ where: { id: p.attempt! }, data: { codeExpiresAt: new Date(0) } })
    const path = '/api/tenant-access/redeem'
    expect(
      (
        await request(app)
          .post(path)
          .set(signed('POST', path))
          .set('Cookie', p.binding)
          .send({ attempt: p.attempt, code: p.code, state: p.state })
      ).status
    ).toBe(401)
    expect(
      (
        await request(app)
          .post('/api/tenant-access/select')
          .set('Origin', 'https://evil.example')
          .send({ tenantId: p.a.user.tenantId })
      ).status
    ).toBe(403)
  })
  it('rejects an invitation for an identity already linked to another koperasi and accepts a new identity', async () => {
    const { b } = await fixtures()
    const invitation = await inviteMembership(b.user.tenantId, b.user.id)
    const token = new URLSearchParams(new URL(invitation.invitationUrl).hash.slice(1)).get('token')!
    const proof = { email: b.user.email, emailVerified: true, provider: 'google.com' as const, authTime: 1, firebaseMfa: false }
    vi.mocked(verifyFirebaseIdentity).mockResolvedValueOnce({ ...proof, uid: 'person-uid' })
    await expect(acceptInvitation(token, 'person-uid')).rejects.toThrow('sudah terhubung')
    vi.mocked(verifyFirebaseIdentity).mockResolvedValueOnce({ ...proof, uid: 'beta-uid' })
    await acceptInvitation(token, 'beta-uid')
    const linked = await db.user.findUniqueOrThrow({ where: { id: b.user.id, tenantId: b.user.tenantId } })
    expect(linked.roleId).toBe(b.user.roleId)
    expect(linked.passwordHash).toBeNull()
    await expect(acceptInvitation(token, 'beta-uid')).rejects.toThrow('Undangan tidak valid')
  })
  it('rejects wrong-recipient, unverified, and expired invitations without linking', async () => {
    const { b } = await fixtures()
    const invitation = await inviteMembership(b.user.tenantId, b.user.id)
    const token = new URLSearchParams(new URL(invitation.invitationUrl).hash.slice(1)).get('token')!
    await expect(acceptInvitation(token, 'person-uid')).rejects.toThrow('bukan untuk akun')
    vi.mocked(verifyFirebaseIdentity).mockResolvedValueOnce({
      uid: 'person-uid',
      email: 'person@test.example',
      emailVerified: false,
      provider: 'password',
      authTime: 1
    })
    await expect(acceptInvitation(token, 'person-uid')).rejects.toThrow('Verifikasi')
    await db.membershipInvitation.updateMany({ data: { expiresAt: new Date(0) } })
    await expect(acceptInvitation(token, 'person-uid')).rejects.toThrow('kedaluwarsa')
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: b.user.id, tenantId: b.user.tenantId } })).identityId
    ).toBeNull()
  })
  it('expires idle identity sessions and removes attempts on logout', async () => {
    await fixtures()
    const res = await login()
    await db.identitySession.updateMany({ data: { lastSeenAt: new Date(0) } })
    expect((await request(app).get('/api/tenant-access/memberships').set('Cookie', cookie(res))).status).toBe(401)
    const next = await login()
    expect(await db.tenantLoginAttempt.count()).toBe(1)
    await request(app)
      .post('/api/tenant-access/logout')
      .set('Origin', central)
      .set('Cookie', cookie(next))
      .send({})
      .expect(200)
    expect(await db.tenantLoginAttempt.count()).toBe(0)
    expect((await request(app).get('/api/tenant-access/memberships').set('Cookie', cookie(next))).status).toBe(401)
  })
  it('does not count inactive or unusable memberships and handles unknown identities', async () => {
    const { b, a } = await fixtures()
    await db.tenant.update({ where: { id: b.user.tenantId }, data: { isActive: false } })
    expect((await login()).body.data.next).toBe('tenant_redirect')
    await db.cooperativeUnit.updateMany({ where: { tenantId: a.user.tenantId }, data: { isActive: false } })
    expect((await login()).body.data.next).toBe('no_access')
    const unknown = await request(app)
      .post('/api/tenant-access/login')
      .set('Origin', central)
      .send({ idToken: 'unknown' })
    expect(unknown.body.data.next).toBe('no_access')
    expect(await db.accountIdentity.count()).toBe(1)
  })
  it('rejects renamed destinations, wrong state, and wrong PKCE verifier', async () => {
    const p = await prepare()
    const path = '/api/tenant-access/redeem'
    const body = { attempt: p.attempt, code: p.code, state: p.state }
    expect(
      (
        await request(app)
          .post(path)
          .set(signed('POST', path))
          .set('Cookie', p.binding)
          .send({ ...body, state: 'x'.repeat(43) })
      ).status
    ).toBe(401)
    const broken = p.binding.replace(/\.[^.;]+$/, '.' + 'x'.repeat(43))
    expect((await request(app).post(path).set(signed('POST', path)).set('Cookie', broken).send(body)).status).toBe(401)
    await db.tenant.update({ where: { id: p.a.user.tenantId }, data: { slug: 'renamed-alpha' } })
    expect(
      (
        await request(app)
          .post(path)
          .set(signed('POST', path, 'renamed-alpha'))
          .set('Cookie', p.binding)
          .send(body)
      ).status
    ).toBe(403)
  })
  it('keeps the platform central session and rejects cooperative central refresh', async () => {
    const { a } = await fixtures()
    const refresh = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `siskop_refresh_token=${a.refreshToken}`)
      .send({})
    expect(refresh.status).toBe(401)
    await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId }, data: { isPlatformAdmin: true } })
    const res = await login()
    expect(res.body.data.next).toBe('dashboard')
    expect(res.body.data.session.user.isPlatformAdmin).toBe(true)
  })
  it.each([
    ['/api/tenant-access/login', true],
    ['/api/onboarding/login', false]
  ] as const)('keeps platform sign-in and refresh independent of cooperative status through %s', async (path, selection) => {
    const { a } = await fixtures()
    vi.stubEnv('TENANT_LOGIN_SELECTION_ENABLED', String(selection))
    vi.stubEnv('SISKOP_HOSTING', 'contabo')
    vi.stubEnv('STAFF_MFA_ROLLOUT_ENABLED', 'true')
    await db.tenant.update({ where: { id: a.user.tenantId }, data: { isActive: false } })
    await db.cooperativeUnit.updateMany({ where: { tenantId: a.user.tenantId }, data: { isActive: false } })
    const signIn = (idToken: string) => request(app).post(path).set('Origin', central).send({ idToken })

    const staff = await signIn('mfa-person-uid')
    if (selection) expect(staff.body.data.next).toBe('no_access')
    else expect(staff.status).toBe(401)

    await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId }, data: { isPlatformAdmin: true } })
    const noMfa = await signIn('person-uid')
    expect(noMfa.body.error.code).toBe('MFA_REQUIRED')
    expect(noMfa.headers['set-cookie']).toBeUndefined()
    const verified = await signIn('mfa-person-uid')
    expect(verified.status).toBe(200)
    expect(verified.body.data).toMatchObject({ next: 'dashboard', session: { user: { isPlatformAdmin: true } } })

    const refreshPath = '/api/auth/refresh'
    const refresh = () => request(app).post(refreshPath).set('Cookie', cookie(verified)).send({})
    const session = await refresh()
    expect(session.status).toBe(200)
    await request(app).get('/api/platform/security/staff-mfa')
      .set('Authorization', `Bearer ${session.body.data.accessToken}`).expect(200)
    await request(app).post(refreshPath).set(signed('POST', refreshPath, 'beta'))
      .set('Cookie', cookie(verified)).send({}).expect(401)

    vi.mocked(assertFirebaseSession).mockRejectedValueOnce(unauthorized('Revoked test session'))
    expect((await refresh()).status).toBe(401)
    await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId }, data: { isActive: false } })
    expect((await refresh()).status).toBe(401)
  })

  it('signs in and refreshes a local platform admin after removing its workspace membership', async () => {
    const testApp = createApp()
    const { a, identity } = await fixtures()
    const tenantId = a.user.tenantId!
    const password = 'platform-fixture-123'
    const email = 'platform-admin@example.test'
    vi.stubEnv('SISKOP_HOSTING', 'hostinger-production')
    vi.stubEnv('STAFF_LOCAL_PASSWORD_ENABLED', 'true')
    vi.stubEnv('STAFF_MFA_REQUIRED', 'false')
    await db.platformSecuritySetting.deleteMany({})
    await db.accountIdentity.update({
      where: { id: identity.id },
      data: { localEmail: email, localPasswordHash: await hashMigratedStaffPassword(password), localPasswordChangedAt: new Date() }
    })
    await db.user.update({
      where: { id: a.user.id, tenantId },
      data: { isPlatformAdmin: true, authProvider: 'password' }
    })
    const signIn = () => request(testApp).post('/api/tenant-access/local-login').set('Origin', central).send({ email, password })
    const linked = await signIn().expect(200)
    expect(linked.body.data.session.user.tenantId).toBe(tenantId)

    await db.user.update({
      where: { id: a.user.id, tenantId, isPlatformAdmin: true },
      data: { tenantId: null, roleId: null }
    })
    try {
      await db.tenant.delete({ where: { id: tenantId } })
      await request(testApp).post('/api/auth/refresh').set('Cookie', cookie(linked)).send({}).expect(401)
      const detached = await signIn().expect(200)
      expect(detached.body.data.session.user).toMatchObject({
        id: a.user.id, isPlatformAdmin: true, tenantId: null, roleId: null, unitIds: []
      })
      const refreshed = await request(testApp).post('/api/auth/refresh').set('Cookie', cookie(detached)).send({}).expect(200)
      const authorization = `Bearer ${refreshed.body.data.accessToken}`
      await request(testApp).get('/api/platform/admins').set('Authorization', authorization).expect(200)
      await request(testApp).get('/api/auth/me').set('Authorization', authorization).expect(200)
      const workspacePath = '/api/config/roles'
      await request(testApp).get(workspacePath).set(signed('GET', workspacePath, 'beta'))
        .set('Authorization', authorization).expect(403)
    } finally {
      await withoutTenantScope(() => db.user.delete({ where: { id: a.user.id, isPlatformAdmin: true, tenantId: null } }))
    }
  })

  it('disables staff switching even when the legacy flag is enabled', async () => {
    const { a } = await fixtures()
    const path = '/api/tenant-access/switch-memberships'
    const res = await request(app).get(path).set(signed('GET', path)).set('Authorization', `Bearer ${a.accessToken}`)
    expect(res.status).toBe(403)
    const config = await request(app).get('/api/tenant-access/config')
    expect(config.body.data.switching).toBe(false)
  })

  it('transports central identity cookies through Firebase Hosting and regular cookies through signed tenant requests', async () => {
    await fixtures()
    const hosted = express().use(firebaseHosting(), createApp())
    const res = await request(hosted)
      .post('/api/tenant-access/login')
      .set('Origin', central)
      .send({ idToken: 'person-uid' })
    expect(res.status).toBe(200)
    const identityCookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.includes('Path=/api/tenant-access')
    )!
    expect(identityCookie).toMatch(/^__session=/)
    expect(identityCookie).toContain('HttpOnly; Secure; SameSite=Lax')
    const list = await request(hosted)
      .get('/api/tenant-access/memberships')
      .set('Cookie', identityCookie.split(';')[0]!)
    expect(list.body.data.total).toBe(1)
    const attempt = new URL(res.body.data.startUrl).searchParams.get('attempt')
    const path = '/api/tenant-access/start'
    const started = await request(hosted).post(path).set(signed('POST', path)).send({ attempt })
    expect(cookie(started)).toContain(`siskop_handoff_${attempt}=`)
    expect(cookie(started)).not.toContain('__session=')
  })
  it('preserves direct login for linked memberships while rejecting another workspace', async () => {
    await fixtures()
    const path = '/api/onboarding/login'
    const direct = await request(app)
      .post(path)
      .set(signed('POST', path, 'alpha'))
      .send({ idToken: 'person-uid' })
    expect(direct.status).toBe(200)
    expect(direct.body.data.session.user.email).toBe('alpha@test.example')
    expect(
      (
        await request(app)
          .post(path)
          .set(signed('POST', path, 'beta'))
          .send({ idToken: 'person-uid' })
      ).status
    ).toBe(401)
    expect((await request(app).post(path).set('Origin', central).send({ idToken: 'person-uid' })).status).toBe(403)
  })
  it('rejects switching a membership belonging to a different signed-in identity', async () => {
    const { a, b } = await fixtures()
    const res = await login()
    const selected = await request(app)
      .post('/api/tenant-access/select')
      .set('Origin', central)
      .set('Cookie', cookie(res))
      .send({ tenantId: b.user.tenantId, membershipId: a.user.id })
    expect(selected.status).toBe(403)
  })

  it("creates invited staff within the administrator's role and unit scope", async () => {
    const { a, b } = await fixtures()
    const unit = await db.cooperativeUnit.findFirstOrThrow({ where: { tenantId: a.user.tenantId } })
    const path = '/api/users/invitations'
    const body = { name: 'Invited', email: 'new@test.example', roleId: a.user.roleId, unitIds: [unit.id] }
    const res = await request(app)
      .post(path)
      .set(signed('POST', path))
      .set('Authorization', `Bearer ${a.accessToken}`)
      .send(body)
    expect(res.status).toBe(201)
    expect(res.body.data.invitationUrl).toContain('/invite#token=')
    const added = await db.user.findUniqueOrThrow({
      where: { tenantId_email: { tenantId: a.user.tenantId, email: body.email } }
    })
    expect(added.isActive).toBe(false)
    expect(added.identityId).toBeNull()
    expect(added.passwordHash).toBeNull()
    const duplicate = await request(app)
      .post(path)
      .set(signed('POST', path))
      .set('Authorization', `Bearer ${a.accessToken}`)
      .send({ ...body, email: b.user.email.toUpperCase() })
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.error.message).toBe('Email sudah digunakan untuk akun staf koperasi.')
    expect(
      (
        await request(app)
          .post(path)
          .set(signed('POST', path))
          .set('Authorization', `Bearer ${a.accessToken}`)
          .send({ ...body, email: 'bad@test.example', roleId: b.user.roleId })
      ).status
    ).toBe(404)
  })
})

const handoffPath = '/api/tenant-access/handoff'
const acceptPath = '/api/tenant-access/accept'
async function directTicket(response: request.Response, targetApp = app) {
  const attempt = response.body.data.handoff.attempt as string
  const bridge = await request(targetApp).post(handoffPath).set('Origin', central)
    .set('Cookie', cookie(response)).type('form').send({ attempt })
  expect(bridge.status).toBe(200)
  expect(bridge.headers['content-type']).toContain('text/html')
  expect(bridge.headers['cache-control']).toContain('no-store')
  expect(bridge.headers['referrer-policy']).toBe('origin')
  expect(bridge.headers['content-security-policy']).toContain("frame-ancestors 'none'")
  const code = bridge.text.match(/name="code" value="([\w-]+)"/)?.[1]
  expect(code).toHaveLength(43)
  return { attempt, code: code! }
}
function acceptDirect(body: { attempt: string; code: string }, slug = 'alpha', origin = central, targetApp = app) {
  return request(targetApp).post(acceptPath).set(signed('POST', acceptPath, slug))
    .set('Origin', origin).type('form').send(body)
}
describe('email/password migration', () => {
  const route = '/api/tenant-access/migrate-local-password'
  const password = 'older-pass'
  let migrationApp: ReturnType<typeof createApp>
  const post = (path: string) => request(migrationApp).post(path).set('Origin', central)
  beforeEach(() => {
    migrationApp = createApp()
    vi.stubEnv('SISKOP_HOSTING', 'hostinger-production')
    vi.stubEnv('STAFF_LOCAL_PASSWORD_ENABLED', 'true')
    vi.stubEnv('STAFF_PASSWORD_MIGRATION_API_KEY', 'fixture-key')
    vi.stubEnv('STAFF_PASSWORD_MIGRATION_UIDS', 'person-uid')
  })

  it('migrates a tenant admin without enrolled or required MFA using the same password and verification status', async () => {
    const password = 'older-pass-'.repeat(8) + 'last-character-a'
    const { a, identity } = await fixtures()
    const idToken = 'fixture-legacy-password-login'
    await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId },
      data: { authProvider: 'password', passwordHash: null } })
    const proof = { uid: identity.firebaseUid, email: a.user.email, provider: 'password' as const,
      emailVerified: false, authTime: Math.floor(Date.now() / 1000), firebaseMfa: false }
    vi.mocked(verifyFirebaseIdentity).mockResolvedValueOnce(proof).mockResolvedValueOnce(proof)
      .mockResolvedValueOnce(proof).mockResolvedValueOnce(proof).mockResolvedValueOnce(proof)
    const upstream = vi.fn(async (_url: URL, init: RequestInit) =>
      JSON.parse(String(init.body)).password === password
        ? Response.json({ localId: identity.firebaseUid, email: a.user.email, idToken: 'checked-password' })
        : new Response(null, { status: 400 }))
    vi.stubGlobal('fetch', upstream)
    try {
      vi.stubEnv('STAFF_PASSWORD_MIGRATION_UIDS', 'different-uid')
      expect((await post(route).send({ idToken, password })).body.data.next).toBe('legacy_login')
      expect(upstream).not.toHaveBeenCalled()
      vi.stubEnv('STAFF_PASSWORD_MIGRATION_UIDS', identity.firebaseUid)
      expect((await post(route).send({ idToken, password: 'wrong-password' })).status).toBe(401)
      expect((await db.accountIdentity.findUniqueOrThrow({ where: { id: identity.id } })).localPasswordHash).toBeNull()
      const migrated = await post(route).send({ idToken, password })
      expect(migrated.body.data).toMatchObject({ next: 'tenant_redirect', recoveryCodes: [] })
      const stored = await db.accountIdentity.findUniqueOrThrow({ where: { id: identity.id } })
      expect(stored.localEmailVerifiedAt).toBeNull()
      expect(stored.localTemporaryPasswordExpiresAt).toBeNull()
      expect(await acceptDirect(await directTicket(migrated))).toHaveProperty('status', 303)
      expect((await post('/api/tenant-access/local-login').send({ email: a.user.email, password })).status).toBe(200)
      expect((await post('/api/tenant-access/local-login').send({ email: a.user.email, password: password + 'b' })).status).toBe(401)
      expect((await post('/api/tenant-access/login').send({ idToken })).status).toBe(401)
      expect((await post(route).send({ idToken, password })).body.data.next).toBe('legacy_login')
      expect(upstream).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  }, 20_000)

  it('keeps both factors required for a password-based platform administrator', async () => {
    vi.stubEnv('STAFF_LOCAL_TOTP_KEY', Buffer.alloc(32, 17).toString('base64url'))
    const { a, identity } = await fixtures()
    const idToken = 'fixture-legacy-platform-admin-login'
    await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId },
      data: { authProvider: 'password', isPlatformAdmin: true, passwordHash: null } })
    const identityProof = {
      uid: identity.firebaseUid, email: a.user.email, provider: 'password' as const,
      emailVerified: false, authTime: Math.floor(Date.now() / 1000)
    }
    vi.mocked(verifyFirebaseIdentity).mockResolvedValueOnce({ ...identityProof, firebaseMfa: false })
      .mockResolvedValueOnce({ ...identityProof, firebaseMfa: true })
      .mockResolvedValueOnce({ ...identityProof, firebaseMfa: true })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ localId: identity.firebaseUid, mfaPendingCredential: 'existing-factor' })))
    try {
      expect((await post(route).send({ idToken, password })).status).toBe(401)
      const pending = await post(route).send({ idToken, password })
      expect(pending.body.data.next).toBe('setup_authenticator')
      expect(await db.identitySession.count({ where: { identityId: identity.id } })).toBe(0)
      expect((await db.accountIdentity.findUniqueOrThrow({ where: { id: identity.id } })).localPasswordHash).toBeNull()
      const { challenge } = pending.body.data.enrollment
      const binding = 'staff-migration:' + createHash('sha256').update(idToken).update('\0').update(password).digest('hex')
      const seed = openTotp(challenge, `enroll:${identity.id}:${binding}`).subarray(8)
      const code = totpAt(seed, Math.floor(Date.now() / 30_000))
      const activated = await post(route).send({ idToken, password, enrollment: { challenge, code } })
      expect(activated.body.data).toMatchObject({ next: 'dashboard', session: { user: { localAuthenticator: true } } })
      expect(activated.body.data.recoveryCodes).toHaveLength(5)
      expect((await post('/api/tenant-access/local-login').send({ email: a.user.email, password })).body.data)
        .toEqual({ next: 'authenticator_code' })
      expect((await post('/api/tenant-access/local-login').send({ email: a.user.email, password, code })).status).toBe(401)
    } finally {
      vi.unstubAllGlobals()
    }
  }, 20_000)
})

describe('direct staff handoff', () => {
  it('enrolls a privileged local staff authenticator and consumes each code and financial proof once', async () => {
    vi.stubEnv('SISKOP_HOSTING', 'hostinger-production')
    vi.stubEnv('STAFF_LOCAL_PASSWORD_ENABLED', 'true')
    vi.stubEnv('STAFF_LOCAL_TOTP_KEY', Buffer.alloc(32, 17).toString('base64url'))
    const { a, identity } = await fixtures()
    vi.stubEnv('STAFF_MFA_REQUIRED', 'true')
    await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId }, data: { authProvider: 'google.com' } })
    await db.accountIdentity.update({ where: { id: identity.id }, data: { localEmail: a.user.email, localEmailVerifiedAt: new Date() } })
    const { password: temporaryPassword } = await issueGoogleStaffTemporaryPassword(identity.id)
    const temporary = { email: a.user.email, temporaryPassword }
    const enrolled = await request(app).post('/api/tenant-access/enroll-local-authenticator').set('Origin', central).send(temporary)
    expect(enrolled.status).toBe(200)
    const { challenge, url } = enrolled.body.data
    expect(url).toMatch(/^otpauth:\/\/totp\//)
    const stored = await db.accountIdentity.findUniqueOrThrow({ where: { id: identity.id } })
    expect(stored.localTotpSecret).toBeNull()
    const seed = openTotp(challenge, `enroll:${identity.id}:${stored.localPasswordHash}`).subarray(8)
    const password = 'fixture-privileged-staff-password'
    const step = Math.floor(Date.now() / 30_000)
    const time = vi.spyOn(Date, 'now').mockReturnValue(step * 30_000 + 1_000)
    try {
      const activated = await request(app).post('/api/tenant-access/activate-local-password').set('Origin', central)
        .send({ ...temporary, newPassword: password, enrollment: { challenge, code: totpAt(seed, step) } })
      expect(activated.status).toBe(200)
      const recoveryCodes = activated.body.data.recoveryCodes as string[]
      expect(recoveryCodes).toHaveLength(5)
      const signIn = (code: string) => request(app).post('/api/tenant-access/local-login').set('Origin', central)
        .send({ email: a.user.email, password, code })
      expect((await signIn(totpAt(seed, step))).status).toBe(401)
      time.mockReturnValue((step + 1) * 30_000 + 1_000)
      const logins = await Promise.all([signIn(totpAt(seed, step + 1)), signIn(totpAt(seed, step + 1))])
      expect(logins.map(login => login.status).sort()).toEqual([200, 401])
      const accepted = await acceptDirect(await directTicket(logins.find(login => login.status === 200)!))
      expect(accepted.status).toBe(303)
      const refreshPath = '/api/auth/refresh'
      const refreshed = await request(app).post(refreshPath).set(signed('POST', refreshPath)).set('Cookie', cookie(accepted)).send({})
      expect(refreshed.status).toBe(200)
      const accessToken = refreshed.body.data.accessToken
      const proofPath = '/api/auth/local-financial-proof'
      const proofRequest = (code: string) => request(app).post(proofPath).set(signed('POST', proofPath))
        .set('Authorization', `Bearer ${accessToken}`).send({ password, code })
      expect((await proofRequest(totpAt(seed, step + 1))).status).toBe(401)
      time.mockReturnValue((step + 2) * 30_000 + 1_000)
      const proofResponse = await proofRequest(totpAt(seed, step + 2))
      expect(proofResponse.status).toBe(200)
      const auth = verifyAccessToken(accessToken, 'test-secret')
      const proof = await verifyFinancialActor(auth, proofResponse.body.data.token, 'LOAN_DISBURSEMENT')
      await db.$transaction(tx => consumeVerification(tx, proof))
      await expect(db.$transaction(tx => consumeVerification(tx, proof))).rejects.toThrow(/sudah digunakan/)
      await db.financialVerification.deleteMany({ where: { firebaseUid: identity.firebaseUid } })

      const recoveryStart = '/api/tenant-access/recover-local-authenticator'
      const recoveryFinish = '/api/tenant-access/finish-local-authenticator-recovery'
      const recovery = { email: a.user.email, password, recoveryCode: recoveryCodes[0] }
      const recover = (path: string, body: unknown) => request(app).post(path).set('Origin', central).send(body as object)
      expect((await recover(recoveryStart, { ...recovery, recoveryCode: '0'.repeat(32) })).status).toBe(401)
      expect((await recover(recoveryStart, { ...recovery, password: 'incorrect-password-fixture' })).status).toBe(401)
      const started = await recover(recoveryStart, recovery)
      expect(started.status).toBe(200)
      const oldIdentity = await db.accountIdentity.findUniqueOrThrow({ where: { id: identity.id } })
      expect(oldIdentity.localTotpRecoveryHashes).not.toContain(recovery.recoveryCode)
      const recoveryChallenge = started.body.data.challenge
      const context = `enroll:${identity.id}:recovery:${oldIdentity.localPasswordChangedAt!.getTime()}:${oldIdentity.localTotpRecoveryHashes[0]}`
      const newSeed = openTotp(recoveryChallenge, context).subarray(8)
      const completion = { ...recovery, enrollment: { challenge: recoveryChallenge, code: totpAt(newSeed, step + 2) } }
      const finished = await Promise.all([recover(recoveryFinish, completion), recover(recoveryFinish, completion)])
      expect(finished.map(response => response.status).sort()).toEqual([200, 401])
      expect(finished.find(response => response.status === 200)?.body.data.recoveryCodes).toHaveLength(5)
      expect((await recover(recoveryStart, { ...recovery, recoveryCode: recoveryCodes[1] })).status).toBe(401)
      expect((await request(app).post(refreshPath).set(signed('POST', refreshPath)).set('Cookie', cookie(accepted)).send({})).status).toBe(401)
      const mePath = '/api/auth/me'
      expect((await request(app).get(mePath).set(signed('GET', mePath)).set('Authorization', `Bearer ${accessToken}`)).status).toBe(401)
      time.mockReturnValue((step + 3) * 30_000 + 1_000)
      expect((await signIn(totpAt(newSeed, step + 3))).status).toBe(200)
    } finally { time.mockRestore() }
  }, 20_000)
  it('activates and transfers a local staff session without Firebase, then rejects stale refresh credentials', async () => {
    vi.stubEnv('SISKOP_HOSTING', 'hostinger-production')
    vi.stubEnv('STAFF_LOCAL_PASSWORD_ENABLED', 'true')
    vi.mocked(verifyFirebaseIdentity).mockClear()
    vi.mocked(assertFirebaseSession).mockClear()
    const { a, identity } = await fixtures()
    const role = await db.role.findFirstOrThrow({ where: { tenantId: a.user.tenantId, name: 'Teller' } })
    await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId },
      data: { roleId: role.id, authProvider: 'google.com', passwordHash: null } })
    await db.accountIdentity.update({ where: { id: identity.id },
      data: { localEmail: a.user.email, localEmailVerifiedAt: new Date() } })
    const { password: temporaryPassword } = await issueGoogleStaffTemporaryPassword(identity.id)
    const signIn = (password: string) => request(app).post('/api/tenant-access/local-login')
      .set('Origin', central).send({ email: a.user.email, password })
    const pending = await signIn(temporaryPassword)
    expect(pending.body.data).toEqual({ next: 'change_password', enrollment: null })
    expect(await db.identitySession.count({ where: { identityId: identity.id } })).toBe(0)
    const newPassword = 'local-workspace-owner-password'
    const activation = await request(app).post('/api/tenant-access/activate-local-password')
      .set('Origin', central).send({ email: a.user.email, temporaryPassword, newPassword })
    expect(activation.status).toBe(200)
    const ticket = await directTicket(activation)
    expect((await signIn(temporaryPassword)).status).toBe(401)
    const accepted = await acceptDirect(ticket)
    expect(accepted.status).toBe(303)
    const path = '/api/auth/refresh'
    const refresh = () => request(app).post(path).set(signed('POST', path)).set('Cookie', cookie(accepted)).send({})
    expect((await refresh()).status).toBe(200)
    vi.stubEnv('STAFF_MFA_REQUIRED', 'false')
    await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId }, data: { roleId: a.user.roleId } })
    expect((await signIn(newPassword)).body.error.code).toBe('MFA_REQUIRED')
    expect((await refresh()).body.error.code).toBe('MFA_REQUIRED')
    await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId }, data: { roleId: role.id } })
    await db.accountIdentity.update({ where: { id: identity.id }, data: { localPasswordChangedAt: new Date(Date.now() + 1_000) } })
    expect((await refresh()).status).toBe(401)
    expect(verifyFirebaseIdentity).not.toHaveBeenCalled()
    expect(assertFirebaseSession).not.toHaveBeenCalled()
  })
  it('transfers a Teller session with a host-only cookie and no tokens in the redirect', async () => {
    const { a } = await fixtures()
    const role = await db.role.findFirstOrThrow({ where: { tenantId: a.user.tenantId, name: 'Teller' } })
    await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId }, data: { roleId: role.id } })
    const ticket = await directTicket(await login())
    const res = await acceptDirect(ticket)
    expect(res.status).toBe(303)
    expect(res.headers.location).toBe('/dashboard?handoff=1')
    expect(cookie(res)).toContain('siskop_refresh_token=')
    expect(res.headers['set-cookie'].join(';')).toContain('HttpOnly; Secure; SameSite=Strict')
    expect(res.headers['set-cookie'].join(';')).not.toContain('Domain=')
    const path = '/api/auth/refresh'
    const restored = await request(app).post(path).set(signed('POST', path)).set('Cookie', cookie(res)).send({})
    expect(restored.status).toBe(200)
    const mePath = '/api/auth/me'
    const me = await request(app).get(mePath).set(signed('GET', mePath))
      .set('Authorization', `Bearer ${restored.body.data.accessToken}`)
    expect(me.body.data).toMatchObject({ id: a.user.id, tenantId: a.user.tenantId, roleName: 'Teller' })
    expect(me.body.data.permissions).toEqual(role.permissions)
  })
  it('requires TOTP for privileged workspace sessions and preserves proof through handoff and refresh', async () => {
    const { a } = await fixtures()
    const existing = await login()
    const existingTicket = await directTicket(existing)
    const existingSession = await acceptDirect(existingTicket)
    expect(existingSession.status).toBe(303)
    vi.stubEnv('STAFF_MFA_REQUIRED', 'true')

    const workspaceLogin = '/api/onboarding/login'
    const refresh = '/api/auth/refresh'
    const users = '/api/users'
    const denied = await login()
    expect(denied.body.error.code).toBe('MFA_REQUIRED')
    const directDenied = await request(app).post(workspaceLogin).set(signed('POST', workspaceLogin))
      .send({ idToken: 'person-uid' })
    expect(directDenied.body.error.code).toBe('MFA_REQUIRED')
    const legacyLogin = '/api/auth/login'
    const legacyDenied = await request(app).post(legacyLogin).set(signed('POST', legacyLogin))
      .send({ email: a.user.email, password: 'Test-only-123' })
    expect(legacyDenied.body.error.code).toBe('MFA_REQUIRED')
    const oldAccess = await request(app).get(users).set(signed('GET', users)).set('Authorization', `Bearer ${a.accessToken}`)
    expect(oldAccess.body.error.code).toBe('MFA_REQUIRED')
    const oldRefresh = await request(app).post(refresh).set(signed('POST', refresh)).set('Cookie', cookie(existingSession))
    expect(oldRefresh.body.error.code).toBe('MFA_REQUIRED')

    const direct = await request(app).post(workspaceLogin).set(signed('POST', workspaceLogin))
      .send({ idToken: 'mfa-person-uid' })
    expect(direct.status).toBe(200)
    const response = await request(app).post('/api/tenant-access/login').set('Origin', central)
      .send({ idToken: 'mfa-person-uid' })
    expect(response.body.data.next).toBe('tenant_redirect')
    const session = await acceptDirect(await directTicket(response))
    expect(session.status).toBe(303)
    const refreshed = await request(app).post(refresh).set(signed('POST', refresh)).set('Cookie', cookie(session))
    expect(refreshed.status).toBe(200)
    const allowed = await request(app).get(users).set(signed('GET', users))
      .set('Authorization', `Bearer ${refreshed.body.data.accessToken}`)
    expect(allowed.status).toBe(200)
  })

  it('requires TOTP for platform administrators while allowing standard Teller access', async () => {
    const { a } = await fixtures()
    vi.stubEnv('STAFF_MFA_REQUIRED', 'true')
    const teller = await db.role.findFirstOrThrow({ where: { tenantId: a.user.tenantId, name: 'Teller' } })
    await db.user.update({
      where: { id: a.user.id, tenantId: a.user.tenantId },
      data: { roleId: teller.id }
    })
    expect((await login()).body.data.next).toBe('tenant_redirect')
    await db.user.update({
      where: { id: a.user.id, tenantId: a.user.tenantId },
      data: { isPlatformAdmin: true }
    })
    expect((await login()).body.error.code).toBe('MFA_REQUIRED')
    const verified = await request(app).post('/api/tenant-access/login').set('Origin', central)
      .send({ idToken: 'mfa-person-uid' })
    expect(verified.body.data.next).toBe('dashboard')
  })

  it('requires the initiating identity cookie and the exact central source', async () => {
    await fixtures()
    const response = await login()
    const attempt = response.body.data.handoff.attempt
    for (const origin of ['https://evil.example', 'null']) {
      await request(app).post(handoffPath).set('Origin', origin).set('Cookie', cookie(response))
        .type('form').send({ attempt }).expect(403)
    }
    await request(app).post(handoffPath).set('Origin', central).type('form').send({ attempt }).expect(401)
    const other = await login()
    await request(app).post(handoffPath).set('Origin', central).set('Cookie', cookie(other))
      .type('form').send({ attempt }).expect(401)
    const ticket = await directTicket(response)
    await request(app).post(handoffPath).set('Origin', central).set('Cookie', cookie(response))
      .type('form').send({ attempt }).expect(401)
    for (const origin of ['https://evil.example', central + '.evil.example', 'null', `https://alpha.${base}`]) {
      const denied = await acceptDirect(ticket, 'alpha', origin)
      expect(denied.status).toBe(403)
      expect(denied.headers['set-cookie']).toBeUndefined()
    }
    const headers = signed('POST', acceptPath)
    const { Origin: _origin, ...withoutOrigin } = headers
    await request(app).post(acceptPath).set(withoutOrigin).type('form').send(ticket).expect(403)
    await acceptDirect(ticket, 'beta').expect(403)
    await request(app).post(acceptPath).set('Origin', central).type('form').send(ticket).expect(403)
    await request(app).post(acceptPath).set(signed('POST', acceptPath)).set('Origin', central)
      .set('Sec-Fetch-Dest', 'iframe').type('form').send(ticket).expect(403)
    // The workspace middleware exception must not apply to neighboring routes.
    const refreshPath = '/api/auth/refresh'
    await request(app).post(refreshPath).set(signed('POST', refreshPath)).set('Origin', central).send({}).expect(403)
    await request(app).get(acceptPath).set(signed('GET', acceptPath)).expect(404)
    await acceptDirect(ticket).expect(303)
  })
  it('rejects expired tickets, tampering and concurrent replay', async () => {
    await fixtures()
    const ticket = await directTicket(await login())
    await acceptDirect({ ...ticket, code: 'x'.repeat(43) }).expect(401)
    await db.tenantLoginAttempt.update({ where: { id: ticket.attempt }, data: { codeExpiresAt: new Date(0) } })
    const expired = await acceptDirect(ticket).expect(401)
    expect(expired.headers['content-type']).toContain('text/html')
    expect(expired.text).toContain('Kembali ke halaman masuk')
    expect(expired.text).not.toContain(ticket.code)
    const fresh = await directTicket(await login())
    const results = await Promise.all([acceptDirect(fresh), acceptDirect(fresh)])
    expect(results.map(r => r.status).sort()).toEqual([303, 401])
    expect(results.find(r => r.status === 401)!.headers['set-cookie']).toBeUndefined()
  })
  it('rechecks membership, identity, session, unit access and canonical slug before accepting', async () => {
    const { a, identity } = await fixtures()
    const changes = [
      async () => { await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId }, data: { isActive: false } }) },
      async () => { await db.accountIdentity.update({ where: { id: identity.id }, data: { isActive: false } }) },
      async () => { await db.identitySession.updateMany({ data: { expiresAt: new Date(0) } }) },
      async () => { await db.cooperativeUnit.updateMany({ where: { tenantId: a.user.tenantId }, data: { isActive: false } }) },
      async () => { await db.tenant.update({ where: { id: a.user.tenantId }, data: { slug: 'renamed-alpha' } }) },
    ]
    for (const change of changes) {
      const ticket = await directTicket(await login())
      await change()
      const rejected = await acceptDirect(ticket)
      expect([401, 403, 409]).toContain(rejected.status)
      expect(rejected.headers['set-cookie']).toBeUndefined()
      await db.user.update({ where: { id: a.user.id, tenantId: a.user.tenantId }, data: { isActive: true } })
      await db.accountIdentity.update({ where: { id: identity.id }, data: { isActive: true } })
      await db.cooperativeUnit.updateMany({ where: { tenantId: a.user.tenantId }, data: { isActive: true } })
      await db.tenant.update({ where: { id: a.user.tenantId }, data: { slug: 'alpha' } })
    }
  })
  it('opens the assigned koperasi through Firebase Hosting and keeps member cookies separate', async () => {
    await fixtures()
    const hosted = express().use(firebaseHosting(), createApp())
    const response = await request(hosted).post('/api/tenant-access/login').set('Origin', central).send({ idToken: 'person-uid' })
    expect(response.body.data.next).toBe('tenant_redirect')
    const identityCookie = (response.headers['set-cookie'] as unknown as string[]).filter(c => c.includes('Path=/api/tenant-access'))
    response.headers['set-cookie'] = identityCookie
    const ticket = await directTicket(response, hosted)
    const accepted = await acceptDirect(ticket, 'alpha', central, hosted)
    expect(accepted.status).toBe(303)
    expect(cookie(accepted)).not.toMatch(/__session|member/)
  })
  it('keeps legacy browser-bound codes separate from direct tickets', async () => {
    const legacy = await prepare()
    await acceptDirect({ attempt: legacy.attempt!, code: legacy.code! }).expect(401)
    const direct = await directTicket(await login())
    const path = '/api/tenant-access/start'
    await request(app).post(path).set(signed('POST', path)).send({ attempt: direct.attempt }).expect(401)
    await acceptDirect(direct).expect(303)
  })
})
