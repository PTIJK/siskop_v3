/**
 * Dashboard chart colours, taken from the theme tokens so light and dark both
 * follow the existing theme. Series are also told apart
 * by line style, never by colour alone (design.md §9.8).
 */
export const SERIES = {
  primary: "hsl(var(--chart-1))",
  secondary: "hsl(var(--info))"
} as const;

/** Status colours: reserved for good/warning/critical state, always shown with a label. */
export const STATUS = {
  good: "hsl(var(--success))",
  warning: "hsl(var(--warning))",
  critical: "hsl(var(--destructive))"
} as const;

/** One colour per KOL level (design.md §2.4); the level number is also printed in each segment. */
export const KOL_COLORS = {
  LANCAR: "#34d399",
  DALAM_PERHATIAN: "#64748b",
  KURANG_LANCAR: "#d97706",
  DIRAGUKAN: "#ea580c",
  MACET: "#dc2626"
} as const;
