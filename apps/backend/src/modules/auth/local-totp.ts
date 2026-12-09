import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { unauthorized } from "../../lib/errors.js";

export const totpCode = z.string().regex(/^\d{6}$/);

export function localTotpKey() {
  const encoded = process.env.STAFF_LOCAL_TOTP_KEY ?? "";
  const key = Buffer.from(encoded, "base64url");
  if (key.length !== 32 || key.toString("base64url") !== encoded) throw new Error("Invalid STAFF_LOCAL_TOTP_KEY");
  return key;
}

function base32(bytes: Buffer) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...bytes].map(byte => byte.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{1,5}/g) ?? []).map(group => alphabet[Number.parseInt(group.padEnd(5, "0"), 2)]).join("");
}

export function sealTotp(data: Buffer, context: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", localTotpKey(), nonce);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64url");
}

export function openTotp(value: string, context: string) {
  const key = localTotpKey();
  try {
    const bytes = Buffer.from(value, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    decipher.setAAD(Buffer.from(context));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
  } catch {
    throw unauthorized("Verifikasi autentikator tidak valid.");
  }
}

export function totpAt(secret: Buffer, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export function verifyTotp(secret: Buffer, input: string, now = Date.now()) {
  const step = Math.floor(now / 30_000);
  const code = Buffer.from(totpCode.parse(input));
  for (const candidate of [step, step - 1]) {
    if (candidate >= 0 && timingSafeEqual(code, Buffer.from(totpAt(secret, candidate)))) return candidate;
  }
  throw unauthorized("Kode autentikator tidak cocok. Gunakan kode terbaru.");
}

export function startTotpEnrollment(identityId: string, email: string, temporaryHash: string) {
  const raw = randomBytes(20);
  const secret = base32(raw);
  const expires = Buffer.alloc(8);
  expires.writeBigUInt64BE(BigInt(Date.now() + 10 * 60_000));
  const challenge = sealTotp(Buffer.concat([expires, raw]), `enroll:${identityId}:${temporaryHash}`);
  const label = encodeURIComponent(`NexKop:${email}`);
  return { challenge, secret, url: `otpauth://totp/${label}?secret=${secret}&issuer=NexKop` };
}

export function finishTotpEnrollment(identityId: string, temporaryHash: string, challenge: string, code: string) {
  const data = openTotp(challenge, `enroll:${identityId}:${temporaryHash}`);
  if (data.length !== 28 || data.readBigUInt64BE() <= BigInt(Date.now())) throw unauthorized("Penyiapan autentikator kedaluwarsa.");
  const secret = data.subarray(8);
  return { localTotpSecret: sealTotp(secret, `staff:${identityId}`), localTotpLastStep: verifyTotp(secret, code) };
}
