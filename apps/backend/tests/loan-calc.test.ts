import { describe, it, expect } from "vitest";
import { calculateLoan } from "../src/lib/loan-calc.js";

describe("calculateLoan", () => {
  it("rounds an exact half cent of flat margin up", () => {
    const result = calculateLoan(14.50, 1, 12, "KONVENSIONAL", "MARGIN");
    expect(result.totalInterest.toString()).toBe("0.15");
  });

  it("computes conventional (anuitas) monthly payment correctly", () => {
    const result = calculateLoan(3_000_000, 12, 12, "KONVENSIONAL", "BUNGA");

    expect(result.monthlyPayment.toNumber()).toBeCloseTo(266_546.37, 1);
    expect(result.totalAmount.toNumber()).toBeGreaterThan(3_000_000);
    expect(result.totalInterest.toNumber()).toBeCloseTo(result.totalAmount.toNumber() - 3_000_000, 2);
  });

  it("computes syariah (flat margin) total interest correctly", () => {
    const result = calculateLoan(3_000_000, 12, 12, "SYARIAH", "BAGI_HASIL");

    expect(result.totalInterest.toNumber()).toBeCloseTo(360_000, 2);
    expect(result.totalAmount.toNumber()).toBeCloseTo(3_360_000, 2);
    expect(result.monthlyPayment.toNumber()).toBeCloseTo(280_000, 2);
  });

  it("treats a MARGIN rate type as flat margin even for a KONVENSIONAL loan type", () => {
    const result = calculateLoan(1_000_000, 10, 10, "KONVENSIONAL", "MARGIN");
    expect(result.totalInterest.toNumber()).toBeCloseTo(1_000_000 * 0.1 * (10 / 12), 2);
  });

  it("divides principal evenly when the rate is zero", () => {
    const result = calculateLoan(1_200_000, 0, 12, "KONVENSIONAL", "BUNGA");
    expect(result.monthlyPayment.toNumber()).toBe(100_000);
    expect(result.totalInterest.toNumber()).toBe(0);
  });

  it("computes bunga harian (flat, /360 day-count) using the actual term days", () => {
    const result = calculateLoan(3_000_000, 12, 12, "KONVENSIONAL", "HARIAN", { termDays: 365 });

    // dailyRate = 12/360/100; totalInterest = 3_000_000 * dailyRate * 365
    expect(result.totalInterest.toNumber()).toBeCloseTo(365_000, 2);
    expect(result.totalAmount.toNumber()).toBeCloseTo(3_365_000, 2);
    expect(result.monthlyPayment.toNumber()).toBeCloseTo(3_365_000 / 12, 2);
  });

  it("falls back to a 30-day month when termDays is not supplied", () => {
    const result = calculateLoan(1_000_000, 10, 10, "KONVENSIONAL", "HARIAN");

    // 10 months * 30 days = 300 days, matching the flat-margin annual formula exactly.
    expect(result.totalInterest.toNumber()).toBeCloseTo(1_000_000 * 0.1 * (10 / 12), 2);
  });

  it("treats a zero rate as zero interest for HARIAN too", () => {
    const result = calculateLoan(1_200_000, 0, 12, "KONVENSIONAL", "HARIAN", { termDays: 365 });
    expect(result.totalInterest.toNumber()).toBe(0);
    expect(result.monthlyPayment.toNumber()).toBe(100_000);
  });

  // Regression lock for the two KONVENSIONAL calculation paths a real koperasi
  // chooses between when setting up a LoanConfig: BUNGA (anuitas, declining
  // balance) vs MARGIN (flat, jasa computed off the original principal
  // throughout). Guards against the two branches accidentally aliasing to
  // the same formula.
  it("produces different monthlyPayment for BUNGA (anuitas) vs MARGIN (flat) given identical inputs", () => {
    const anuitas = calculateLoan(5_000_000, 15, 12, "KONVENSIONAL", "BUNGA");
    const flat = calculateLoan(5_000_000, 15, 12, "KONVENSIONAL", "MARGIN");

    expect(anuitas.monthlyPayment.toNumber()).not.toBeCloseTo(flat.monthlyPayment.toNumber(), 0);
    expect(flat.totalInterest.toNumber()).toBeCloseTo(5_000_000 * 0.15 * (12 / 12), 2);
  });
});
