import { Prisma } from "@prisma/client";
import { addDays } from "date-fns";
import { z } from "zod";
import { REJECTION_REASONS, type PricingSelection, type RejectionReason } from "@siskop/types";
import { db } from "../../lib/db.js";
import { AppError, conflict, notFound } from "../../lib/errors.js";
import { getPublishedCatalog } from "../../lib/pricing/catalog.js";
import { buildSubscriptionSnapshot, quote } from "../../lib/pricing/engine.js";
import { clearEntitlementCache } from "../../lib/pricing/entitlements.js";
import { writePricingAudit } from "../../lib/pricing/audit.js";
import { createInvoice } from "../../lib/pricing/invoice.js";
import { assertFirstUnitAllowed } from "../../lib/pricing/unit-rules.js";
import { recordAudit } from "../audit-log/service.js";
import { sendInvoiceEmail } from "../onboarding/invoice-email.js";
import { sendTrialAccessEmail } from "../onboarding/trial-email.js";
import { TRIAL_MS } from "../onboarding/trial.js";
import { sendActivationEmail, sendRejectionEmail } from "./registration-email.js";

export const rejectRegistrationSchema = z
  .object({
    reason: z.enum(Object.keys(REJECTION_REASONS) as [RejectionReason, ...RejectionReason[]], {
      message: "Pilih alasan penolakan"
    }),
    note: z.string().trim().max(500, "Catatan maksimal 500 karakter").optional()
  })
  .strict()
  .refine((data) => data.reason !== "LAINNYA" || Boolean(data.note), {
    message: "Catatan wajib diisi untuk alasan Lainnya",
    path: ["note"]
  });

const ALREADY_DECIDED = "Pendaftaran ini sudah diputuskan.";

async function pendingApplication(id: string) {
  const application = await db.registrationApplication.findUnique({ where: { id } });
  if (!application) throw notFound("Pendaftaran tidak ditemukan");
  if (application.status !== "PENDING") throw conflict(ALREADY_DECIDED);
  if (!application.tenantId) throw conflict("Data koperasi untuk pendaftaran ini sudah tidak ada.");
  return { ...application, tenantId: application.tenantId };
}

/** Prices the stored selection against the catalog in force now; it must still be offered. */
async function priceNow(application: Awaited<ReturnType<typeof pendingApplication>>) {
  const selection: PricingSelection = {
    packageCode: application.packageCode,
    billingCycle: application.billingCycle ?? "MONTHLY",
    featureKeys: application.featureKeys,
    addons: Object.entries((application.addons ?? {}) as Record<string, number>).map(([itemKey, qty]) => ({
      itemKey: itemKey as NonNullable<PricingSelection["addons"]>[number]["itemKey"],
      qty
    })),
    ...(application.supportPlanCode ? { supportPlanCode: application.supportPlanCode } : {})
  };
  try {
    const published = await getPublishedCatalog();
    const priced = quote(selection, published, { publicOnly: true });
    if (application.firstUnitType) {
      assertFirstUnitAllowed(application.firstUnitType as Parameters<typeof assertFirstUnitAllowed>[0], priced.effectiveFeatures);
    }
    return { selection, published, priced, snapshot: buildSubscriptionSnapshot(selection, published, { publicOnly: true }) };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    throw conflict(`Paket atau fitur yang dipilih sudah tidak tersedia di katalog, jadi belum bisa disetujui. (${error.clientMessage})`);
  }
}

/**
 * Approves one PENDING registration. The conditional update is the lock: of several
 * simultaneous requests exactly one wins and the rest get 409.
 */
export async function approveRegistration(id: string, adminId: string): Promise<void> {
  const application = await pendingApplication(id);
  const { tenantId } = application;
  const { selection, published, priced, snapshot } = await priceNow(application);
  const now = new Date();
  const noCharge = new Prisma.Decimal(priced.subtotal).isZero();
  const trial = application.packageCode === "free";

  const { invoice, trialEndsAt, alreadyPaid } = await db.$transaction(async (tx) => {
    const claimed = await tx.registrationApplication.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "APPROVED", decidedAt: now, decidedById: adminId }
    });
    if (!claimed.count) throw conflict(ALREADY_DECIDED);

    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const pkg = await tx.subscriptionPackage.findUniqueOrThrow({ where: { code: selection.packageCode } });
    const supportPlan = selection.supportPlanCode
      ? await tx.supportPlan.findUnique({ where: { code: selection.supportPlanCode } })
      : null;
    // Registrations made before approval existed may already hold an invoice. The lock
    // keeps a payment from landing on one while it is being replaced.
    await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "tenantId" = ${tenantId} FOR UPDATE`;
    const earlier = await tx.invoice.findMany({
      where: { tenantId, type: "REGISTRATION", status: { not: "VOID" } },
      select: { id: true, status: true }
    });
    // A paid invoice settles the price: the subscription it paid for stays as it is.
    const paid = earlier.some((i) => i.status === "PAID");
    const subscription = paid
      ? null
      : await tx.tenantSubscription.update({
          where: { tenantId },
          data: {
            packageId: pkg.id,
            pricingVersion: published.version,
            supportPlanId: supportPlan?.id ?? null,
            snapshot: snapshot as unknown as Prisma.InputJsonValue,
            amountPerCycle: new Prisma.Decimal(priced.amountPerCycle),
            status: noCharge ? "ACTIVE" : "PENDING_PAYMENT",
            startsAt: now
          }
        });

    const ends = trial ? new Date(now.getTime() + TRIAL_MS) : null;
    await tx.tenant.update({
      where: { id: tenantId },
      data: {
        ...(paid ? {} : { packageId: pkg.id }),
        // A paid package waits for its payment; confirmPayment activates it.
        isActive: trial || noCharge || paid,
        ...(ends ? { trialRequestedAt: tenant.trialRequestedAt ?? now, trialApprovedAt: now, trialEndsAt: ends } : {})
      }
    });

    // Unpaid ones carry the old price and deadline, so they are replaced, not reused.
    for (const old of paid ? [] : earlier) {
      await tx.invoice.update({ where: { id: old.id, tenantId }, data: { status: "VOID" } });
      await writePricingAudit(tx, {
        actorId: adminId, entity: "invoice", entityId: old.id, action: "VOIDED",
        before: { status: old.status }, after: { status: "VOID" }
      });
    }
    const created = noCharge || !subscription
      ? null
      : await createInvoice(tx, {
          tenantId,
          subscriptionId: subscription.id,
          type: "REGISTRATION",
          quote: priced,
          dueDate: addDays(now, published.snapshot.settings.unpaidRegistrationPurgeDays)
        });

    await recordAudit(tx, {
      action: "registration.approve", entityType: "RegistrationApplication", entityId: id,
      after: { tenantId, approvedAt: now.toISOString() }
    });
    return { invoice: created, trialEndsAt: ends, alreadyPaid: paid };
  });
  clearEntitlementCache(tenantId);

  if (trialEndsAt) await sendTrialAccessEmail(tenantId, trialEndsAt);
  if (invoice && application.adminEmail) {
    await sendInvoiceEmail({
      tenantId,
      approved: true,
      to: application.adminEmail,
      adminName: application.adminName ?? "Pengurus",
      tenantName: application.tenantName,
      packageName: snapshot.packageName,
      billingCycle: selection.billingCycle,
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      subtotal: invoice.subtotal.toString(),
      taxRate: invoice.taxRate?.toString() ?? null,
      taxAmount: invoice.taxAmount.toString(),
      total: invoice.total.toString(),
      dueDate: invoice.dueDate,
      paymentInstructions: published.snapshot.settings.paymentInstructions
    });
  } else if (!trialEndsAt && (noCharge || alreadyPaid) && application.adminEmail) {
    await sendActivationEmail(tenantId, application.adminEmail, application.tenantName);
  }
}

/** Rejects one PENDING registration, removing its tenant and account so the applicant may register again. */
export async function rejectRegistration(id: string, adminId: string, input: unknown): Promise<void> {
  const { reason, note } = rejectRegistrationSchema.parse(input);
  const application = await pendingApplication(id);
  const { tenantId } = application;
  const now = new Date();

  await db.$transaction(async (tx) => {
    const claimed = await tx.registrationApplication.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "REJECTED", decidedAt: now, decidedById: adminId, rejectionReason: reason, rejectionNote: note || null }
    });
    if (!claimed.count) throw conflict(ALREADY_DECIDED);
    if (await tx.payment.count({ where: { tenantId } })) {
      throw conflict("Koperasi ini sudah memiliki pembayaran, jadi tidak bisa ditolak dan dihapus.");
    }

    const users = await tx.user.findMany({ where: { tenantId }, select: { identityId: true } });
    await tx.tenant.delete({ where: { id: tenantId } });
    // Only identities left with no membership anywhere else.
    const orphans = await tx.accountIdentity.findMany({
      where: { id: { in: users.flatMap((u) => (u.identityId ? [u.identityId] : [])) }, user: { is: null } },
      select: { id: true }
    });
    await tx.accountIdentity.deleteMany({ where: { id: { in: orphans.map((o) => o.id) } } });

    await recordAudit(tx, {
      action: "registration.reject", entityType: "RegistrationApplication", entityId: id,
      after: { tenantId, rejectedAt: now.toISOString(), reason, note: note || null }
    });
  });
  clearEntitlementCache(tenantId);
  if (application.adminEmail) {
    await sendRejectionEmail(id, application.adminEmail, application.tenantName, reason, note || null);
  }
}
