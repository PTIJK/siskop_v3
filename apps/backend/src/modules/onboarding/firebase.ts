import { assertStagingSession, stagingLocalIdentityEnabled, verifyStagingIdentity } from "./staging-local.js";
import { z } from "zod";
import { conflict, unauthorized } from "../../lib/errors.js";

export async function firebaseAuth() {
  if (stagingLocalIdentityEnabled() || process.env.FIREBASE_AUTH_DISABLED === "true") throw new Error("Firebase Auth is disabled");
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID is required");
  // Emulator tokens are unsigned. Never accept them in a deployed runtime.
  if (process.env.NODE_ENV === "production" && process.env.FIREBASE_AUTH_EMULATOR_HOST)
    throw new Error("Firebase Auth emulator is forbidden in production");
  const [{ getApps, initializeApp }, { getAuth }] = await Promise.all([
    import("firebase-admin/app"), import("firebase-admin/auth")
  ]);
  const app = getApps().find((item) => item.name === "siskop-auth") ??
    initializeApp({ projectId }, "siskop-auth");
  return getAuth(app);
}

export async function requireFirebaseUserUpdatePermission(): Promise<void> {
  const { projectId, credential } = (await firebaseAuth()).app.options;
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST) return;

  const permission = "firebaseauth.users.update";
  let permissions: string[] | undefined;
  try {
    if (!projectId || !credential) throw new Error("Missing Firebase project or credential");
    const token = await credential.getAccessToken();
    const response = await fetch(
      `https://cloudresourcemanager.googleapis.com/v1/projects/${encodeURIComponent(projectId)}:testIamPermissions`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ permissions: [permission] }),
        signal: AbortSignal.timeout(5_000)
      }
    );
    if (!response.ok) throw new Error("Firebase permission check failed");
    ({ permissions } = await response.json() as { permissions?: string[] });
    if (permissions !== undefined && !Array.isArray(permissions)) throw new Error("Invalid permission response");
  } catch {
    throw conflict("Izin pembaruan akun Firebase belum dapat diperiksa. Coba lagi.");
  }
  if (!permissions?.includes(permission)) {
    throw conflict("Autentikator belum dapat dinonaktifkan. Berikan izin firebaseauth.users.update kepada layanan NexCoop.");
  }
}

export async function verifyFirebaseIdentity(idToken: string) {
  if (stagingLocalIdentityEnabled()) return verifyStagingIdentity(idToken);
  try {
    const token = await (await firebaseAuth()).verifyIdToken(idToken, true);
    const provider = z.enum(["google.com", "password"]).parse(token.firebase.sign_in_provider);
    const email = z.string().email().max(254).parse(token.email).toLowerCase();
    // Registration/session exchange requires a deliberate recent sign-in.
    const age = Date.now() / 1000 - token.auth_time;
    if (age > 600 || age < -60) throw new Error("Recent sign-in required");
    return { uid: token.uid, email, provider, authTime: token.auth_time, emailVerified: token.email_verified === true, firebaseMfa: token.firebase.sign_in_second_factor === "totp" };
  } catch {
    throw unauthorized("Sesi masuk tidak valid atau kedaluwarsa. Silakan masuk kembali.");
  }
}

/** Preserve the original Firebase authentication time across app refreshes. */
export async function assertFirebaseSession(uid: string, authTime: number | undefined) {
  if (stagingLocalIdentityEnabled()) return assertStagingSession(uid, authTime);
  try {
    if (!authTime) throw new Error("Missing authentication time");
    const user = await (await firebaseAuth()).getUser(uid);
    if (user.disabled || (user.tokensValidAfterTime && authTime * 1000 < Date.parse(user.tokensValidAfterTime)))
      throw new Error("Revoked session");
  } catch {
    throw unauthorized("Sesi berakhir. Silakan masuk kembali.");
  }
}
