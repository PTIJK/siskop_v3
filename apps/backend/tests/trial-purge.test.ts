import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/lib/db.js";
import { confirmPayment } from "../src/lib/payments/confirm.js";
import { withoutTenantScope } from "../src/lib/tenant-scope.js";
import { deleteTenantUploads } from "../src/lib/upload-storage.js";
import { runBillingJobs } from "../src/modules/billing/jobs.js";
import { TRIAL_MS, TRIAL_PAYMENT_GRACE_MS } from "../src/modules/onboarding/trial.js";
import { cleanBilling, makeSubscribedTenant, seedCatalog } from "./billing-fixture.js";

const APPROVED = new Date("2026-12-01T08:15:00Z");
const EXPIRES = new Date(APPROVED.getTime() + TRIAL_MS);
const DELETE_AT = new Date(EXPIRES.getTime() + TRIAL_PAYMENT_GRACE_MS);
let storagePath: string;

beforeAll(() => {
  if (!new URL(process.env.DATABASE_URL!).pathname.endsWith("_test")) throw new Error("Use a dedicated test database");
});
beforeEach(async () => {
  await cleanBilling();
  await db.trialUploadCleanup.deleteMany();
  await seedCatalog();
  storagePath = await mkdtemp(path.join(tmpdir(), "nexcoop-trial-uploads-"));
  vi.stubEnv("STORAGE_DRIVER", "local");
  vi.stubEnv("STORAGE_PATH", storagePath);
  vi.stubEnv("RESEND_API_KEY", "");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(storagePath, { recursive: true, force: true });
});
afterAll(async () => {
  await cleanBilling();
  await db.trialUploadCleanup.deleteMany();
  await db.$disconnect();
});

async function trial(tag: string, options: Partial<Parameters<typeof makeSubscribedTenant>[0]> = {}) {
  const fixture = await makeSubscribedTenant({ tag, packageCode: "free", status: "ACTIVE", invoice: null, ...options });
  await db.tenant.update({ where: { id: fixture.tenant.id }, data: {
    trialRequestedAt: new Date(APPROVED.getTime() - 10 * 86_400_000),
    trialApprovedAt: APPROVED, trialEndsAt: EXPIRES
  } });
  return fixture;
}
const exists = async (tenantId: string) => Boolean(await db.tenant.findUnique({ where: { id: tenantId } }));

describe("approved trial deletion", () => {
  it("keeps data until exactly 48 hours after the 72-hour trial, then deletes workspace data", async () => {
    const { tenant } = await trial("TRIAL-BOUNDARY");
    const member = await db.member.create({ data: {
      tenantId: tenant.id, memberId: "TRIAL-MEMBER", accountNumber: "TRIAL-ACCOUNT", fullName: "Anggota trial",
      address: "Jl. Uji 1", birthPlace: "Surabaya", occupation: "Pedagang",
      nik: "3571234567890001", birthDate: new Date("1985-03-15")
    } });
    for (const asOf of [EXPIRES, new Date(DELETE_AT.getTime() - 1)]) {
      expect((await runBillingJobs(asOf)).purge).toMatchObject({ deleted: 0, failed: 0 });
      expect(await exists(tenant.id)).toBe(true);
    }
    expect((await runBillingJobs(DELETE_AT)).purge).toMatchObject({ deleted: 1, failed: 0 });
    expect(await exists(tenant.id)).toBe(false);
    expect(await db.member.findUnique({ where: { id: member.id } })).toBeNull();
  });

  it("does not delete a trial still awaiting approval even with an overdue invoice", async () => {
    const { tenant } = await trial("TRIAL-PENDING", { status: "PENDING_PAYMENT", invoice: { dueDate: APPROVED } });
    await db.tenant.update({ where: { id: tenant.id }, data: { trialApprovedAt: null, trialEndsAt: null } });
    expect((await runBillingJobs(DELETE_AT)).purge.deleted).toBe(0);
    expect(await exists(tenant.id)).toBe(true);
  });

  it("preserves legacy Free workspaces and admin-created or migrated workspaces", async () => {
    const legacy = await makeSubscribedTenant({ tag: "TRIAL-LEGACY", packageCode: "free", status: "ACTIVE", invoice: null });
    const admin = await trial("TRIAL-ADMIN", { createdVia: "ADMIN" });
    const migrated = await trial("TRIAL-MIGRATED", { createdVia: "MIGRATION" });
    expect((await runBillingJobs(DELETE_AT)).purge.deleted).toBe(0);
    for (const { tenant } of [legacy, admin, migrated]) expect(await exists(tenant.id)).toBe(true);
  });

  it("preserves any workspace with a paid invoice even if trial markers remain", async () => {
    const { tenant } = await trial("TRIAL-PAID", { invoice: { status: "PAID", dueDate: APPROVED } });
    expect((await runBillingJobs(DELETE_AT)).purge.deleted).toBe(0);
    expect(await exists(tenant.id)).toBe(true);
  });

  it("manual payment confirmation reopens the same workspace before deletion", async () => {
    const { tenant, invoice } = await trial("TRIAL-UPGRADE", {
      packageCode: "small", status: "PENDING_PAYMENT", invoice: { dueDate: APPROVED }
    });
    await confirmPayment(invoice!.id, { method: "BANK_TRANSFER", now: new Date(DELETE_AT.getTime() - 1) });
    expect((await runBillingJobs(DELETE_AT)).purge).toMatchObject({ deleted: 0, failed: 0 });
    expect(await db.tenant.findUnique({ where: { id: tenant.id } })).toMatchObject({ isActive: true, trialRequestedAt: null });
  });

  it("rechecks payment after waiting for a confirmation already in progress", async () => {
    const { tenant, invoice } = await trial("TRIAL-PAY-RACE", { invoice: { dueDate: APPROVED } });
    let locked!: () => void;
    let release!: () => void;
    const paymentLocked = new Promise<void>((resolve) => { locked = resolve; });
    const finishPayment = new Promise<void>((resolve) => { release = resolve; });
    const payment = withoutTenantScope(() => db.$transaction(async (tx) => {
      await tx.invoice.update({ where: { id: invoice!.id }, data: { status: "PAID" } });
      locked();
      await finishPayment;
    }, { timeout: 10000 }));
    await paymentLocked;
    const purge = runBillingJobs(DELETE_AT);
    try {
      await vi.waitFor(async () => {
        const waiting = await db.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND query LIKE 'SELECT "id" FROM "Invoice"%FOR UPDATE%'
        `;
        expect(Number(waiting[0]!.count)).toBeGreaterThan(0);
      }, { timeout: 3000 });
    } finally {
      release();
      await payment;
    }
    expect((await purge).purge).toMatchObject({ deleted: 0, failed: 0 });
    expect(await exists(tenant.id)).toBe(true);
  });

  it("concurrent scheduler runs delete once and retries are harmless", async () => {
    const { tenant } = await trial("TRIAL-RETRY");
    const results = await Promise.all([runBillingJobs(DELETE_AT), runBillingJobs(DELETE_AT)]);
    expect(results.reduce((sum, result) => sum + result.purge.deleted, 0)).toBe(1);
    for (const result of results) expect(result.purge.failed).toBe(0);
    expect(await exists(tenant.id)).toBe(false);
    expect((await runBillingJobs(DELETE_AT)).purge.deleted).toBe(0);
  });
});

describe("trial upload cleanup", () => {
  async function upload(tenantId: string) {
    const directory = path.join(storagePath, "ktp", tenantId);
    await mkdir(directory, { recursive: true });
    const file = path.join(directory, "identity.jpg");
    await writeFile(file, "test document");
    return file;
  }

  it("removes only the deleted workspace's files", async () => {
    const { tenant } = await trial("TRIAL-FILES");
    const deleted = await upload(tenant.id);
    const neighbor = await upload(`${tenant.id}-other`);
    expect((await runBillingJobs(DELETE_AT)).purge.failed).toBe(0);
    await expect(readFile(deleted)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await readFile(neighbor)).toString()).toBe("test document");
    expect(await db.trialUploadCleanup.count()).toBe(0);
  });

  it("retries file cleanup after a storage failure even though the tenant is gone", async () => {
    const { tenant } = await trial("TRIAL-FILE-RETRY");
    const file = await upload(tenant.id);
    vi.stubEnv("STORAGE_DRIVER", "unavailable");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await runBillingJobs(DELETE_AT)).purge).toMatchObject({ deleted: 1, failed: 1 });
    expect(await exists(tenant.id)).toBe(false);
    expect(await db.trialUploadCleanup.findUnique({ where: { tenantId: tenant.id } })).not.toBeNull();
    vi.stubEnv("STORAGE_DRIVER", "local");
    expect((await runBillingJobs(DELETE_AT)).purge).toMatchObject({ deleted: 0, failed: 0 });
    await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await db.trialUploadCleanup.count()).toBe(0);
  });

  it("rejects upload directory traversal", async () => {
    await expect(deleteTenantUploads("../other-workspace")).rejects.toThrow("Invalid tenant upload directory");
  });
});
