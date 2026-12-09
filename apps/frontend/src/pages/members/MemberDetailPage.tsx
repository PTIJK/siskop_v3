import { useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Member, PortalAccessResponse, StallContractSummary } from "@siskop/types";
import { apiFetch, apiPost, ApiRequestError } from "@/api/client";
import { getMemberCreditStatus } from "@/api/konsumen";
import { formatRupiah, formatTanggalIndonesia } from "@/lib/format";
import { usePermissions } from "@/hooks/usePermissions";
import { useToast } from "@/hooks/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { KOLBadge } from "@/components/shared/KOLBadge";
import { PageLoading } from "@/components/shared/LoadingSpinner";
import { CreditRepaymentDialog } from "@/components/konsumen/CreditRepaymentDialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Edit, PiggyBank, CreditCard, ArrowDownCircle, ArrowUpCircle, Smartphone, Store, Building2 } from "lucide-react";

import { KtpDocument, useKtpPreview } from "./ktp-preview";

interface MemberDetail extends Member {
  savings: { id: string; savingConfig: { name: string; type: string }; balance: string; isActive: boolean }[];
  loans: {
    id: string;
    loanConfig: { name: string };
    principalAmount: string;
    totalAmount: string;
    remainingAmount: string;
    termMonths: number;
    status: string;
    kolCategory: string;
    disbursedAt: string;
  }[];
}

export function MemberDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [ktpLightbox, setKtpLightbox] = useState(false);
  const [portalDialog, setPortalDialog] = useState(false);
  const [portalEmail, setPortalEmail] = useState("");
  const [manualReset, setManualReset] = useState(false);
  const [portalResult, setPortalResult] = useState<PortalAccessResponse | null>(null);
  const [portalEmailSent, setPortalEmailSent] = useState(false);
  const [isActivatingPortal, setIsActivatingPortal] = useState(false);
  const [repayDialog, setRepayDialog] = useState(false);

  const { data: member, isPending } = useQuery({
    queryKey: ["members", id],
    queryFn: () => apiFetch<MemberDetail>(`/members/${id}`)
  });

  const ktp = useKtpPreview(ktpLightbox ? member?.ktpPhotoUrl : null);

  // Konsumen-gated (not members-gated): "Kredit Toko" is a konsumen-module
  // concept — see api/konsumen.ts's credit endpoints, deliberately reachable
  // without members:read so a Kasir could reuse them, though this page
  // itself already requires members:read to view at all.
  const canReadCredit = can("konsumen", "read");
  const { data: creditStatus, isPending: creditPending } = useQuery({
    queryKey: ["konsumen", "credit", id],
    queryFn: () => getMemberCreditStatus(id as string),
    enabled: Boolean(id) && canReadCredit
  });

  // Koperasi pasar F5 — only shown for a tenant with the pasar module (the
  // "market" permission is optional, see @siskop/types#Permissions), so this
  // tab stays hidden for every non-pasar koperasi rather than showing empty.
  const canReadMarket = can("market", "read");
  const { data: stallContracts, isPending: contractsPending } = useQuery({
    queryKey: ["market", "contracts", id],
    queryFn: () => apiFetch<StallContractSummary[]>(`/market/contracts?memberId=${id}`),
    enabled: Boolean(id) && canReadMarket
  });

  async function handleActivatePortal(email?: string) {
    setIsActivatingPortal(true);
    try {
      if (email) {
        await apiPost(`/members/${id}/portal-access/email`, { email });
        setPortalEmailSent(true);
      } else {
        setPortalResult(await apiPost<PortalAccessResponse>(`/members/${id}/portal-access`, {}));
      }
      await queryClient.invalidateQueries({ queryKey: ["members", id] });
    } catch (err) {
      const message = err instanceof ApiRequestError ? err.message : "Terjadi kesalahan";
      toast({ title: "Gagal", description: message, variant: "destructive" });
    } finally {
      setIsActivatingPortal(false);
    }
  }

  if (isPending) return <PageLoading />;
  if (!member) {
    return (
      <div className="space-y-5">
        <PageHeader title="Anggota" breadcrumb={[{ label: "Anggota", href: "/members" }, { label: "Anggota" }]} />
        <Card>
          <CardContent>
            <EmptyState title="Anggota tidak ditemukan" description="Tautannya mungkin sudah tidak berlaku, atau datanya sudah dihapus. Kembali ke daftar untuk memilih lagi." action={<Button asChild variant="outline"><Link to="/members">Kembali ke daftar</Link></Button>} />
          </CardContent>
        </Card>
      </div>
    );
  }

  const activeLoan = member.loans[0];
  const totalSavings = member.savings.reduce((sum, s) => sum + parseFloat(s.balance), 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={member.fullName}
        breadcrumb={[{ label: "Anggota", href: "/members" }, { label: member.fullName }]}
        actions={
          can("members", "update") && (
            <div className="flex gap-2">
              {!member.identityUnverified && <Button
                variant="outline"
                onClick={() => {
                  setManualReset(false);
                  setPortalResult(null);
                  setPortalEmail("");
                  setPortalEmailSent(false);
                  setPortalDialog(true);
                }}
              >
                <Smartphone className="mr-2 h-4 w-4" /> Akses Mobile
              </Button>}
              <Button variant="outline" onClick={() => navigate(`/members/${id}/edit`)}>
                <Edit className="mr-2 h-4 w-4" /> Edit
              </Button>
            </div>
          )
        }
      />

      <div className="flex flex-wrap gap-2">
        <Badge variant="outline" className="font-mono">
          {member.memberId}
        </Badge>
        <Badge variant="outline" className="font-mono">
          Rek: {member.accountNumber}
        </Badge>
        {member.identityUnverified && <Badge variant="warn">Belum terverifikasi</Badge>}
        <Badge variant={member.isActive ? "default" : "secondary"}>{member.isActive ? "Aktif" : "Nonaktif"}</Badge>
      </div>

      <Tabs defaultValue="info">
        <TabsList>
          <TabsTrigger value="info">Info Pribadi</TabsTrigger>
          <TabsTrigger value="savings">Simpanan</TabsTrigger>
          <TabsTrigger value="loans">Pinjaman</TabsTrigger>
          {canReadCredit && <TabsTrigger value="credit">Kredit Toko</TabsTrigger>}
          {canReadMarket && <TabsTrigger value="kontrak-kios">Kontrak Kios</TabsTrigger>}
        </TabsList>

        <TabsContent value="info" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {[
                  { label: "NIK", value: member.nik },
                  { label: "Pekerjaan", value: member.occupation },
                  { label: "Tempat Lahir", value: member.birthPlace },
                  { label: "Tanggal Lahir", value: member.birthDate ? formatTanggalIndonesia(member.birthDate) : "-" },
                  { label: "Tgl. Daftar", value: formatTanggalIndonesia(member.createdAt) }
                ].map((item) => (
                  <div key={item.label}>
                    <dt className="text-xs text-muted-foreground">{item.label}</dt>
                    <dd className="mt-0.5 text-sm font-medium">{item.value}</dd>
                  </div>
                ))}
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">Alamat</dt>
                  <dd className="mt-0.5 text-sm font-medium">{member.address}</dd>
                </div>
              </dl>

              {member.ktpPhotoUrl && (
                <div className="mt-6">
                  <p className="mb-2 text-xs text-muted-foreground">Foto KTP</p>
                  <Button variant="outline" onClick={() => setKtpLightbox(true)}>Lihat dokumen KTP</Button>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="savings" className="mt-4 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Total Saldo Simpanan</p>
              <p className="text-2xl font-bold">{formatRupiah(totalSavings)}</p>
            </div>
            {can("savings", "create") && (
              <Button onClick={() => navigate(`/savings/new?mode=buka&memberId=${id}`)}>
                <PiggyBank className="mr-2 h-4 w-4" /> Buka Rekening
              </Button>
            )}
          </div>
          {member.savings.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                <PiggyBank className="mx-auto mb-2 h-8 w-8" />
                <p className="text-sm">Belum ada rekening simpanan</p>
              </CardContent>
            </Card>
          ) : (
            member.savings.map((s) => (
              <Card key={s.id} className="cursor-pointer hover:shadow-sm" onClick={() => navigate(`/savings/${s.id}`)}>
                <CardContent className="flex items-center justify-between p-5">
                  <div>
                    <p className="text-sm font-medium">{s.savingConfig.name}</p>
                    <Badge variant="secondary" className="mt-1 text-xs">
                      {s.savingConfig.type}
                    </Badge>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-bold">{formatRupiah(s.balance)}</p>
                    <div className="mt-1 flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/savings/${s.id}`);
                        }}
                      >
                        <ArrowDownCircle className="mr-1 h-3 w-3" /> Setor
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/savings/${s.id}`);
                        }}
                      >
                        <ArrowUpCircle className="mr-1 h-3 w-3" /> Tarik
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        <TabsContent value="loans" className="mt-4 space-y-4">
          {!activeLoan && can("loans", "create") && (
            <div className="flex justify-end">
              <Button onClick={() => navigate(`/loans/new?memberId=${id}`)}>
                <CreditCard className="mr-2 h-4 w-4" /> Ajukan Pinjaman
              </Button>
            </div>
          )}
          {activeLoan ? (
            <Card className="cursor-pointer hover:shadow-sm" onClick={() => navigate(`/loans/${activeLoan.id}`)}>
              <CardHeader>
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-base">{activeLoan.loanConfig.name}</CardTitle>
                    <div className="mt-1 flex gap-2">
                      <Badge>{activeLoan.status}</Badge>
                      <KOLBadge category={activeLoan.kolCategory} />
                    </div>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-3 gap-4 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Pokok</dt>
                    <dd className="font-semibold">{formatRupiah(activeLoan.principalAmount)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Total</dt>
                    <dd className="font-semibold">{formatRupiah(activeLoan.totalAmount)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Sisa</dt>
                    <dd className="font-semibold text-warning">{formatRupiah(activeLoan.remainingAmount)}</dd>
                  </div>
                </dl>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                <CreditCard className="mx-auto mb-2 h-8 w-8" />
                <p className="text-sm">Tidak ada pinjaman aktif</p>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {canReadCredit && (
          <TabsContent value="credit" className="mt-4 space-y-4">
            {creditPending ? (
              <PageLoading />
            ) : creditStatus ? (
              <Card>
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <CardTitle className="text-base">Kredit Anggota (Toko)</CardTitle>
                    {can("konsumen", "update") && creditStatus.outstandingBalance !== "0" && (
                      <Button size="sm" onClick={() => setRepayDialog(true)}>
                        <Store className="mr-2 h-4 w-4" /> Bayar Kredit
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-muted-foreground">Limit (50% Simpanan)</dt>
                      <dd className="font-semibold">{formatRupiah(creditStatus.creditLimit)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Terpakai</dt>
                      <dd className="font-semibold text-warning">{formatRupiah(creditStatus.outstandingBalance)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Sisa Limit</dt>
                      <dd className="font-semibold text-primary">{formatRupiah(creditStatus.availableCredit)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Status</dt>
                      <dd>
                        <Badge variant={creditStatus.eligible ? "default" : "secondary"}>
                          {creditStatus.eligible ? "Layak" : "Tidak Layak"}
                        </Badge>
                      </dd>
                    </div>
                  </dl>
                  {!creditStatus.hasActiveSaving && (
                    <p className="mt-3 text-xs text-muted-foreground">
                      Anggota belum memiliki simpanan aktif, sehingga belum memenuhi syarat kredit anggota.
                    </p>
                  )}
                </CardContent>
              </Card>
            ) : null}
          </TabsContent>
        )}

        {canReadMarket && (
          <TabsContent value="kontrak-kios" className="mt-4 space-y-4">
            {contractsPending ? (
              <PageLoading />
            ) : !stallContracts || stallContracts.length === 0 ? (
              <Card>
                <CardContent className="py-12 text-center text-muted-foreground">
                  <Building2 className="mx-auto mb-2 h-8 w-8" />
                  <p className="text-sm">Belum ada kontrak sewa kios</p>
                </CardContent>
              </Card>
            ) : (
              stallContracts.map((c) => (
                <Card key={c.id}>
                  <CardHeader>
                    <div className="flex items-start justify-between">
                      <div>
                        <CardTitle className="text-base">
                          {c.marketName} — {c.stallCode}
                        </CardTitle>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Mulai {formatTanggalIndonesia(c.startDate)}
                          {c.endDate ? ` · Selesai ${formatTanggalIndonesia(c.endDate)}` : ""}
                        </p>
                      </div>
                      <Badge variant={c.isActive ? "default" : "secondary"}>{c.isActive ? "Aktif" : "Selesai"}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <dl className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <dt className="text-xs text-muted-foreground">Nilai Sewa</dt>
                        <dd className="font-semibold">{formatRupiah(c.rentAmount)}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">Periode</dt>
                        <dd className="font-semibold">{c.rentPeriod === "MONTHLY" ? "Bulanan" : "Tahunan"}</dd>
                      </div>
                    </dl>
                  </CardContent>
                </Card>
              ))
            )}
          </TabsContent>
        )}
      </Tabs>

      {creditStatus && (
        <CreditRepaymentDialog
          memberId={id as string}
          outstandingBalance={creditStatus.outstandingBalance}
          open={repayDialog}
          onOpenChange={setRepayDialog}
          onSuccess={() => queryClient.invalidateQueries({ queryKey: ["konsumen", "credit", id] })}
        />
      )}

      {member.ktpPhotoUrl && (
        <Dialog open={ktpLightbox} onOpenChange={setKtpLightbox}>
          <DialogContent className="max-w-[min(92vw,720px)]">
            <DialogHeader>
              <DialogTitle>Foto KTP</DialogTitle>
              <DialogDescription>{member.fullName}. Tekan Esc untuk menutup.</DialogDescription>
            </DialogHeader>
            {ktp?.url
              ? <KtpDocument url={ktp.url} type={ktp.type} className={ktp.type === "application/pdf" ? "h-[65vh] w-full" : "max-h-[65vh] w-full object-contain"} />
              : <p role={ktp ? "alert" : "status"}>{ktp ? "Dokumen KTP tidak dapat dimuat." : "Memuat dokumen KTP…"}</p>}
          </DialogContent>
        </Dialog>
      )}

      <Dialog open={portalDialog} onOpenChange={(o) => !o && setPortalDialog(false)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Akses Mobile Anggota</DialogTitle>
          </DialogHeader>
          {portalEmailSent ? <p role="status" className="text-sm">Email kata sandi awal dikirim ke {portalEmail}.</p> : portalResult ? (
            <p className="text-sm">Kata sandi sementara untuk disampaikan langsung kepada anggota{" "}
              <code className="font-semibold">{portalResult.defaultPassword}</code>
            </p>
          ) : manualReset ? (
            <p className="text-sm">Atur ulang akses yang sudah aktif ke kata sandi tanggal lahir (DDMMYYYY)?</p>
          ) : (
            <form id="member-activation-email" className="space-y-2" onSubmit={(event) => {
              event.preventDefault();
              if (!isActivatingPortal) void handleActivatePortal(portalEmail.trim());
            }}>
              <Label htmlFor="member-portal-email">Email anggota</Label>
              <Input id="member-portal-email" type="email" value={portalEmail} autoComplete="off" maxLength={254}
                onChange={event => setPortalEmail(event.target.value)} required disabled={isActivatingPortal} />
              <p className="text-sm text-muted-foreground">Pastikan email ini milik anggota. Kata sandi awal berlaku 24 jam.</p>
            </form>
          )}
          {!manualReset && !portalEmailSent && (
            <Button variant="link" className="justify-self-start px-0" onClick={() => setManualReset(true)} disabled={isActivatingPortal}>
              Reset akun yang sudah aktif
            </Button>
          )}
          <DialogFooter>
            {portalEmailSent || portalResult ? (
              <Button onClick={() => setPortalDialog(false)}>Selesai</Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => setPortalDialog(false)}>Batal</Button>
                {manualReset ? (
                  <Button onClick={() => void handleActivatePortal()} disabled={isActivatingPortal}>Reset kata sandi</Button>
                ) : (
                  <Button type="submit" form="member-activation-email" disabled={isActivatingPortal || !portalEmail.trim()}>
                    {isActivatingPortal ? "Mengirim…" : "Kirim kata sandi awal"}
                  </Button>
                )}
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
