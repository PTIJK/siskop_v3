import { Prisma } from "@prisma/client";
import type { LoanType, RateType } from "@siskop/types";

export interface LoanCalculation {
  monthlyPayment: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  totalInterest: Prisma.Decimal;
}

function roundMoney(amount: Prisma.Decimal): Prisma.Decimal {
  return amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function calculateLoan(
  principalAmount: Prisma.Decimal.Value,
  annualRate: Prisma.Decimal.Value,
  termMonths: number,
  loanType: LoanType,
  rateType: RateType,
  options?: { termDays?: number; marginDays?: number }
): LoanCalculation {
  const principal = new Prisma.Decimal(principalAmount);
  const rate = new Prisma.Decimal(annualRate);
  let totalInterest: Prisma.Decimal;
  let monthlyPayment: Prisma.Decimal;

  if (rateType === "HARIAN") {
    // Actual calendar days when supplied, with the existing 360-day convention.
    const termDays = options?.termDays ?? termMonths * 30;
    totalInterest = principal.mul(rate).mul(termDays).div(36_000);
    monthlyPayment = principal.plus(totalInterest).div(termMonths);
  } else if (loanType === "SYARIAH" || rateType === "MARGIN") {
    totalInterest = options?.marginDays === undefined
      ? principal.mul(rate).mul(termMonths).div(1_200)
      : principal.mul(rate).mul(options.marginDays).div(36_500);
    monthlyPayment = principal.plus(totalInterest).div(termMonths);
  } else if (rate.isZero()) {
    totalInterest = new Prisma.Decimal(0);
    monthlyPayment = principal.div(termMonths);
  } else {
    const monthlyRate = rate.div(1_200);
    const discount = new Prisma.Decimal(1).plus(monthlyRate).pow(-termMonths);
    monthlyPayment = principal.mul(monthlyRate).div(new Prisma.Decimal(1).minus(discount));
    totalInterest = monthlyPayment.mul(termMonths).minus(principal);
  }

  return {
    monthlyPayment: roundMoney(monthlyPayment),
    totalAmount: roundMoney(principal.plus(totalInterest)),
    totalInterest: roundMoney(totalInterest)
  };
}
