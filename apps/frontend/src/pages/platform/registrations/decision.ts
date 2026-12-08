import type { RejectionReason } from "@siskop/types";

/** Why the rejection form cannot be sent yet; empty when it can. The server checks the same rule. */
export function rejectionProblem(reason: RejectionReason | "", note: string): string {
  if (!reason) return "Pilih alasan penolakan.";
  if (reason === "LAINNYA" && !note.trim()) return "Catatan wajib diisi untuk alasan Lainnya.";
  return "";
}

/** Recomputed from the current input, so a fixed field clears its message at once. */
export function shownProblem(attempted: boolean, reason: RejectionReason | "", note: string): string {
  return attempted ? rejectionProblem(reason, note) : "";
}

export function approveDescription(tenantName: string, packageCode: string): string {
  return packageCode === "free"
    ? `${tenantName} langsung aktif. Trial 3 hari mulai sekarang. Keputusan tidak bisa diubah.`
    : `Faktur untuk ${tenantName} dibuat memakai harga katalog saat ini dan dikirim ke email pengurus. Koperasi aktif setelah lunas. Keputusan tidak bisa diubah.`;
}
