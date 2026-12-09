import { createHmac, randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { unauthorized } from "../../lib/errors.js";
import { escapeHtml, resendConfiguration, sendResendEmail } from "../onboarding/resend.js";
import { localTotpKey } from "./local-totp.js";
import { staffLocalPasswordEnabled } from "./staff-password-activation.js";

export const accountEmail = z.string().trim().email().max(254).transform(value => value.toLowerCase());
export const localAccountPassword = z.string().min(15).max(72)
  .refine(value => Buffer.byteLength(value) <= 72 && !/\p{Cs}/u.test(value));
export const localAccountToken = z.string().min(1).max(2048);
type Purpose = "registration" | "password-reset" | "invitation";
const audience = (purpose: Purpose) => `nexkop-${purpose}`;
const secret = (purpose: Purpose) => createHmac("sha256", localTotpKey()).update(audience(purpose)).digest();

export function localAccountsEnabled() {
  return staffLocalPasswordEnabled() && process.env.NEXKOP_LOCAL_ACCOUNTS_ENABLED === "true";
}

export function readAccountEmailToken(purpose: Purpose, token: string): unknown {
  if (!localAccountsEnabled()) throw unauthorized();
  try {
    const decoded = jwt.verify(token, secret(purpose), { algorithms: ["HS256"], audience: audience(purpose) });
    return z.object({ email: accountEmail, identityId: z.string().optional(), version: z.number().int().optional(),
      invitation: z.string().optional() }).parse(decoded);
  } catch {
    throw unauthorized("Tautan tidak valid atau sudah kedaluwarsa.");
  }
}

export async function sendAccountEmailToken(
  purpose: Purpose, email: string, claims: { identityId?: string; version?: number; invitation?: string } = {}
) {
  if (!localAccountsEnabled()) throw unauthorized();
  const config = resendConfiguration();
  if (!config) throw new Error("NexKop account email is not configured");
  const nonce = randomBytes(20).toString("hex");
  const token = jwt.sign({ email, ...claims }, secret(purpose),
    { algorithm: "HS256", audience: audience(purpose), expiresIn: "20m", jwtid: nonce });
  const [label, path] = purpose === "password-reset" ? ["Atur ulang kata sandi", "/login"]
    : purpose === "invitation" ? ["Terima undangan", "/invite"] : ["Verifikasi email pendaftaran", "/register"];
  const url = new URL(path, config.loginUrl);
  url.hash = new URLSearchParams({ [purpose]: token }).toString();
  await sendResendEmail({ from: config.from, to: [email], subject: `${label} NexKop`,
    text: `${label} NexKop\n\n${url.href}\n\nTautan berlaku 20 menit.`,
    html: `<p><a href="${escapeHtml(url.href)}">${label}</a></p><p>Tautan berlaku 20 menit.</p>`,
    tags: [{ name: "purpose", value: purpose }] }, `${purpose}/${nonce}`, config.apiKey);
}

const codePurpose = "registration-code";
function registrationCodeValue(nonce: string, code: string) {
  return createHmac("sha256", secret("registration")).update(nonce).update("\0").update(code).digest("hex");
}

export async function sendRegistrationEmailCode(email: string) {
  if (!localAccountsEnabled()) throw unauthorized();
  const config = resendConfiguration();
  if (!config) throw new Error("NexKop account email is not configured");
  const nonce = randomBytes(20).toString("hex");
  const code = randomBytes(6).toString("hex").toUpperCase();
  const challenge = jwt.sign({ email, nonce, digest: registrationCodeValue(nonce, code) }, secret("registration"),
    { algorithm: "HS256", audience: codePurpose, expiresIn: "20m" });
  await sendResendEmail({ from: config.from, to: [email], subject: "Kode verifikasi pendaftaran NexKop",
    text: `Kode verifikasi NexKop: ${code}. Kode berlaku 20 menit.`,
    html: `<p>Kode verifikasi NexKop: <strong>${code}</strong></p><p>Kode berlaku 20 menit.</p>`,
    tags: [{ name: "purpose", value: codePurpose }] }, `${codePurpose}/${nonce}`, config.apiKey);
  return challenge;
}

export function assertRegistrationEmailCode(email: string, challenge: string, code: string) {
  if (!localAccountsEnabled()) throw unauthorized();
  try {
    const verified = z.object({ email: accountEmail, nonce: z.string(), digest: z.string() }).parse(
      jwt.verify(challenge, secret("registration"), { algorithms: ["HS256"], audience: codePurpose })
    );
    if (verified.email === email && verified.digest === registrationCodeValue(verified.nonce, code.toUpperCase())) return;
  } catch {
    // Use the same error for invalid and expired responses.
  }
  throw unauthorized("Kode verifikasi email tidak valid atau sudah kedaluwarsa.");
}
