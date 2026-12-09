import { Prisma } from "@prisma/client";

/**
 * Principal still owed on a loan: the unpaid principal of its schedule when it has one,
 * otherwise (a loan older than the schedule feature) the remaining payable scaled by the
 * principal share of the total, the same flat split the rest of the system uses.
 */
export const outstandingPrincipalSql = (tenantId: string) => Prisma.sql`COALESCE(
  (SELECT SUM(i."principalDue" - i."principalPaid") FROM "LoanInstallment" i WHERE i."loanId" = l."id" AND i."tenantId" = ${tenantId}),
  l."remainingAmount" * l."principalAmount" / NULLIF(l."totalAmount", 0),
  0)`;

export const activeLoansSql = (tenantId: string, unitId?: string) =>
  Prisma.sql`l."tenantId" = ${tenantId} AND l."status" = 'ACTIVE' ${unitId ? Prisma.sql`AND l."unitId" = ${unitId}` : Prisma.empty}`;
