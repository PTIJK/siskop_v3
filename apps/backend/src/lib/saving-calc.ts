import { Prisma } from "@prisma/client";
import type { SavingPeriodUnit } from "@siskop/types";

/**
 * Bunga simpanan per periode: a SavingConfig's `rate` is always a percent per
 * year (same assumption validateRegulatoryRate makes) — periodUnit only says
 * how often that annual rate gets calculated & credited, not a rescaling of
 * the number itself. Uses the same /360-day, 12x30-day convention as the
 * loan HARIAN rate type (see apps/backend/src/lib/loan-calc.ts).
 */
export function calculateSavingInterest(
  balance: Prisma.Decimal.Value,
  annualRatePct: Prisma.Decimal.Value,
  periodUnit: SavingPeriodUnit
): Prisma.Decimal {
  const divisor = periodUnit === "DAILY" ? 360 : periodUnit === "MONTHLY" ? 12 : 1;
  return new Prisma.Decimal(balance).mul(annualRatePct).div(100 * divisor)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** Daily-equivalent interest for an annual rate, regardless of the config's own periodUnit — lets a Bulanan/Tahunan config's daily amount be checked too. */
export function calculateDailySavingInterest(balance: Prisma.Decimal.Value, annualRatePct: Prisma.Decimal.Value): Prisma.Decimal {
  return calculateSavingInterest(balance, annualRatePct, "DAILY");
}
