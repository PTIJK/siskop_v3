import { afterEach, expect, it, vi } from "vitest";
import { sealImportedStaffPassword, verifyImportedStaffPassword } from "../src/modules/auth/imported-staff-password.js";

afterEach(() => vi.unstubAllEnvs());

it("verifies Firebase's published scrypt vector and binds the encrypted hash to one account", async () => {
  vi.stubEnv("STAFF_LOCAL_TOTP_KEY", Buffer.alloc(32, 48).toString("base64url"));
  const encrypted = sealImportedStaffPassword("account", {
    signerKey: "jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==",
    saltSeparator: "Bw==", rounds: 8, memoryCost: 14, salt: "42xEC+ixf3L2lw==",
    hash: "lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ=="
  });
  await expect(verifyImportedStaffPassword("account", "user1password", encrypted)).resolves.toBe(true);
  await expect(verifyImportedStaffPassword("account", "wrong-password", encrypted)).resolves.toBe(false);
  await expect(verifyImportedStaffPassword("different-account", "user1password", encrypted)).rejects.toThrow();
});
