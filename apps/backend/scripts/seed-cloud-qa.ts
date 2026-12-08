import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { db } from "../src/lib/db.js";
import { registerTenant } from "../src/modules/auth/service.js";
import { firebaseAuth } from "../src/modules/onboarding/firebase.js";
import { loadPricingSeed, parsePricingSeed } from "../src/lib/pricing/seed.js";
import { getPublishedCatalog } from "../src/lib/pricing/catalog.js";
import { buildSubscriptionSnapshot, quote } from "../src/lib/pricing/engine.js";
import { TRIAL_MS } from "../src/modules/onboarding/trial.js";

async function main() {
  const target = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV !== "test" || process.env.SISKOP_CLOUD_QA !== "1" ||
      target.hostname !== "127.0.0.1" || target.pathname !== "/nexcoop_cloud_qa" ||
      process.env.FIREBASE_PROJECT_ID !== "demo-nexcoop-cloud" ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9109")
    throw new Error("Cloud QA seed requires the disposable database and demo Firebase emulator.");
  if (await db.tenant.count()) throw new Error("Cloud QA seed requires an empty database; existing tenants were preserved.");
  const seed = parsePricingSeed(JSON.parse(await readFile("../../docs/package-modules/pricing.seed.json", "utf8")));
  await loadPricingSeed(db, seed);
  const catalog = await getPublishedCatalog();
  const accounts = [];
  for (const tag of ["owner", "paid", "trial", "trial-pending"] as const) {
    const email = `${tag}@cloud-qa.example.test`;
    const password = `Qa1!${randomBytes(12).toString("hex")}`;
    const slug = `cloud-${tag}`;
    const session = await registerTenant({
      tenantName: `Koperasi Cloud QA ${tag}`, slug, registrationNo: `CLOUD-QA-${tag}`,
      address: "Alamat pengujian sintetis", type: "KONVENSIONAL", adminName: `QA ${tag}`,
      adminEmail: email, password, firstUnit: { type: "KSP", name: "Simpan Pinjam" }
    });
    const tenantId = session.user.tenantId;
    const identity = await (await firebaseAuth()).createUser({ email, password, emailVerified: true });
    await db.user.update({ where: { id: session.user.id, tenantId }, data: {
      firebaseUid: identity.uid, authProvider: "password", passwordHash: null, isPlatformAdmin: tag === "owner"
    } });
    const isTrial = tag.startsWith("trial");
    const selection = { packageCode: isTrial ? "free" : "enterprise", billingCycle: "MONTHLY" as const };
    const pkg = await db.subscriptionPackage.findUniqueOrThrow({ where: { code: selection.packageCode } });
    const now = new Date();
    await db.tenantSubscription.create({ data: {
      tenantId, packageId: pkg.id, pricingVersion: catalog.version, billingCycle: "MONTHLY",
      snapshot: buildSubscriptionSnapshot(selection, catalog) as never,
      amountPerCycle: quote(selection, catalog).amountPerCycle, status: "ACTIVE", startsAt: now, createdVia: "REGISTRATION"
    } });
    await db.tenant.update({ where: { id: tenantId }, data: {
      packageId: pkg.id, setupStep: tag === "owner" ? null : "CAPITAL", isActive: tag !== "trial-pending",
      ...(isTrial ? { trialRequestedAt: now } : {}),
      ...(tag === "trial" ? { trialApprovedAt: now, trialEndsAt: new Date(now.getTime() + TRIAL_MS) } : {})
    } });
    accounts.push({ email, password, workspace: slug, loginUrl: "http://localhost:3000/login" });
  }
  await writeFile(process.env.SISKOP_CLOUD_QA_OUTPUT!, JSON.stringify(accounts, null, 2), { mode: 0o600 });
  console.log("Created synthetic owner, paid, approved trial and pending trial. No financial transactions were seeded.");
}

main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
