import { vi } from "vitest";
import request from "supertest";
import { db } from "../src/lib/db.js";
import { clearCatalogCache } from "../src/lib/pricing/catalog.js";
import { loadPricingSeed, parsePricingSeed } from "../src/lib/pricing/seed.js";
import { withoutTenantScope } from "../src/lib/tenant-scope.js";
import { verifyFirebaseIdentity } from "../src/modules/onboarding/firebase.js";
import { app, createPlatformAdminSession } from "./helpers.js";
import { seedJson } from "./pricing-fixture.js";

/** Callers mock ../src/modules/onboarding/firebase.js before importing this. */
export function signInAs(name: string) {
  vi.mocked(verifyFirebaseIdentity).mockResolvedValue({
    uid: `${name}-uid`, email: `${name}@decision-test.example`, provider: "password",
    authTime: Math.floor(Date.now() / 1000), emailVerified: true
  });
}

export async function resetRegistrations() {
  await db.registrationApplication.deleteMany({});
  await withoutTenantScope(async () => db.payment.deleteMany({}));
  await withoutTenantScope(async () => db.invoice.deleteMany({}));
  await withoutTenantScope(async () => db.tenantSubscription.deleteMany({}));
  await db.tenant.deleteMany({});
}

export async function resetCatalog() {
  await db.packageFeature.deleteMany({});
  await db.feature.deleteMany({});
  await db.subscriptionPackage.deleteMany({ where: { code: { not: null } } });
  await db.volumeAddon.deleteMany({});
  await db.supportPlan.deleteMany({});
  await db.pricingSetting.deleteMany({});
  await db.pricingVersion.deleteMany({});
  await db.pricingAuditLog.deleteMany({});
  clearCatalogCache();
}

export async function seedCatalog() {
  await resetCatalog();
  await loadPricingSeed(db, parsePricingSeed(seedJson({ withVat: false })));
  clearCatalogCache();
}

export const registrationBody = (over: Record<string, unknown> = {}) => ({
  subscription: { packageCode: "free", billingCycle: "MONTHLY" },
  tenantName: "Koperasi Putusan",
  registrationNo: "DECIDE-1",
  address: "Jl. Pengujian 1",
  type: "KONVENSIONAL",
  adminName: "Admin Uji",
  idToken: "verified-test-token",
  firstUnit: { type: "KSP", name: "Simpan pinjam" },
  ...over
});

export const registerCooperative = (over: Record<string, unknown> = {}) =>
  request(app()).post("/api/onboarding/register").send(registrationBody(over));

export const platformPost = (token: string, path: string, body: object = {}) =>
  request(app()).post(`/api/platform/registrations/${path}`).set("Authorization", `Bearer ${token}`).send(body);

export const platformOwner = () => createPlatformAdminSession();

/** Approves the application of one tenant, as a platform admin would. */
export async function approveTenant(tenantId: string, token?: string) {
  const accessToken = token ?? (await platformOwner()).accessToken;
  const { id } = await db.registrationApplication.findUniqueOrThrow({ where: { tenantId } });
  return platformPost(accessToken, `${id}/approve`);
}
