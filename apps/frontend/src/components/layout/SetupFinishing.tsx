import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import type { TenantSetupStep, WorkspaceSetup } from "@siskop/types";
import { apiPost } from "@/api/client";
import { Button } from "@/components/ui/button";
import { useEntitlements } from "@/hooks/useEntitlements";
const AccountMappings = lazy(() => import("@/pages/config/AccountMappingsTab").then((m) => ({ default: m.AccountMappingsTab })));
const Units = lazy(() => import("@/pages/config/UnitsTab").then((m) => ({ default: m.UnitsTab })));
const Calendar = lazy(() => import("@/pages/config/OperatingCalendarTab").then((m) => ({ default: m.OperatingCalendarTab })));
const Users = lazy(() => import("@/pages/config/UsersTab").then((m) => ({ default: m.UsersTab })));

const titles = { UNIT: "Konfirmasi unit usaha", BOOKKEEPING: "Pembukuan otomatis", CALENDAR: "Hari tutup dan libur", TEAM: "Tim koperasi", DATA: "Data Anda" } as const;
type FinishingStep = keyof typeof titles;
export function isFinishingStep(step: TenantSetupStep): step is FinishingStep { return step in titles; }

export function SetupFinishing({ step, onRefresh }: { step: FinishingStep; onRefresh: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const ent = useEntitlements();
  const limit = ent.info?.limits.users;
  const used = ent.info?.usage.users ?? 0;
  const full = limit != null && used >= limit;
  const canEditCalendar = !ent.isLoading && !ent.isLocked("config_holidays");
  async function next() {
    if (pending) return;
    setPending(true); setError("");
    try {
      await apiPost<WorkspaceSetup>("/config/setup/skip", { step });
      setEditing(false);
      await onRefresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Belum dapat melanjutkan. Coba lagi."); }
    finally { setPending(false); }
  }
  return <section className="mx-auto max-w-3xl space-y-6">
    <h1 className="text-2xl font-semibold">{titles[step]}</h1>
    {step === "UNIT" && <><p>Konfirmasikan unit usaha koperasi sebelum mencatat modal disetor.</p><Suspense fallback={<p>Memuat unit…</p>}><Units /></Suspense></>}
    {step === "BOOKKEEPING" && <>
      <p>Pembukuan memakai akun dan pemetaan standar koperasi. Anda bisa menyesuaikan pemetaan sebelum transaksi pertama.</p>
      {!ent.isLocked("config_account_mapping") && <Button variant="outline" onClick={() => setEditing(!editing)}>Tinjau pemetaan akun</Button>}
      {editing && <Suspense fallback={<p>Memuat pemetaan…</p>}><AccountMappings /></Suspense>}
    </>}
    {step === "CALENDAR" && <>
      <p>Kalender standar menggunakan Minggu sebagai hari tutup. Jadwal penagihan yang jatuh pada hari tutup atau libur bergeser ke hari operasional berikutnya.</p>
      {canEditCalendar && <Button variant="outline" onClick={() => setEditing(!editing)}>Ubah kalender</Button>}
      {editing && canEditCalendar && <Suspense fallback={<p>Memuat kalender…</p>}><Calendar /></Suspense>}
    </>}
    {step === "TEAM" && <>
      <p>{limit == null ? "Tambahkan pengguna sesuai peran dan unit kerjanya." : used + " dari " + limit + " pengguna aktif."}</p>
      {!full && !ent.isLocked("config_users") && <Button variant="outline" onClick={() => setEditing(!editing)}>Tambah pengguna</Button>}
      {editing && !full && <Suspense fallback={<p>Memuat tim…</p>}><Users /></Suspense>}
    </>}
    {step === "DATA" ? <div className="space-y-4">
      <div className="rounded-lg border p-4"><h2 className="font-semibold">Mulai baru</h2><p className="mb-3 text-sm text-muted-foreground">Mulai mencatat anggota dan transaksi. Impor tetap tersedia nanti.</p><Button disabled={pending} onClick={() => void next()}>Mulai beroperasi</Button></div>
      <div className="rounded-lg border p-4"><h2 className="font-semibold">Impor Excel</h2><p className="mb-3 text-sm text-muted-foreground">Gunakan template NexCoop. Periksa seluruh baris sebelum mengonfirmasi penyimpanan.</p><Button asChild variant="outline"><Link to="/impor-excel">Buka impor Excel</Link></Button> <Button asChild variant="outline"><Link to="/config">Atur produk sebelum impor</Link></Button></div>
      <div className="rounded-lg border p-4"><h2 className="font-semibold">Dibantu tim · Berbayar</h2><p className="text-sm text-muted-foreground">Segera hadir. Tim akan meninjau contoh data dan memberi penawaran sebelum pembayaran.</p></div>
    </div> : <Button disabled={pending} onClick={() => void next()}>{pending ? "Menyimpan…" : step === "TEAM" ? "Lanjut ke Data Anda" : "Lanjut"}</Button>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}
