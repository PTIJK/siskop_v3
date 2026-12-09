import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TenantSetupStep, WorkspaceSetup } from "@siskop/types";
import { apiFetch, apiPost } from "@/api/client";
import { Button } from "@/components/ui/button";
import { useEntitlements } from "@/hooks/useEntitlements";
import { useAuth } from "@/stores/auth";
import { usePermissions } from "@/hooks/usePermissions";
import { OpenBooks } from "./OpenBooks";
const AccountMappings = lazy(() => import("@/pages/config/AccountMappingsTab").then((m) => ({ default: m.AccountMappingsTab })));
const ShuConfig = lazy(() => import("@/pages/config/ShuConfigTab").then((m) => ({ default: m.ShuConfigTab })));
const Units = lazy(() => import("@/pages/config/UnitsTab").then((m) => ({ default: m.UnitsTab })));
const Calendar = lazy(() => import("@/pages/config/OperatingCalendarTab").then((m) => ({ default: m.OperatingCalendarTab })));
const Users = lazy(() => import("@/pages/config/UsersTab").then((m) => ({ default: m.UsersTab })));

const titles = { UNIT: "Konfirmasi unit usaha", BOOKKEEPING: "Profil dan pembukuan koperasi", CALENDAR: "Hari tutup dan libur", TEAM: "Tim koperasi", DATA: "Buka buku" } as const;
type FinishingStep = keyof typeof titles;
export function isFinishingStep(step: TenantSetupStep): step is FinishingStep { return step in titles; }

export function SetupFinishing({ step, onRefresh }: { step: FinishingStep; onRefresh: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [reviewShu, setReviewShu] = useState(false);
  const { can } = usePermissions();
  const tenantId = useAuth((state) => state.user?.tenantId);
  const profile = useQuery({
    queryKey: ["workspace-setup", tenantId, "profile"],
    enabled: step === "BOOKKEEPING",
    queryFn: () => apiFetch<{ name: string; cooperativeType: string; address: string; logoUrl: string | null }>("/config/setup/profile")
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const ent = useEntitlements();
  const limit = ent.info?.limits.users;
  const used = ent.info?.usage.users ?? 0;
  const full = limit != null && used >= limit;
  const canEditCalendar = !ent.isLoading && !ent.isLocked("config_holidays");
  async function next() {
    if (pending || step === "DATA") return;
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
      {profile.isPending && <p role="status">Memuat profil koperasi…</p>}
      {profile.isError && <div className="space-y-2"><p role="alert">Profil koperasi belum dapat dimuat.</p><Button variant="outline" onClick={() => void profile.refetch()}>Coba lagi</Button></div>}
      {profile.data && <div className="flex items-start gap-4 rounded-lg border p-4">
        {profile.data.logoUrl && <img src={profile.data.logoUrl} alt="" className="h-12 w-12 rounded object-contain" />}
        <div><h2 className="font-semibold">{profile.data.name}</h2>
          <p className="text-sm text-muted-foreground">{profile.data.cooperativeType} · {profile.data.address}</p>
        </div>
      </div>}
      <p>Pembukuan memakai akun dan pemetaan standar koperasi. Anda bisa menyesuaikan pemetaan sebelum transaksi pertama.</p>
      <div className="flex flex-wrap gap-2">
        {can("accounting", "read") && !ent.isLocked("config_account_mapping") && <Button variant="outline" onClick={() => setEditing(!editing)}>Tinjau pemetaan akun</Button>}
        {can("accounting", "read") && !ent.isLocked("config_shu") && <Button variant="outline" onClick={() => setReviewShu(!reviewShu)}>Tinjau aturan SHU</Button>}
      </div>
      {editing && <Suspense fallback={<p>Memuat pemetaan…</p>}><AccountMappings /></Suspense>}
      {reviewShu && <Suspense fallback={<p>Memuat aturan SHU…</p>}><ShuConfig /></Suspense>}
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
    {step === "DATA" ? <OpenBooks onRefresh={onRefresh} /> :
      <Button disabled={pending || (step === "BOOKKEEPING" && !profile.data)} onClick={() => void next()}>{pending ? "Menyimpan…" : step === "TEAM" ? "Lanjut ke Buka buku" : "Lanjut"}</Button>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}
