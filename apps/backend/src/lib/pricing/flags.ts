export type EnforcementMode = "off" | "shadow" | "on";

/**
 * PRICING_V2_ENFORCEMENT rollout switch. `on` (default): breaches are blocked.
 * `shadow` only logs breaches; `off` explicitly disables package checks.
 * Read per call so a deploy-time env change needs no code change.
 */
export function enforcementMode(): EnforcementMode {
  const v = process.env.PRICING_V2_ENFORCEMENT;
  return v === "off" || v === "shadow" ? v : "on";
}
