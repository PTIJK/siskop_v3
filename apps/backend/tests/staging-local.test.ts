import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import { db } from "../src/lib/db.js";
import { assertStagingSession, stagingIdentityToken, stagingLocalIdentityEnabled, verifyStagingIdentity } from "../src/modules/onboarding/staging-local.js";
import { assertFirebaseSession, firebaseAuth, verifyFirebaseIdentity } from "../src/modules/onboarding/firebase.js";
import { withManagedIdentity } from "../src/modules/identity-provisioning/service.js";

const email = "operator@local.staging.test";
const password = "Staging-password-123!";
async function clean() { await db.accountIdentity.deleteMany({ where: { localEmail: { endsWith: ".staging.test" } } }); }
beforeEach(async () => {
  vi.stubEnv("IDENTITY_PROVIDER", "staging-local");
  vi.stubEnv("SISKOP_HOSTING", "hostinger-staging");
  vi.stubEnv("PUBLIC_APP_URL", "https://nextcoop.tech");
  vi.stubEnv("STAGING_IDENTITY_SECRET", "a-dedicated-staging-identity-secret-123456789");
  vi.stubEnv("FIREBASE_PROJECT_ID", "");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "");
  vi.stubEnv("FIREBASE_ACCOUNT_PROVISIONING_ENABLED", "false");
  await clean();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => { await clean(); await db.$disconnect(); });

describe("Firebase-free staging identity", () => {
  it("cannot be enabled on the live Contabo runtime or with Firebase configuration", () => {
    vi.stubEnv("SISKOP_HOSTING", "contabo");
    expect(() => stagingLocalIdentityEnabled()).toThrow("isolated Hostinger staging");
    vi.stubEnv("SISKOP_HOSTING", "hostinger-staging");
    vi.stubEnv("FIREBASE_PROJECT_ID", "siskop-d0f8c");
    expect(() => stagingLocalIdentityEnabled()).toThrow();
  });
  it("keeps Firebase as the default and refuses local credentials outside staging", async () => {
    vi.stubEnv("IDENTITY_PROVIDER", "firebase");
    expect(stagingLocalIdentityEnabled()).toBe(false);
    await expect(stagingIdentityToken({ email, password })).rejects.toThrow("UNAUTHORIZED");
  });
  it("registers an account with a hash, verifies locally and never exposes the hash in its ticket", async () => {
    const token = await stagingIdentityToken({ email: email.toUpperCase(), password, register: true });
    const identity = await verifyFirebaseIdentity(token);
    expect(identity).toMatchObject({ email, provider: "password", emailVerified: false, firebaseMfa: false });
    const account = await db.accountIdentity.findUniqueOrThrow({ where: { localEmail: email } });
    expect(account.localPasswordHash).not.toBe(password);
    expect(JSON.stringify(jwt.decode(token))).not.toContain(account.localPasswordHash!);
    expect(() => firebaseAuth()).toThrow("Firebase is disabled");
    await expect(assertFirebaseSession(identity.uid, identity.authTime)).resolves.toBeUndefined();
  });
  it("does not replace an existing account's password on another registration", async () => {
    await stagingIdentityToken({ email, password, register: true });
    const before = await db.accountIdentity.findUniqueOrThrow({ where: { localEmail: email } });
    await expect(stagingIdentityToken({ email, password: "different-password", register: true })).rejects.toThrow("UNAUTHORIZED");
    expect((await db.accountIdentity.findUniqueOrThrow({ where: { localEmail: email } })).localPasswordHash).toBe(before.localPasswordHash);
  });
  it("rejects tampered tickets and tokens signed with the application access-token key", async () => {
    const token = await stagingIdentityToken({ email, password, register: true });
    await expect(verifyStagingIdentity(token.slice(0, -5) + "wrong")).rejects.toThrow("UNAUTHORIZED");
    const forged = jwt.sign({ uid: "local:forged", version: 1, authTime: 1 }, "different-access-key");
    await expect(verifyStagingIdentity(forged)).rejects.toThrow("UNAUTHORIZED");
  });
  it("rejects disabled accounts and revokes tickets after credential changes", async () => {
    const token = await stagingIdentityToken({ email, password, register: true });
    const proof = await verifyStagingIdentity(token);
    await db.accountIdentity.update({ where: { localEmail: email }, data: { localPasswordChangedAt: new Date(Date.now() + 10_000) } });
    await expect(verifyStagingIdentity(token)).rejects.toThrow("UNAUTHORIZED");
    await expect(assertStagingSession(proof.uid, proof.authTime)).rejects.toThrow("UNAUTHORIZED");
    await db.accountIdentity.update({ where: { localEmail: email }, data: { isActive: false } });
    await expect(stagingIdentityToken({ email, password })).rejects.toThrow("UNAUTHORIZED");
  });
  it("rolls back locally provisioned identities when membership persistence fails", async () => {
    await expect(withManagedIdentity({ email, password, name: "Operator" }, async () => { throw new Error("membership failed"); })).rejects.toThrow("membership failed");
    expect(await db.accountIdentity.findUnique({ where: { localEmail: email } })).toBeNull();
  });
});
