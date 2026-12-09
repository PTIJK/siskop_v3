import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReferralPartnerPortal } from "@siskop/types";
import { displayReferralCode } from "@siskop/types";
import { ApiRequestError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { DataTable, type ColumnDef } from "@/components/shared/DataTable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { partnersApi, rupiah } from "../api";
import { useOnboardingMetadata } from "../metadata";

const day = (value: string | null) => value ? new Date(value).toLocaleDateString("id-ID") : "Belum dibayar";
const commissionStatus = { ACCRUED: "Terhutang", PAID: "Dibayar", VOID: "Dibatalkan" } as const;
const payoutStatus = { DRAFT: "Menunggu pembayaran", PAID: "Dibayar", CANCELLED: "Dibatalkan" } as const;
const referralColumns: ColumnDef<ReferralPartnerPortal["referrals"][number]>[] = [
  { header: "Koperasi", cell: ({ row: { original: r } }) => r.tenant.name },
  { header: "Status", cell: ({ row: { original: r } }) => r.tenant.isActive ? "Aktif" : "Belum aktif" },
  { header: "Terdaftar", cell: ({ row: { original: r } }) => day(r.attributedAt) },
  { header: "Ketentuan komisi", cell: ({ row: { original: r } }) => `${Number(r.rate) * 100}% · ${r.months} bulan` }
];
const commissionColumns: ColumnDef<ReferralPartnerPortal["commissions"][number]>[] = [
  { header: "Tanggal", cell: ({ row: { original: r } }) => day(r.accruedAt) },
  { header: "Koperasi", cell: ({ row: { original: r } }) => r.tenant.name },
  { header: "Faktur", cell: ({ row: { original: r } }) => r.invoice.number },
  { header: "Komisi", className: "text-right", cell: ({ row: { original: r } }) => rupiah(r.amount) },
  { header: "Status", cell: ({ row: { original: r } }) => commissionStatus[r.status] }
];
const payoutColumns: ColumnDef<ReferralPartnerPortal["payouts"][number]>[] = [
  { header: "Pembayaran", accessorKey: "number" },
  { header: "Periode sampai", cell: ({ row: { original: r } }) => day(r.periodEnd) },
  { header: "Bruto", className: "text-right", cell: ({ row: { original: r } }) => rupiah(r.grossAmount) },
  { header: "Pajak", className: "text-right", cell: ({ row: { original: r } }) => rupiah(r.taxWithheld) },
  { header: "Diterima", className: "text-right", cell: ({ row: { original: r } }) => rupiah(r.netAmount) },
  { header: "Status", cell: ({ row: { original: r } }) => payoutStatus[r.status] },
  { header: "Tanggal bayar", cell: ({ row: { original: r } }) => day(r.paidAt) },
  { header: "Referensi transfer", cell: ({ row: { original: r } }) => r.transferRef ?? "Belum tersedia" }
];

export default function PartnerDashboardPage() {
  const query = useQuery({ queryKey: ["mitra", "dashboard"], queryFn: () => partnersApi<ReferralPartnerPortal>("/me"), retry: false, staleTime: 0, gcTime: 0 });
  const client = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  useOnboardingMetadata("/mitra/dashboard");
  if (query.error instanceof ApiRequestError && [401, 403].includes(query.error.status)) return <Navigate to="/mitra/login" replace />;
  const p = query.data;
  const registration = p?.code ? `/register?ref=${encodeURIComponent(p.code)}` : null;
  const shareLink = registration ? new URL(registration, window.location.origin).toString() : "";
  async function logout() {
    setBusy(true); setError("");
    try {
      await partnersApi("/logout", {});
      client.removeQueries({ queryKey: ["mitra"] });
      navigate("/mitra/login", { replace: true });
    } catch { setError("Belum dapat keluar. Coba lagi."); }
    finally { setBusy(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(shareLink); setCopied(true); setError(""); }
    catch { setError("Tautan belum dapat disalin. Pilih dan salin tautan di bawah."); }
  }
  return <div className="min-h-dvh bg-background text-foreground">
    <header className="border-b bg-card"><div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
      <Link to="/mitra" className="inline-flex min-h-11 items-center gap-1 text-lg font-bold">NexCoop <span className="font-normal">· Portal mitra</span></Link>
      <Button className="min-h-11" variant="outline" onClick={() => void logout()} disabled={busy}>Keluar</Button>
    </div></header>
    <main id="main-content" className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div><h1 className="text-2xl font-bold">{p ? `Selamat datang, ${p.name}` : "Dasbor mitra"}</h1><p className="mt-2 text-sm text-muted-foreground">Pantau koperasi referensi, komisi, dan pembayaran Anda.</p></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {query.isPending ? <p role="status" className="min-h-48">Memuat data mitra…</p> : query.isError ? <div role="alert"><p>Data mitra belum dapat dimuat.</p><Button className="min-h-11" variant="outline" onClick={() => void query.refetch()}>Coba lagi</Button></div> : p && <>
        <section aria-label="Kode referral" className="space-y-3 rounded-lg border bg-card p-5">
          <h2 className="text-base font-semibold">Kode referral Anda</h2>
          <p className="text-2xl font-bold tracking-wide">{p.code ? displayReferralCode(p.code) : "Kode belum tersedia"}</p>
          <p className="text-sm text-muted-foreground">Komisi untuk referensi baru: {Number(p.commissionRate) * 100}% selama {p.commissionMonths} bulan. Ketentuan tiap koperasi tercantum pada tabel.</p>
          {registration && <>
            <p className="select-all break-all text-sm">{shareLink}</p>
            <div className="flex flex-wrap gap-3"><Button className="min-h-11" variant="outline" onClick={() => void copy()}>{copied ? "Tautan disalin" : "Salin tautan referral"}</Button><Button className="min-h-11" asChild><Link to={registration}>Daftarkan koperasi</Link></Button></div>
            <p className="text-sm text-muted-foreground">Bagikan tautan ini kepada pengurus koperasi. Pendaftaran dilanjutkan dengan akun pengurus koperasi.</p>
          </>}
        </section>
        <dl className="grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-3">
          {[["Koperasi referensi", String(p.referredTenants)], ["Komisi terhutang", rupiah(p.commissionOutstanding)], ["Komisi dibayar", rupiah(p.commissionPaid)]].map(([label, value]) => <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="mt-1 text-xl font-bold tabular-nums">{value}</dd></div>)}
        </dl>
        <Tabs defaultValue="koperasi">
          <TabsList className="mb-4 h-auto w-full justify-start overflow-x-auto"><TabsTrigger className="min-h-11" value="koperasi">Koperasi</TabsTrigger><TabsTrigger className="min-h-11" value="komisi">Komisi</TabsTrigger><TabsTrigger className="min-h-11" value="pembayaran">Pembayaran</TabsTrigger></TabsList>
          <TabsContent value="koperasi"><DataTable label="Koperasi referensi" columns={referralColumns} data={p.referrals} emptyMessage="Belum ada koperasi referensi" emptyDescription="Bagikan tautan referral Anda agar koperasi yang mendaftar tercatat di sini." /></TabsContent>
          <TabsContent value="komisi"><DataTable label="Komisi Anda" columns={commissionColumns} data={p.commissions} emptyMessage="Belum ada komisi" emptyDescription="Komisi tercatat setelah faktur koperasi referensi dibayar." /></TabsContent>
          <TabsContent value="pembayaran"><DataTable label="Pembayaran komisi" columns={payoutColumns} data={p.payouts} emptyMessage="Belum ada pembayaran" emptyDescription="Pembayaran komisi yang diproses pengelola akan muncul di sini." /></TabsContent>
        </Tabs>
      </>}
    </main>
  </div>;
}
