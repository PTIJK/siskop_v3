import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { OpeningBooksReview } from "@siskop/types";
import { apiFetch, apiPost, ApiRequestError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useEntitlements } from "@/hooks/useEntitlements";
import { useAuth } from "@/stores/auth";
import { usePermissions } from "@/hooks/usePermissions";
import { formatRupiahRinci } from "@/lib/format";

export function OpenBooks({ onRefresh }: { onRefresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { can } = usePermissions();
  const tenantId = useAuth((state) => state.user?.tenantId);
  const ent = useEntitlements();
  const review = useQuery({
    queryKey: ["workspace-setup", tenantId, "open-books"],
    queryFn: () => apiFetch<OpeningBooksReview>("/config/setup/open-books"),
    retry: false
  });
  if (review.isPending) return <p role="status">Memeriksa saldo awal…</p>;
  if (review.isError) return <div className="space-y-3"><p role="alert">Pemeriksaan saldo awal belum dapat dimuat.</p>
    <Button variant="outline" onClick={() => void review.refetch()}>Coba lagi</Button></div>;
  const data = review.data;
  const reconcile = data.mode === "reconcile";
  const ready = data.approvers !== "missing" && data.approvers !== "unavailable" && data.loansWithoutSchedule === 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy) return;
    const source = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await apiPost("/config/setup/open-books", reconcile ? {
        mode: "reconcile",
        members: Number(source.get("members")),
        savings: String(source.get("savings")).replace(",", "."),
        principal: String(source.get("principal")).replace(",", "."),
        trialBalanceConfirmed: source.get("trialBalance") === "on",
        journalVersion: data.journalVersion
      } : { mode: "fresh" });
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Buku belum dapat dibuka. Coba lagi.");
      void review.refetch();
    } finally { setBusy(false); }
  }

  const fields = [
    { id: "members", label: "Jumlah anggota", value: String(data.members), digits: true },
    { id: "savings", label: "Saldo simpanan", value: formatRupiahRinci(data.savings), digits: false },
    { id: "principal", label: "Sisa pokok pinjaman", value: formatRupiahRinci(data.principal), digits: false }
  ];
  return <div className="space-y-5">
    <div className="space-y-2">
      <p>{reconcile ? "Bandingkan data NexCoop dengan buku lama sebelum transaksi operasional dimulai." : "Impor saldo awal bila koperasi berpindah dari sistem lain. Untuk koperasi tanpa data awal, Anda bisa langsung membuka buku."}</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline"><Link to="/impor-excel">Impor Excel</Link></Button>
        <Button asChild variant="outline"><Link to="/config">Pengaturan produk dan akun</Link></Button>
        {can("accounting", "create") && !ent.isLocked("manual_journal") && <Button asChild variant="outline"><Link to="/journal/new">Catat penyesuaian awal</Link></Button>}
        {reconcile && can("reports", "read") && !ent.isLocked("accounting_book") && <Button asChild variant="outline"><Link to="/reports/accounting?tab=neraca-saldo">Buka neraca saldo</Link></Button>}
      </div>
    </div>
    {data.loansWithoutSchedule > 0 && <p role="alert">Lengkapi jadwal untuk {data.loansWithoutSchedule} pinjaman sebelum merekonsiliasi sisa pokok.</p>}
    {data.approvers === "trial_limited" && <p className="text-sm">Trial satu pengguna dapat membuka buku. Pencairan pinjaman memerlukan paket yang mendukung dua petugas terverifikasi.</p>}
    {data.approvers === "ready" && <p className="text-sm">Dua petugas berizin pada unit yang sama telah mengaktifkan autentikator.</p>}
    {(data.approvers === "missing" || data.approvers === "unavailable") && (
      <div className="space-y-2 rounded-lg border p-4">
        <p role="alert">{data.approvers === "missing"
          ? "Siapkan dua petugas dengan izin pencairan dan autentikator pada unit yang sama."
          : "Status autentikator belum dapat diperiksa."}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link to="/config?tab=users">Kelola pengguna</Link></Button>
          <Button type="button" variant="outline" onClick={() => void review.refetch()}>Periksa lagi</Button>
        </div>
      </div>
    )}
    <form onSubmit={submit} className="space-y-5">
      {reconcile && <fieldset key={data.journalVersion} disabled={busy} className="space-y-4 rounded-lg border p-4">
        <legend className="px-2 font-semibold">Rekonsiliasi buku lama</legend>
        {fields.map(({ id, label, value, digits }) => <div key={id} className="grid gap-2 sm:grid-cols-2 sm:items-center">
          <div><p className="text-sm font-medium">{label}</p><p className="text-sm text-muted-foreground">NexCoop {value}</p></div>
          <div className="space-y-1">
            <Label htmlFor={id}>Di buku lama<span className="sr-only"> · {label}</span></Label>
            <Input id={id} name={id} required inputMode={digits ? "numeric" : "decimal"}
              pattern={digits ? "[0-9]+" : "[0-9]+([,.][0-9]{1,2})?"} />
          </div>
        </div>)}
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="trialBalance" className="mt-0.5 h-4 w-4 shrink-0" required />
          <span>Saya sudah mencocokkan neraca saldo awal dengan buku lama.</span>
        </label>
      </fieldset>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={!ready} loading={busy}>{reconcile ? "Konfirmasi dan buka buku" : "Buka buku baru"}</Button>
    </form>
  </div>;
}
