import { createCipheriv, scrypt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { openTotp, sealTotp } from "./local-totp.js";

export const importedStaffPasswordPrefix = "firebase-scrypt:";
const bytes = z.string().min(1).max(1024).regex(/^[a-zA-Z0-9+/_-]+={0,2}$/)
  .transform(value => Buffer.from(value, "base64url"))
  .refine(value => value.length > 0);
const passwordHashSchema = z.object({
  signerKey: bytes, saltSeparator: z.union([z.literal("").transform(() => Buffer.alloc(0)), bytes]),
  rounds: z.number().int().min(1).max(8), memoryCost: z.number().int().min(10).max(16),
  hash: bytes, salt: bytes
}).strict().refine(value => value.hash.length === value.signerKey.length);

export function sealImportedStaffPassword(accountId: string, input: unknown) {
  passwordHashSchema.parse(input);
  return importedStaffPasswordPrefix + sealTotp(Buffer.from(JSON.stringify(input)), `staff-password:${accountId}`);
}

export async function verifyImportedStaffPassword(accountId: string, password: string, stored: string) {
  const opened = openTotp(stored.slice(importedStaffPasswordPrefix.length), `staff-password:${accountId}`);
  const data = passwordHashSchema.parse(JSON.parse(opened.toString("utf8")));
  const salt = Buffer.concat([data.salt, data.saltSeparator]);
  const key = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 2 ** data.memoryCost, r: data.rounds, p: 1, maxmem: 80 * 1024 * 1024 },
      (error, hash) => error ? reject(error) : resolve(hash));
  });
  const cipher = createCipheriv("aes-256-ctr", key, Buffer.alloc(16));
  return timingSafeEqual(data.hash, Buffer.concat([cipher.update(data.signerKey), cipher.final()]));
}
