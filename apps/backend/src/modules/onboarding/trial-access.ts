import { db } from "../../lib/db.js";
import { forbidden, unauthorized } from "../../lib/errors.js";
import { trialAccess } from "./trial.js";

type BooksRequirement = "open" | "opening_adjustment";

export function liveBooksRequirement(method: string, url: string, adjustment = false): BooksRequirement | undefined {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return undefined;
  const path = url.split("?")[0]!.toLowerCase().replace(/\/+$/, "");
  if (path === "/api/journal" && method === "POST" && adjustment) return "opening_adjustment";
  if (/^\/api\/(loans|savings)\/configs(?:\/|$)/.test(path)) return undefined;
  if (/^\/api\/(loans|savings|expenses|journal|collections)(?:\/|$)/.test(path) ||
      /^\/api\/market\/(contracts|charges)(?:\/|$)/.test(path) ||
      /^\/api\/konsumen\/(pos|ppob|credit)(?:\/|$)/.test(path) ||
      /^\/api\/konsumen\/products\/[^/]+\/stock-movements$/.test(path)) return "open";
  return undefined;
}

export async function assertTrialWorkspaceAccess(tenantId: string, books?: BooksRequirement): Promise<void> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { trialRequestedAt: true, trialApprovedAt: true, trialEndsAt: true, setupStep: true }
  });
  if (!tenant) throw unauthorized("Koperasi tidak ditemukan.");
  const state = trialAccess(tenant);
  if (state === "PENDING_APPROVAL" || state === "PAYMENT_ONLY") {
    throw forbidden("Akses trial terbatas. Buka halaman pembayaran.");
  }
  if (books && tenant.setupStep && !(books === "opening_adjustment" && tenant.setupStep === "DATA")) {
    throw forbidden("Buka buku koperasi sebelum mencatat transaksi operasional.");
  }
}
