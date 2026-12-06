import { onboardingApi } from "./api";
export type { AuthMethod, AuthenticatorChallenge } from "./firebase-provider";
type Firebase = typeof import("./firebase-provider");
export const localIdentity = import.meta.env.VITE_IDENTITY_PROVIDER === "staging-local";
let provider: Firebase | undefined;
let loading: Promise<Firebase> | undefined;
async function firebase() {
  loading ??= import("./firebase-provider");
  provider ??= await loading;
  return provider;
}
export async function identityToken(...args: Parameters<Firebase["identityToken"]>) {
  if (!localIdentity) return (await firebase()).identityToken(...args);
  const [method, email, password, register = false] = args;
  if (method !== "password") throw new Error("Staging menggunakan email dan kata sandi.");
  return (await onboardingApi<{ idToken: string }>("/local-identity", { email, password, register })).idToken;
}
export async function clearFirebaseIdentity() {
  if (!localIdentity && provider) await provider.clearFirebaseIdentity();
}
export async function resetPassword(email: string) {
  if (localIdentity) throw new Error("Hubungi pengelola staging untuk mengatur ulang akun uji.");
  return (await firebase()).resetPassword(email);
}
export async function setUpAuthenticator(...args: Parameters<Firebase["setUpAuthenticator"]>) {
  if (localIdentity) throw new Error("Autentikator Firebase tidak digunakan di staging.");
  return (await firebase()).setUpAuthenticator(...args);
}
export async function verifyInvitationEmail(...args: Parameters<Firebase["verifyInvitationEmail"]>) {
  if (localIdentity) throw new Error("Gunakan akun uji yang telah diverifikasi pengelola staging.");
  return (await firebase()).verifyInvitationEmail(...args);
}
export function firebaseError(error: unknown): string | null {
  return localIdentity ? error instanceof Error ? error.message : null : provider?.firebaseError(error) ?? null;
}
