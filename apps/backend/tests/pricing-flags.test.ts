import { afterEach, describe, expect, it, vi } from "vitest";
import { enforcementMode } from "../src/lib/pricing/flags.js";

afterEach(() => vi.unstubAllEnvs());

describe("package enforcement default", () => {
  it.each([undefined, "", "ON", "typo"])("enforces limits when the setting is %s", (value) => {
    vi.stubEnv("PRICING_V2_ENFORCEMENT", value);
    expect(enforcementMode()).toBe("on");
  });

  it.each(["on", "off", "shadow"] as const)("keeps the explicit %s mode", (mode) => {
    vi.stubEnv("PRICING_V2_ENFORCEMENT", mode);
    expect(enforcementMode()).toBe(mode);
  });
});
