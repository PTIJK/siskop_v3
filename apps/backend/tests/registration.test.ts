import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { db } from "../src/lib/db.js";
import { unauthorized } from "../src/lib/errors.js";
import { confirmPayment } from "../src/lib/payments/confirm.js";
import { clearCatalogCache } from "../src/lib/pricing/catalog.js";
import { getTenantEntitlements, clearEntitlementCache } from "../src/lib/pricing/entitlements.js";
import { loadPricingSeed, parsePricingSeed } from "../src/lib/pricing/seed.js";
import type { CatalogSnapshot } from "../src/lib/pricing/snapshot.js";
import { withoutTenantScope } from "../src/lib/tenant-scope.js";
import { verifyFirebaseIdentity } from "../src/modules/onboarding/firebase.js";
import { seedJson } from "./pricing-fixture.js";
import { approveFor } from "./approve-fixture.js";
import { status as registrationStatus } from "../src/modules/onboarding/service.js";

vi.mock("../src/modules/onboarding/firebase.js", () => ({ verifyFirebaseIdentity: vi.fn(), assertFirebaseSession: vi.fn() }));

const PREFIX = "REG-TEST";
const body = (over: Record<string, unknown> = {}) => ({
  subscription: { packageCode: "free", billingCycle: "MONTHLY" },
  tenantName: "Koperasi Uji",
  registrationNo: `${PREFIX}-1`,
  address: "Jl. Pengujian 1",
  type: "KONVENSIONAL",
  adminName: "Admin Uji",
  idToken: "verified-test-token",
  firstUnit: { type: "KSP", name: "Simpan pinjam" },
  ...over
});
const register = (over: Record<string, unknown> = {}, app = createApp()) => request(app).post("/api/onboarding/register").send(body(over));
const sub = (packageCode: string, extra: Record<string, unknown> = {}) => ({ subscription: { packageCode, billingCycle: "MONTHLY", ...extra } });

/** Registers, has the platform approve it, and returns the response with the status as it now stands. */
async function registerApproved(over: Record<string, unknown> = {}, app = createApp()) {
  const res = await register(over, app);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  await approveFor(res.body.data.tenantId);
  res.body.data = JSON.parse(JSON.stringify(await registrationStatus(res.body.data.tenantId)));
  return res;
}

async function resetCatalog() {
  await withoutTenantScope(async () => db.invoice.deleteMany({}));
  await withoutTenantScope(async () => db.tenantSubscription.deleteMany({}));
  await db.packageFeature.deleteMany({});
  await db.feature.deleteMany({});
  await db.subscriptionPackage.deleteMany({ where: { code: { not: null } } });
  await db.volumeAddon.deleteMany({});
  await db.supportPlan.deleteMany({});
  await db.pricingSetting.deleteMany({});
  await db.pricingVersion.deleteMany({});
  await db.pricingAuditLog.deleteMany({});
}
async function seed(withVat = false) {
  await resetCatalog();
  await loadPricingSeed(db, parsePricingSeed(seedJson({ withVat })));
  clearCatalogCache();
}
/** Publishes version 2 as a modified copy of version 1. */
async function publishV2(mutate: (s: CatalogSnapshot) => void) {
  const v1 = await db.pricingVersion.findUniqueOrThrow({ where: { version: 1 } });
  const snapshot = structuredClone(v1.snapshot) as unknown as CatalogSnapshot;
  mutate(snapshot);
  await db.pricingVersion.create({ data: { version: 2, snapshot: snapshot as never } });
  clearCatalogCache();
}
async function clean() {
  await withoutTenantScope(async () => db.payment.deleteMany({ where: { tenant: { registrationNo: { startsWith: PREFIX } } } }));
  await withoutTenantScope(async () => db.invoice.deleteMany({ where: { tenant: { registrationNo: { startsWith: PREFIX } } } }));
  await db.registrationApplication.deleteMany({});
  await db.tenant.deleteMany({ where: { registrationNo: { startsWith: PREFIX } } });
}
const subscriptionOf = (slugOrId: { tenantId: string }) =>
  withoutTenantScope(async () => db.tenantSubscription.findUniqueOrThrow({ where: { tenantId: slugOrId.tenantId } }));
const invoicesOf = (tenantId: string) => withoutTenantScope(async () => db.invoice.findMany({ where: { tenantId } }));
async function tenantBySlug(res: request.Response) {
  return db.tenant.findUniqueOrThrow({ where: { slug: res.body.data.slug } });
}

beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? "postgresql://localhost/missing").pathname.endsWith("_test"))
    throw new Error("Use a dedicated database ending in _test for these integration tests");
  process.env.JWT_SECRET ??= "test-secret";
});
beforeEach(async () => {
  vi.stubEnv("TENANT_LOGIN_SELECTION_ENABLED", "false");
  await clean();
  await seed();
  clearEntitlementCache();
  vi.mocked(verifyFirebaseIdentity)
    .mockReset()
    .mockResolvedValue({ uid: "reg-test-uid", email: "admin@reg-test.example", provider: "password", authTime: Math.floor(Date.now() / 1000), emailVerified: true });
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("RESEND_FROM_EMAIL", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await clean();
  await resetCatalog();
  await db.$disconnect();
});

describe("free registration", () => {
  it("keeps a new Free registration inactive until trial approval, without issuing an invoice", async () => {
    const res = await register();

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ tenantName: "Koperasi Uji", status: "ACTIVE", packageName: "Free", invoice: null });
    const tenant = await tenantBySlug(res);
    expect(tenant.isActive).toBe(false);
    expect(res.body.data.trial.state).toBe("PENDING_APPROVAL");
    expect(tenant.nextBillingDate).toBeNull();
    const s = await subscriptionOf({ tenantId: tenant.id });
    expect(s).toMatchObject({ status: "ACTIVE", createdVia: "REGISTRATION", billingCycle: "MONTHLY", pricingVersion: 1 });
    expect(s.amountPerCycle.toString()).toBe("0");
    expect(await invoicesOf(tenant.id)).toHaveLength(0);
  });

  it.each([true, false])("registers with a local Jatim match and records only matching identities (%s)", async (matching) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("blocked", { status: 403 })));
    try {
      const res = await register({
        cooperativeNik: "3573050110003",
        tenantName: matching ? "KOPERASI JASA GADAI RAP MAJU" : "Koperasi lain",
        registrationNo: "518/II/35.73.112/2015"
      });
      expect(res.status).toBe(201);
      const tenant = await tenantBySlug(res);
      expect(tenant.odsVerifiedAt).toBeNull();
      expect(tenant.odsCooperativeNik).toBeNull();
      expect(Boolean(tenant.jatimVerifiedAt)).toBe(matching);
      expect(tenant.jatimCooperativeNik).toBe(matching ? "3573050110003" : null);
      expect(Boolean(res.body.data.jatimVerifiedAt)).toBe(matching);
      expect(res.body.data.odsVerifiedAt).toBeNull();
    } finally {
      await db.tenant.deleteMany({ where: { registrationNo: "518/II/35.73.112/2015" } });
      vi.unstubAllGlobals();
    }
  });

  it("allows registration when neither ODS nor Jatim provides an identity", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("blocked", { status: 503 })));
    try {
      const res = await register({ cooperativeNik: "0000000000000" });
      expect(res.status).toBe(201);
      expect(res.body.data.odsVerifiedAt).toBeNull();
      expect(res.body.data.jatimVerifiedAt).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("binds the verified Firebase identity to the admin user and sets no password", async () => {
    const res = await register();
    const tenant = await tenantBySlug(res);

    const user = await db.user.findUniqueOrThrow({ where: { firebaseUid: "reg-test-uid" } });

    expect(user.tenantId).toBe(tenant.id);
    expect(user.email).toBe("admin@reg-test.example");
    expect(user.passwordHash).toBeNull();
    expect(user.authProvider).toBe("password");
  });

  it("gives the tenant entitlements from the subscription snapshot", async () => {
    const res = await register();
    const tenant = await tenantBySlug(res);

    const ent = await getTenantEntitlements(tenant.id);

    expect(ent?.packageCode).toBe("free");
    expect(ent?.hasFeature("config_coa")).toBe(true);
    expect(ent?.hasFeature("accounting_book")).toBe(false);
    expect(ent?.limits).toEqual({ members: 50, users: 1, savingTypes: 2, loanTypes: 2 });
  });

  it.each([false, true])("advances the guide with products prefilled = %s", async (prefilled) => {
    const app = createApp();
    const created = await register({}, app);
    expect(created.status).toBe(201);
    const tenant = await tenantBySlug(created);
    await approveFor(tenant.id);
    const login = await request(app).post("/api/onboarding/login").send({ idToken: "verified-test-token" });
    expect(login.status).toBe(200);
    const authorization = `Bearer ${login.body.data.session.accessToken}`;
    const getStep = async () => {
      const res = await request(app).get("/api/config/setup").set("Authorization", authorization);
      expect(res.status).toBe(200);
      return res.body.data.setupStep;
    };

    const createSaving = (name: string) => request(app).post("/api/savings/configs").set("Authorization", authorization)
      .send({ name, type: "SUKARELA", rateType: "BUNGA", rate: 9, periodUnit: "MONTHLY" }).expect(201);
    const createLoan = (name: string) => request(app).post("/api/loans/configs").set("Authorization", authorization)
      .send({ name, type: "KONVENSIONAL", rateType: "BUNGA", rate: 12, maxTermMonths: 12 }).expect(201);

    if (prefilled) {
      await createSaving("Sukarela 1");
      await createSaving("Sukarela 2");
      await createLoan("Pinjaman Anggota 1");
      await createLoan("Pinjaman Anggota 2");
    }
    expect(await getStep()).toBe("CAPITAL");
    await request(app).put("/api/config/modal-disetor").set("Authorization", authorization)
      .send({ modalDisetor: null }).expect(200);
    expect(await getStep()).toBe("CAPITAL");
    await request(app).put("/api/config/modal-disetor").set("Authorization", authorization)
      .send({ modalDisetor: "1000000" }).expect(200);
    if (!prefilled) {
      expect(await getStep()).toBe("SAVINGS");
      await createSaving("Sukarela");
      expect(await getStep()).toBe("LOANS");
      await createLoan("Pinjaman Anggota");
    }
    expect(await getStep()).toBe("BOOKKEEPING");
    for (const step of ["BOOKKEEPING", "CALENDAR", "TEAM"]) {
      await request(app).post("/api/config/setup/skip").set("Authorization", authorization).send({ step }).expect(200);
    }
    expect(await getStep()).toBe("DATA");
    await request(app).post("/api/config/setup/open-books").set("Authorization", authorization)
      .send({ mode: "fresh" }).expect(200);
    expect(await getStep()).toBeNull();
  });

  it("sends an unapproved trial administrator to the registration status", async () => {
    await register();

    const login = await request(createApp()).post("/api/onboarding/login").send({ idToken: "verified-test-token" });

    expect(login.status).toBe(200);
    expect(login.body.data.next).toBe("awaiting_payment");
    expect(login.body.data.status.trial.state).toBe("PENDING_APPROVAL");
    expect(login.body.data.session).toBeUndefined();
  });
});

describe("paid registration", () => {
  it.each(["MONTHLY", "YEARLY"])("keeps the same workspace through registration, payment and login (%s)", async (billingCycle) => {
    const server = createApp();
    const agent = request.agent(server);
    const created = await agent.post("/api/onboarding/register").send(body(sub("small", { billingCycle })));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const { tenantId } = created.body.data;
    expect(created.body.data).toMatchObject({ status: "PENDING_PAYMENT", awaitingApproval: true, invoice: null });
    await approveFor(tenantId);
    created.body.data = (await agent.get("/api/onboarding/status")).body.data;
    const { invoice } = created.body.data;
    const storedInvoice = (await invoicesOf(tenantId))[0]!;
    expect(created.body.data).toMatchObject({ status: "PENDING_PAYMENT", billingCycle, paymentInstructions: null });
    expect(invoice.status).toBe("OPEN");
    const signIn = () => agent.post("/api/onboarding/login").send({ idToken: "verified-test-token" });
    const pending = await signIn();
    expect(pending.body.data).toMatchObject({ next: "awaiting_payment", status: { tenantId } });
    expect(pending.body.data.session).toBeUndefined();
    await confirmPayment(storedInvoice.id, { method: "BANK_TRANSFER" });
    const paid = await agent.get("/api/onboarding/status");
    expect(paid.body.data).toMatchObject({ tenantId, status: "ACTIVE", invoice: { number: invoice.number, status: "PAID" } });
    const signedIn = await signIn();
    expect(signedIn.status, JSON.stringify(signedIn.body)).toBe(200);
    expect(signedIn.body.data).toMatchObject({ next: "dashboard", session: { user: { tenantId, email: "admin@reg-test.example" } } });
    const setup = await request(server).get("/api/config/setup")
      .auth(signedIn.body.data.session.accessToken, { type: "bearer" });
    expect(setup.status, JSON.stringify(setup.body)).toBe(200);
    expect(setup.body.data.setupStep).toBe("CAPITAL");
    expect(await invoicesOf(tenantId)).toHaveLength(1);
  });

  it.each(["MONTHLY", "YEARLY"])("activates a zero-priced Small registration billed %s on approval, without an invoice or trial", async (billingCycle) => {
    await publishV2(snapshot => {
      const pkg = snapshot.packages.find(pkg => pkg.code === "small")!;
      pkg.priceMonthly = "0.00";
      pkg.priceYearly = "0.00";
    });
    const server = createApp();
    const res = await registerApproved(sub("small", { billingCycle }), server);
    expect(res.body.data).toMatchObject({ status: "ACTIVE", invoice: null, trial: { state: "LEGACY", endsAt: null } });
    expect((await tenantBySlug(res)).isActive).toBe(true);
    expect(await invoicesOf(res.body.data.tenantId)).toHaveLength(0);
    const login = await request(server).post("/api/onboarding/login").send({ idToken: "verified-test-token" });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    expect(login.body.data.next).toBe("dashboard");
    expect(login.body.data.session.user.tenantId).toBe(res.body.data.tenantId);
  });

  it("after approval leaves a koperasi inactive with its location, a PENDING_PAYMENT subscription and one OPEN invoice", async () => {
    const res = await registerApproved({ ...sub("small"), province: "35", city: " Surabaya " });

    expect(res.body.data.status).toBe("PENDING_PAYMENT");
    const tenant = await tenantBySlug(res);
    expect(tenant).toMatchObject({ province: "35", city: "Surabaya" });
    expect(tenant.isActive).toBe(false);
    expect(tenant.setupStep).toBe("CAPITAL");
    expect(tenant.nextBillingDate).toBeNull();
    const s = await subscriptionOf({ tenantId: tenant.id });
    expect(s.status).toBe("PENDING_PAYMENT");
    expect(s.amountPerCycle.toString()).toBe("500000");
    const [inv, ...rest] = await invoicesOf(tenant.id);
    expect(rest).toHaveLength(0);
    expect(inv).toMatchObject({ type: "REGISTRATION", status: "OPEN" });
    expect(inv!.number).toMatch(/^INV-\d{6}-0001$/);
    expect(inv!.total.toString()).toBe("500000");
  });

  it("returns the invoice and payment instructions in the status", async () => {
    await publishV2((s) => {
      s.settings.paymentInstructions = "Transfer ke BCA 123456 a.n. SISKOP";
    });

    const res = await registerApproved(sub("small"));

    expect(res.body.data.paymentInstructions).toBe("Transfer ke BCA 123456 a.n. SISKOP");
    expect(res.body.data.invoice).toMatchObject({ subtotal: "500000", total: "500000", status: "OPEN" });
    expect(res.body.data.invoice.number).toMatch(/^INV-\d{6}-\d{4}$/);
    expect(new Date(res.body.data.invoice.dueDate).getTime()).toBeGreaterThan(Date.now() + 13 * 86400_000);
  });

  it("leaves paymentInstructions null until the owner enters them", async () => {
    const res = await registerApproved(sub("small"));
    expect(res.body.data.paymentInstructions).toBeNull();
  });

  it("adds the owner's VAT to the invoice total", async () => {
    await seed(true);

    const res = await registerApproved(sub("small"));

    expect(res.body.data.invoice).toMatchObject({ subtotal: "500000", taxRate: "0.11", taxAmount: "55000", total: "555000" });
  });

  it("bills the yearly support fee with the first invoice", async () => {
    const res = await registerApproved(sub("small", { supportPlanCode: "SP1" }));

    expect(res.body.data.invoice.subtotal).toBe("5500000");
    const tenant = await tenantBySlug(res);
    expect((await subscriptionOf({ tenantId: tenant.id })).supportPlanId).not.toBeNull();
  });

  it("gives a free package with a paid support plan a trial and an invoice", async () => {
    const res = await registerApproved(sub("free", { supportPlanCode: "SP1" }));

    expect(res.body.data.status).toBe("PENDING_PAYMENT");
    expect(res.body.data.invoice.total).toBe("5000000");
    expect((await tenantBySlug(res)).isActive).toBe(true);
  });

  it("quotes a Custom selection and stores its features", async () => {
    const res = await registerApproved(
      sub("custom", { featureKeys: ["unit_konsumen", "unit_pasar", "reports_market"] })
    );

    expect(res.status).toBe(201);
    expect(res.body.data.invoice.subtotal).toBe("400000");
    const tenant = await tenantBySlug(res);
    const s = await subscriptionOf({ tenantId: tenant.id });
    expect(s.selectedFeatureKeys.sort()).toEqual(["reports_market", "unit_konsumen", "unit_pasar"]);
  });

  it("numbers invoices in sequence", async () => {
    vi.mocked(verifyFirebaseIdentity).mockResolvedValueOnce({ uid: "u1", email: "u1@reg-test.example", provider: "password", authTime: Math.floor(Date.now() / 1000), emailVerified: true });
    const a = await registerApproved({ ...sub("small"), registrationNo: `${PREFIX}-A` });
    vi.mocked(verifyFirebaseIdentity).mockResolvedValueOnce({ uid: "u2", email: "u2@reg-test.example", provider: "password", authTime: Math.floor(Date.now() / 1000), emailVerified: true });
    const b = await registerApproved({ ...sub("small"), registrationNo: `${PREFIX}-B` });

    const n = (r: request.Response) => Number(r.body.data.invoice.number.split("-")[2]);
    expect(n(b)).toBe(n(a) + 1);
  });

  it("uses the newest published version, and leaves earlier subscriptions on theirs", async () => {
    const first = await registerApproved({ ...sub("small"), registrationNo: `${PREFIX}-V1` });
    await publishV2((s) => {
      s.packages.find((p) => p.code === "small")!.priceMonthly = "600000";
    });
    vi.mocked(verifyFirebaseIdentity).mockResolvedValue({ uid: "u-v2", email: "v2@reg-test.example", provider: "password", authTime: Math.floor(Date.now() / 1000), emailVerified: true });

    const second = await registerApproved({ ...sub("small"), registrationNo: `${PREFIX}-V2` });

    expect(second.body.data.invoice.total).toBe("600000");
    const s1 = await subscriptionOf({ tenantId: (await tenantBySlug(first)).id });
    const s2 = await subscriptionOf({ tenantId: (await tenantBySlug(second)).id });
    expect([s1.pricingVersion, s2.pricingVersion]).toEqual([1, 2]);
    expect(s1.amountPerCycle.toString()).toBe("500000");
  });
});

describe("the server never trusts the client's price or selection", () => {
  it("rejects a client-supplied price", async () => {
    const res = await register({ subscription: { packageCode: "small", billingCycle: "MONTHLY", amountPerCycle: "1" } });
    expect(res.status).toBe(422);
    expect(await db.tenant.count({ where: { registrationNo: { startsWith: PREFIX } } })).toBe(0);
  });

  it("rejects a client price placed beside the selection too", async () => {
    expect((await register({ ...sub("small"), price: "1", total: "1" })).status).toBe(422);
  });

  it("rejects an unknown or hidden package", async () => {
    expect((await register(sub("platinum"))).status).toBe(422);
    await publishV2((s) => {
      s.packages.find((p) => p.code === "small")!.isPublic = false;
    });
    expect((await register(sub("small"))).status).toBe(422);
  });

  it("rejects a Custom selection missing a requirement, and feature picking on a fixed package", async () => {
    expect((await register(sub("custom", { featureKeys: ["reports_market"] }))).status).toBe(422);
    expect((await register(sub("small", { featureKeys: ["unit_pasar"] }))).status).toBe(422);
  });

  it("answers 404 when nothing has been published", async () => {
    await db.pricingVersion.deleteMany({});
    clearCatalogCache();
    expect((await register(sub("free"))).status).toBe(404);
  });

  it("creates nothing when validation fails", async () => {
    await register(sub("platinum"));
    expect(await db.tenant.count({ where: { registrationNo: { startsWith: PREFIX } } })).toBe(0);
    expect(await withoutTenantScope(async () => db.user.count({ where: { firebaseUid: "reg-test-uid" } }))).toBe(0);
  });
});

describe("business type must agree with the package", () => {
  const unit = (type: string) => ({ firstUnit: { type, name: "Unit" } });

  it("allows KSP on every package", async () => {
    expect((await register({ ...sub("free"), ...unit("KSP") })).status).toBe(201);
  });

  it.each([["free"], ["small"]])("rejects a Konsumen koperasi on %s", async (pkg) => {
    const res = await register({ ...sub(pkg), ...unit("KONSUMEN") });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/Konsumen/i);
  });

  it("rejects a Pasar (JASA) koperasi on Small but allows it on Medium", async () => {
    expect((await register({ ...sub("small"), ...unit("JASA") })).status).toBe(422);
    expect((await register({ ...sub("medium"), ...unit("JASA") })).status).toBe(201);
  });

  it("allows Konsumen on Medium and on Custom with the Konsumen feature", async () => {
    expect((await register({ ...sub("medium"), ...unit("KONSUMEN"), registrationNo: `${PREFIX}-M` })).status).toBe(201);
    vi.mocked(verifyFirebaseIdentity).mockResolvedValue({ uid: "u-c", email: "c@reg-test.example", provider: "password", authTime: Math.floor(Date.now() / 1000), emailVerified: true });
    expect((await register({ ...sub("custom", { featureKeys: ["unit_konsumen"] }), ...unit("KONSUMEN"), registrationNo: `${PREFIX}-C` })).status).toBe(201);
  });

  it("rejects Custom without the matching feature", async () => {
    expect((await register({ ...sub("custom"), ...unit("KONSUMEN") })).status).toBe(422);
  });

  it("rejects unit types the package matrix does not cover", async () => {
    expect((await register({ ...sub("enterprise"), ...unit("PRODUSEN") })).status).toBe(422);
  });
});

describe("identity and duplicates", () => {
  it("requires an identity token", async () => {
    expect((await register({ idToken: undefined })).status).toBe(422);
  });

  it("rejects an invalid Firebase proof and creates nothing", async () => {
    vi.mocked(verifyFirebaseIdentity).mockRejectedValue(unauthorized());
    const res = await register();
    expect(res.status).toBe(401);
    expect(await db.tenant.count({ where: { registrationNo: { startsWith: PREFIX } } })).toBe(0);
  });

  it("rejects a duplicate registration number and a duplicate Firebase identity with 409, leaving no orphan tenant", async () => {
    expect((await register()).status).toBe(201);
    expect((await register({ tenantName: "Lain" })).status).toBe(409);
    expect((await register({ registrationNo: `${PREFIX}-OTHER` })).status).toBe(409);
    expect(await db.tenant.count({ where: { registrationNo: { startsWith: PREFIX } } })).toBe(1);
  });

  it("rejects reserved workspace names", async () => {
    expect((await register({ slug: "www" })).status).toBe(422);
  });
});

describe("registration status and resuming", () => {
  const cookieOf = (res: request.Response) => (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("siskop_onboarding="))!.split(";")[0]!;

  it("sets a signed registration cookie and serves the status from it, uncached", async () => {
    const app = createApp();
    const reg = await register(sub("small"), app);
    expect(reg.status).toBe(201);

    const res = await request(app).get("/api/onboarding/status").set("Cookie", cookieOf(reg));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: "PENDING_PAYMENT", packageName: "Small", tenantName: "Koperasi Uji" });
    expect(res.headers["cache-control"]).toMatch(/no-store/);
  });

  it("refuses a status request without a valid cookie", async () => {
    const app = createApp();
    expect((await request(app).get("/api/onboarding/status")).status).toBe(401);
    expect((await request(app).get("/api/onboarding/status").set("Cookie", "siskop_onboarding=not-a-token")).status).toBe(401);
  });

  it("will not take a raw tenant id as a cookie", async () => {
    const app = createApp();
    const reg = await register(sub("small"), app);
    const tenant = await tenantBySlug(reg);
    expect((await request(app).get("/api/onboarding/status").set("Cookie", `siskop_onboarding=${tenant.id}`)).status).toBe(401);
  });

  it("reflects payment: once the subscription is ACTIVE the status says so", async () => {
    const app = createApp();
    const reg = await register(sub("small"), app);
    const tenant = await tenantBySlug(reg);
    await withoutTenantScope(async () => db.tenantSubscription.update({ where: { tenantId: tenant.id }, data: { status: "ACTIVE" } }));
    await db.tenant.update({ where: { id: tenant.id }, data: { isActive: true } });

    const res = await request(app).get("/api/onboarding/status").set("Cookie", cookieOf(reg));

    expect(res.body.data.status).toBe("ACTIVE");
  });

  it("does not let an unpaid administrator sign in, and sends them to the awaiting-payment status", async () => {
    await register(sub("small"));

    const login = await request(createApp()).post("/api/onboarding/login").send({ idToken: "verified-test-token" });

    expect(login.status).toBe(200);
    expect(login.body.data).toMatchObject({ next: "awaiting_payment", status: { status: "PENDING_PAYMENT", packageName: "Small" } });
    expect(login.body.data.session).toBeUndefined();
    expect(JSON.stringify(login.body)).not.toContain("refreshToken");
  });

  it("recovers the registration with the same Firebase identity and sets the cookie again", async () => {
    const app = createApp();
    await registerApproved(sub("small"), app);

    const other = request.agent(app);
    const resumed = await other.post("/api/onboarding/firebase-resume").send({ idToken: "verified-test-token" });

    expect(resumed.status).toBe(200);
    expect(resumed.body.data).toMatchObject({ next: "awaiting_payment", status: { invoice: { status: "OPEN" } } });
    expect((await other.get("/api/onboarding/status")).status).toBe(200);
  });

  it("keeps each browser scoped and resumes by identity even with another registration cookie", async () => {
    const app = createApp();
    const first = request.agent(app);
    const second = request.agent(app);
    const registrationA = await first.post("/api/onboarding/register").send(body(sub("small"))).expect(201);
    vi.mocked(verifyFirebaseIdentity).mockResolvedValueOnce({
      uid: "reg-test-second", email: "second@reg-test.example", provider: "password",
      authTime: Math.floor(Date.now() / 1000), emailVerified: true
    });
    const registrationB = await second.post("/api/onboarding/register").send(body({
      ...sub("small"), registrationNo: `${PREFIX}-2`, tenantName: "Koperasi Uji Kedua"
    })).expect(201);
    expect(registrationA.body.data.tenantId).not.toBe(registrationB.body.data.tenantId);
    const statusA = await first.get("/api/onboarding/status").expect(200);
    const statusB = await second.get("/api/onboarding/status").expect(200);
    expect(statusA.body.data.tenantId).toBe(registrationA.body.data.tenantId);
    expect(statusB.body.data.tenantId).toBe(registrationB.body.data.tenantId);

    const resumed = await second.post("/api/onboarding/firebase-resume").send({ idToken: "verified-test-token" }).expect(200);
    expect(resumed.body.data.status.tenantId).toBe(registrationA.body.data.tenantId);
    const switched = await second.get("/api/onboarding/status").expect(200);
    expect(switched.body.data.tenantId).toBe(registrationA.body.data.tenantId);

    await second.post("/api/onboarding/firebase-resume").send({
      idToken: "verified-test-token", tenantId: registrationB.body.data.tenantId
    }).expect(401);
    const targeted = await request(app).post("/api/onboarding/firebase-resume").send({
      idToken: "verified-test-token", tenantId: registrationA.body.data.tenantId
    }).expect(200);
    expect(targeted.body.data.status.tenantId).toBe(registrationA.body.data.tenantId);
  });

  it("will not resume for an identity that has no pending registration", async () => {
    await register(sub("small"));
    vi.mocked(verifyFirebaseIdentity).mockResolvedValue({ uid: "stranger", email: "x@reg-test.example", provider: "google.com", authTime: Math.floor(Date.now() / 1000), emailVerified: true });
    expect((await request(createApp()).post("/api/onboarding/firebase-resume").send({ idToken: "x" })).status).toBe(401);
  });

  it("refuses a state-changing request from a foreign origin", async () => {
    const res = await request(createApp()).post("/api/onboarding/register").set("Origin", "https://attacker.example").send(body());
    expect(res.status).toBe(403);
  });
});

describe("the retired Xendit checkout is gone", () => {
  it.each([
    ["post", "/api/onboarding/checkout"],
    ["post", "/api/onboarding/webhook"],
    ["post", "/api/onboarding/reconcile"],
    ["post", "/api/onboarding/complete"],
    ["post", "/api/onboarding/resume"],
    ["get", "/api/onboarding/packages"]
  ] as const)("%s %s no longer exists", async (method, path) => {
    const res = await request(createApp())[method](path).send({});
    expect(res.status).toBe(404);
  });
});

describe("invoice email", () => {
  function stubResend(status = 200) {
    const sent: { headers: Record<string, string>; payload: { to: string[]; subject: string; text: string; html: string } }[] = [];
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("RESEND_FROM_EMAIL", "SISKOP <noreply@siskop.example>");
    vi.stubEnv("PUBLIC_APP_URL", "https://siskop.example");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        sent.push({ headers: init!.headers as Record<string, string>, payload: JSON.parse(String(init!.body)) });
        return new Response(JSON.stringify(status === 200 ? { id: "email-1" } : { message: "down" }), { status });
      })
    );
    return sent;
  }

  it("emails the invoice number, total, due date and payment instructions to the administrator", async () => {
    await publishV2((s) => {
      s.settings.paymentInstructions = "Transfer ke BCA 123456";
    });
    const sent = stubResend();

    const res = await registerApproved(sub("small"));
    await vi.waitFor(() => expect(sent).toHaveLength(1));

    const mail = sent[0]!;
    expect(mail.payload.to).toEqual(["admin@reg-test.example"]);
    expect(mail.payload.subject).toContain(res.body.data.invoice.number);
    expect(mail.payload.text).toContain("500.000");
    expect(mail.payload.text).toContain("Transfer ke BCA 123456");
    expect(mail.headers["Idempotency-Key"]).toMatch(/^registration-invoice\//);
  });

  it("emails nothing at registration; the invoice waits for approval", async () => {
    const sent = stubResend();
    await register(sub("small"));
    await new Promise((r) => setTimeout(r, 100));
    expect(sent).toHaveLength(0);
  });

  it("still registers when the email provider is down", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    stubResend(503);

    const res = await register(sub("small"));

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe("PENDING_PAYMENT");
    warn.mockRestore();
  });

  it("still registers when email is not configured", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await register(sub("small"))).status).toBe(201);
    warn.mockRestore();
  });
});
