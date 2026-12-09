import type { Prisma, SubscriptionPackage } from "@prisma/client";
import type { SubscriptionSnapshot } from "../../lib/pricing/engine.js";
import { db } from "../../lib/db.js";
import { withoutTenantScope } from "../../lib/tenant-scope.js";

/**
 * Records self-registrations that have no application row. A deploy runs the migration's
 * backfill while the previous API still accepts signups, so those would otherwise never
 * reach the approval queue. Follows the backfill's rules and is safe to run repeatedly:
 * the id and the unique tenantId make a second insert a no-op.
 */
export async function recordMissedRegistrations(): Promise<void> {
  const missed = await withoutTenantScope(async () =>
    db.tenant.findMany({
      where: { registrationApplication: { is: null }, subscription: { is: { createdVia: "REGISTRATION" } } },
      include: {
        subscription: { include: { package: true, supportPlan: true } },
        users: { where: { isPlatformAdmin: false }, orderBy: { createdAt: "asc" }, take: 1 },
        units: { orderBy: { createdAt: "asc" }, take: 1 },
        referral: true
      }
    })
  );
  if (!missed.length) return;

  await db.registrationApplication.createMany({
    skipDuplicates: true,
    data: missed.map((tenant) => {
      const subscription = tenant.subscription!;
      const snapshot = subscription.snapshot as unknown as Partial<SubscriptionSnapshot> | null;
      const pkg = subscription.package as SubscriptionPackage;
      const admin = tenant.users[0];
      return {
        id: `backfill_${tenant.id}`,
        tenantId: tenant.id,
        status: tenant.trialRequestedAt && !tenant.trialApprovedAt ? "PENDING" as const : "APPROVED" as const,
        submittedAt: tenant.trialRequestedAt ?? tenant.createdAt,
        decidedAt: tenant.trialApprovedAt,
        tenantName: tenant.name,
        registrationNo: tenant.registrationNo,
        cooperativeNik: tenant.odsCooperativeNik ?? tenant.jatimCooperativeNik,
        operationType: tenant.type,
        province: tenant.province,
        city: tenant.city,
        packageCode: snapshot?.packageCode ?? pkg.code ?? "",
        packageName: snapshot?.packageName ?? pkg.name,
        address: tenant.address,
        billingCycle: subscription.billingCycle,
        featureKeys: subscription.selectedFeatureKeys,
        addons: (subscription.addons ?? {}) as Prisma.InputJsonValue,
        supportPlanCode: subscription.supportPlan?.code ?? null,
        quotedAmountPerCycle: subscription.amountPerCycle,
        registryStatus: tenant.jatimVerifiedAt || tenant.odsVerifiedAt ? "MATCH" : null,
        registrySource: tenant.jatimVerifiedAt ? "JATIM" : tenant.odsVerifiedAt ? "ODS" : null,
        adminName: admin?.name ?? null,
        adminEmail: admin?.email ?? null,
        firstUnitType: tenant.units[0]?.type ?? null,
        referralCode: tenant.referral?.source === "REGISTRATION" ? tenant.referral.codeUsed : null
      };
    })
  });
}
