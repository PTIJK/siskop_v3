import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma } from "@prisma/client";
import { db } from "../lib/db.js";
import { withoutTenantScope } from "../lib/tenant-scope.js";
import { loadPricingSeed, parsePricingSeed } from "../lib/pricing/seed.js";
import { buildSubscriptionSnapshot, quote } from "../lib/pricing/engine.js";
import { getPublishedCatalog } from "../lib/pricing/catalog.js";
import { provisionTenantInTx } from "../modules/tenants/provision.js";
import { createStagingAccount, stagingLocalIdentityEnabled } from "../modules/onboarding/staging-local.js";

export async function seedStagingWorkspace() {
  if (!stagingLocalIdentityEnabled()) throw new Error("Staging-only bootstrap");
  const tenantCount = await db.tenant.count();
  if (tenantCount) {
    const ready = await withoutTenantScope(() => db.user.count({ where: { isPlatformAdmin: true, identity: { localEmail: "operator@nextcoop.tech" } } }));
    if (!ready) throw new Error("Refusing to seed a populated database without its staging administrator");
    console.log(JSON.stringify({ already_initialized: true })); return;
  }
  const operatorPassword = process.env.STAGING_OPERATOR_PASSWORD;
  const demoPassword = process.env.STAGING_DEMO_PASSWORD;
  if (!operatorPassword || operatorPassword.length < 20 || !demoPassword || demoPassword.length < 20)
    throw new Error("Generated staging credentials required");
  if (await db.pricingVersion.count() === 0) {
    const input = JSON.parse(await readFile("/run/staging-catalog.json", "utf8"));
    input.settings.paymentProvider = "manual";
    input.settings.paymentInstructions = "Hubungi Info@inovasijayakarsa.id untuk bantuan dan penagihan.";
    const free = input.packages.find((item: { code: string }) => item.code === "free");
    if (!free) throw new Error("Trial package required");
    free.priceMonthly = 0; free.priceYearly = 0;
    await loadPricingSeed(db, parsePricingSeed(input));
  }
  const catalog = await getPublishedCatalog();
  const selection = { packageCode: "enterprise", billingCycle: "MONTHLY" as const };
  const priced = quote(selection, catalog, { publicOnly: false });
  const snapshot = buildSubscriptionSnapshot(selection, catalog, { publicOnly: false });
  await db.$transaction(async tx => {
    const { tenant, roles } = await provisionTenantInTx(tx, { name: "Koperasi Demo Staging", slug: "demo",
      registrationNo: "HOSTINGER-STAGING-DEMO", address: "Data sintetis untuk pengujian NexCoop",
      type: "KONVENSIONAL", firstUnit: { type: "KSP", name: "Simpan Pinjam" } });
    const role = roles.find(item => item.name === "Super Admin");
    if (!role) throw new Error("Administrator role missing");
    for (const [email, password, name, isPlatformAdmin] of [
      ["operator@nextcoop.tech", operatorPassword, "Operator Staging", true],
      ["demo@nextcoop.tech", demoPassword, "Pengurus Demo", false]
    ] as const) {
      const account = await createStagingAccount(tx, { email, password }, true);
      await tx.user.create({ data: { tenantId: tenant.id, roleId: role.id, email, name,
        firebaseUid: account.firebaseUid, authProvider: "password", isPlatformAdmin } });
    }
    const pkg = await tx.subscriptionPackage.findUniqueOrThrow({ where: { code: "enterprise" } });
    await tx.tenant.update({ where: { id: tenant.id }, data: { isActive: true, packageId: pkg.id, setupStep: "CAPITAL" } });
    await tx.tenantSubscription.create({ data: { tenantId: tenant.id, packageId: pkg.id, pricingVersion: catalog.version,
      billingCycle: "MONTHLY", snapshot: snapshot as unknown as Prisma.InputJsonValue,
      amountPerCycle: new Prisma.Decimal(priced.amountPerCycle), status: "ACTIVE", startsAt: new Date(), createdVia: "ADMIN" } });
  }, { timeout: 30_000 });
  console.log(JSON.stringify({ initialized: true, synthetic_tenants: 1, local_accounts: 2, production_data_imported: false }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void seedStagingWorkspace().finally(() => db.$disconnect()).catch(() => { console.error("Staging bootstrap failed; inspect private diagnostics"); process.exitCode = 1; });
}
