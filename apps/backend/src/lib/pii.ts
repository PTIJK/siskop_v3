import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// AES-256-GCM for personal data at rest. Layout: nonce (12) | auth tag (16) | ciphertext.
function key(): Buffer {
  const encoded = process.env.REGISTRATION_PII_KEY ?? "";
  const bytes = Buffer.from(encoded, "base64url");
  if (bytes.length !== 32) throw new Error("REGISTRATION_PII_KEY must be 32 bytes, base64url");
  return bytes;
}

/** `context` binds the value to its record, so a sealed value copied elsewhere does not open. */
export function sealPii(value: string, context: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), nonce);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64url");
}

/** Null when the value cannot be read: missing or changed key, wrong record, or tampering. */
export function openPii(sealed: string, context: string): string | null {
  try {
    const bytes = Buffer.from(sealed, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(bytes.subarray(12, 28));
    decipher.setAAD(Buffer.from(context));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
