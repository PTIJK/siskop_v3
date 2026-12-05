import { onboardingApi } from "./api";
import { initializeApp } from "firebase/app";
import {
  initializeAuth, inMemoryPersistence, browserPopupRedirectResolver,
  GoogleAuthProvider, signInWithPopup, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, signOut, connectAuthEmulator,
  getMultiFactorResolver, multiFactor, TotpMultiFactorGenerator, type MultiFactorError
} from "firebase/auth";

// This module is loaded only by the lazy registration/login pages. Credentials
// live in memory for the exchange, then are cleared; SISKOP uses its httpOnly cookie.
const app = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
}, "siskop-onboarding");
const auth = initializeAuth(app, { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver });
if (import.meta.env.DEV && import.meta.env.VITE_FIREBASE_PROJECT_ID?.startsWith("demo-") && import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_URL) {
  const emulator = new URL(import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_URL);
  if (emulator.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(emulator.hostname)) throw new Error("Use a local Firebase Auth emulator");
  connectAuthEmulator(auth, emulator.toString(), { disableWarnings: true });
}
auth.languageCode = "id";
const google = new GoogleAuthProvider();
google.setCustomParameters({ prompt: "select_account" });
export type AuthMethod = "password" | "google";

class AuthenticatorUnavailable extends Error {}

export type AuthenticatorChallenge = {
  title: string;
  description: string;
  accounts?: { id: string; label: string }[];
  setup?: { qrUrl: string; key: string };
  verify: (value: string, accountId: string) => Promise<string>;
};
type RequestAuthenticatorCode = (challenge: AuthenticatorChallenge) => Promise<string>;

export async function identityToken(
  method: AuthMethod, email: string, password: string, register = false,
  requestCode?: RequestAuthenticatorCode
) {
  try {
    const credential = method === "google"
      ? await signInWithPopup(auth, google)
      : await passwordCredential(email, password, register);
    return await credential.user.getIdToken(true);
  } catch (error) {
    if (code(error) !== "auth/multi-factor-auth-required" || !requestCode) throw error;
    const resolver = getMultiFactorResolver(auth, error as MultiFactorError);
    const accounts = resolver.hints
      .filter((hint) => hint.factorId === TotpMultiFactorGenerator.FACTOR_ID)
      .map((hint, index) => ({ id: hint.uid, label: hint.displayName || `Autentikator ${index + 1}` }));
    if (accounts.length === 0) throw new AuthenticatorUnavailable();
    return requestCode({
      title: "Verifikasi dua langkah",
      description: "Masukkan kode 6 digit dari aplikasi autentikator.",
      accounts,
      verify: async (value, accountId) => {
        const assertion = TotpMultiFactorGenerator.assertionForSignIn(accountId, value);
        return (await resolver.resolveSignIn(assertion)).user.getIdToken();
      }
    });
  }
}

export async function setUpAuthenticator(requestCode: RequestAuthenticatorCode) {
  const user = auth.currentUser;
  if (!user) throw new Error("Sesi berakhir. Silakan masuk kembali.");
  await onboardingApi("/authenticator-enrollment", { idToken: await user.getIdToken() });
  if (!user.emailVerified) {
    await sendEmailVerification(user);
    return "verify-email";
  }
  const factors = multiFactor(user);
  if (factors.enrolledFactors.some((factor) => factor.factorId === TotpMultiFactorGenerator.FACTOR_ID)) return "already-enrolled";
  const secret = await TotpMultiFactorGenerator.generateSecret(await factors.getSession());
  await requestCode({
    title: "Siapkan aplikasi autentikator",
    description: "Pindai kode QR atau masukkan kunci secara manual, lalu masukkan kode 6 digit dari aplikasi.",
    setup: { qrUrl: secret.generateQrCodeUrl(user.email ?? "NexCoop", "NexCoop"), key: secret.secretKey },
    verify: async (value) => {
      await factors.enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret, value), "NexCoop");
      return "";
    }
  });
  return "enrolled";
}

async function passwordCredential(email: string, password: string, register: boolean) {
  if (!register) return signInWithEmailAndPassword(auth, email, password);
  try {
    return await createUserWithEmailAndPassword(auth, email, password);
  } catch (error) {
    // A previous registration attempt may have created Firebase identity before
    // the workspace request failed. Resume only after proving the same password.
    if (code(error) !== "auth/email-already-in-use") throw error;
    return signInWithEmailAndPassword(auth, email, password);
  }
}
export async function clearFirebaseIdentity() { await signOut(auth); }
export async function resetPassword(email: string) { await sendPasswordResetEmail(auth, email); }
function code(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
}
export function firebaseError(error: unknown): string | null {
  if (error instanceof AuthenticatorUnavailable) return "Akun ini memerlukan aplikasi autentikator. Hubungi pengelola NexCoop.";
  const messages: Record<string, string> = {
    "auth/invalid-verification-code": "Kode tidak cocok. Gunakan kode terbaru dari aplikasi autentikator.",
    "auth/code-expired": "Kode kedaluwarsa. Gunakan kode terbaru dari aplikasi autentikator.",
    "auth/invalid-credential": "Email atau kata sandi tidak cocok. Gunakan metode masuk saat mendaftar.",
    "auth/wrong-password": "Email atau kata sandi tidak cocok.",
    "auth/user-not-found": "Email atau kata sandi tidak cocok.",
    "auth/weak-password": "Kata sandi belum memenuhi persyaratan keamanan. Coba kata sandi yang lebih panjang.",
    "auth/password-does-not-meet-requirements": "Kata sandi belum memenuhi kebijakan akun. Coba gunakan kata sandi dari pengelola kata sandi.",
    "auth/email-already-in-use": "Email sudah terdaftar. Silakan masuk untuk melanjutkan.",
    "auth/invalid-email": "Periksa kembali alamat email Anda.",
    "auth/popup-closed-by-user": "Jendela Google ditutup. Silakan coba lagi.",
    "auth/cancelled-popup-request": "Permintaan Google dibatalkan. Silakan coba lagi.",
    "auth/popup-blocked": "Izinkan pop-up untuk melanjutkan dengan Google.",
    "auth/account-exists-with-different-credential": "Email ini menggunakan metode masuk lain. Masuk dengan metode yang Anda gunakan saat mendaftar.",
    "auth/too-many-requests": "Terlalu banyak percobaan. Silakan coba lagi nanti.",
    "auth/network-request-failed": "Koneksi terputus. Periksa internet Anda dan coba lagi.",
    "auth/user-disabled": "Akun tidak aktif. Hubungi pengelola.",
    "auth/unauthorized-domain": "Alamat situs ini belum diizinkan untuk Google. Hubungi pengelola."
  };
  return messages[code(error)] ?? (code(error).startsWith("auth/") ? "Belum dapat masuk. Silakan coba kembali." : null);
}

/** Explicit invitation action: register/sign in, then send a verification email if needed. */
export async function verifyInvitationEmail(email: string, password: string, register: boolean) {
  const credential = await passwordCredential(email, password, register);
  if (!credential.user.emailVerified) await sendEmailVerification(credential.user);
}
