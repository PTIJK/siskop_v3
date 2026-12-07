import { expect, it } from "vitest";
import { totpAt, verifyTotp } from "../src/modules/auth/local-totp.js";

it("matches the last six digits of the RFC 6238 SHA-1 reference vectors", () => {
  const secret = Buffer.from("12345678901234567890");
  expect(totpAt(secret, Math.floor(59 / 30))).toBe("287082");
  expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe("081804");
  expect(verifyTotp(secret, "287082", 60_000)).toBe(1);
  expect(() => verifyTotp(secret, "287082", 90_000)).toThrow();
});
