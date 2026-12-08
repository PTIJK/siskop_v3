import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { PROVINCES } from "@siskop/types";
import type { CooperativeType, PlatformTenantSummary } from "@siskop/types";
import { apiFetch, apiPost, apiPut, ApiRequestError } from "@/api/client";
import { useAuth } from "@/stores/auth";
import { useToast } from "@/hooks/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type ColumnDef } from "@/components/shared/DataTable";
import { FormError } from "@/components/shared/FormError";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Plus } from "lucide-react";
import { TenantSubscriptionDialog } from "./pricing/TenantSubscriptionDialog";
import { AssignPartnerDialog } from "./partners/PartnerDialogs";

const UNIT_TYPES = ["KSP", "KONSUMEN", "PRODUSEN", "JASA", "PEMASARAN"] as const satisfies readonly CooperativeType[];

const schema = z.object({
  tenantName: z.string().min(1, "Nama koperasi wajib diisi"),
  slug: z
    .string()
    .min(1, "Slug wajib diisi")
    .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "Hanya huruf kecil, angka, dan tanda hubung"),
  registrationNo: z.string().min(1, "Nomor badan hukum wajib diisi"),
  address: z.string().min(1, "Alamat wajib diisi"),
  province: z.string().optional(),
  city: z.string().optional(),
  type: z.enum(["KONVENSIONAL", "SYARIAH"]),
  cooperativeType: z.string().min(1, "Jenis usaha wajib diisi"),
  firstUnitType: z.enum(UNIT_TYPES),
  firstUnitName: z.string().min(1, "Nama unit wajib diisi"),
  adminName: z.string().min(1, "Nama admin wajib diisi"),
  adminEmail: z.string().email("Email tidak valid"),
  adminPassword: z.string().min(8, "Password minimal 8 karakter")
});
type FormValues = z.infer<typeof schema>;

const DEFAULTS: FormValues = {
  tenantName: "",
  slug: "",
  registrationNo: "",
  address: "",
  province: "",
  city: "",
  type: "KONVENSIONAL",
  cooperativeType: "KSP",
  firstUnitType: "KSP",
  firstUnitName: "Simpan Pinjam",
  adminName: "",
  adminEmail: "",
  adminPassword: ""
};

export function PlatformTenantsPage() {
  const role = useAuth((s) => s.user?.role);
  const { toast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [apiError, setApiError] = useState("");
  const [managing, setManaging] = useState<PlatformTenantSummary | null>(null);
  const [subscribing, setSubscribing] = useState<PlatformTenantSummary | null>(null);
  const [assigning, setAssigning] = useState<PlatformTenantSummary | null>(null);
  const [manageIsActive, setManageIsActive] = useState(true);
  const [manageProvince, setManageProvince] = useState("");
  const [manageCity, setManageCity] = useState("");
  const [manageError, setManageError] = useState("");
  const [manageSaving, setManageSaving] = useState(false);

  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ["platform", "tenants"],
    queryFn: () => apiFetch<PlatformTenantSummary[]>("/platform/tenants")
  });

  const { data: numbering, isError: numberingFailed } = useQuery({
    queryKey: ["platform", "tenants", managing?.id, "numbering"],
    enabled: managing !== null,
    queryFn: () => apiFetch<{
      allocation: { code: string; lastMemberSeq: number } | null;
      codesUsed: number;
      codeCapacity: number;
      memberCapacity: number;
      run: { state: string; processed: number } | null;
      numbered: number;
      total: number;
      canonicalAccountDisplay: boolean;
      bankEnabled: boolean;
    }>(`/platform/tenants/${managing?.id}/numbering`)
  });

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitting }
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: DEFAULTS });
  const values = watch();

  // Gate the whole page on the coarse platform-admin claim, not a tenant-scoped
  // permission — a tenant's own "Super Admin" role has no bearing on access here.
  if (role !== "super_admin") {
    return <Navigate to="/dashboard" replace />;
  }

  const openCreate = () => {
    setApiError("");
    reset(DEFAULTS);
    setDialogOpen(true);
  };

  const openManage = (tenant: PlatformTenantSummary) => {
    setManageError("");
    setManaging(tenant);
    setManageIsActive(tenant.isActive);
    setManageProvince(tenant.province ?? "");
    setManageCity(tenant.city ?? "");
  };

  const onManageSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managing) return;
    setManageError("");
    setManageSaving(true);
    try {
      await apiPut(`/platform/tenants/${managing.id}`, {
        isActive: manageIsActive,
        province: manageProvince || null,
        city: manageCity.trim() || null
      });
      toast({ title: "Koperasi diperbarui" });
      setManaging(null);
      void refetch();
    } catch (err) {
      setManageError(err instanceof ApiRequestError ? err.message : "Terjadi kesalahan");
    } finally {
      setManageSaving(false);
    }
  };

  const onSubmit = async (v: FormValues) => {
    setApiError("");
    try {
      await apiPost("/platform/tenants", {
        tenantName: v.tenantName,
        slug: v.slug,
        registrationNo: v.registrationNo,
        address: v.address,
        ...(v.province ? { province: v.province } : {}),
        ...(v.city?.trim() ? { city: v.city.trim() } : {}),
        type: v.type,
        cooperativeType: v.cooperativeType,
        adminName: v.adminName,
        adminEmail: v.adminEmail,
        adminPassword: v.adminPassword,
        firstUnit: { type: v.firstUnitType, name: v.firstUnitName }
      });
      toast({ title: "Koperasi ditambahkan", description: `${v.tenantName} ditambahkan dengan slug ${v.slug}` });
      setDialogOpen(false);
      void refetch();
    } catch (err) {
      setApiError(err instanceof ApiRequestError ? err.message : "Terjadi kesalahan");
    }
  };

  const columns: ColumnDef<PlatformTenantSummary>[] = [
    { header: "Nama Koperasi", accessorKey: "name" },
    {
      header: "Pendaftar",
      cell: ({ row }) => {
        const { ownerName, ownerEmail } = row.original;
        if (!ownerName && !ownerEmail) return <span className="text-muted-foreground">-</span>;
        return (
          <div className="min-w-[160px] leading-tight">
            {ownerName && <div className="text-sm font-medium">{ownerName}</div>}
            {ownerEmail && <div className="text-xs text-muted-foreground">{ownerEmail}</div>}
          </div>
        );
      }
    },
    { header: "Subdomain", cell: ({ row }) => <span className="text-muted-foreground">{row.original.slug}</span> },
    { header: "Jenis", cell: ({ row }) => <Badge variant="outline">{row.original.type}</Badge> },
    { header: "Unit", cell: ({ row }) => row.original.unitCount },
    { header: "Pengguna", cell: ({ row }) => row.original.userCount },
    {
      header: "Paket",
      cell: ({ row }) => row.original.packageName ?? <span className="text-muted-foreground">Tanpa paket</span>
    },
    {
      header: "Status",
      cell: ({ row }) => {
        const t = row.original;
        if (t.isActive) return <Badge variant="default">Aktif</Badge>;
        if (t.subscriptionStatus === "PENDING_PAYMENT" || t.hasOpenRegistrationInvoice) {
          return <Badge variant="outline">Menunggu Pembayaran</Badge>;
        }
        if (t.trialPending) return <Badge variant="outline">Menunggu persetujuan</Badge>;
        return <Badge variant="secondary">Nonaktif</Badge>;
      }
    },
    {
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => setSubscribing(row.original)}>
            Langganan
          </Button>
          <Button variant="outline" size="sm" onClick={() => setAssigning(row.original)}>
            Mitra
          </Button>
          <Button variant="outline" size="sm" onClick={() => openManage(row.original)}>
            Kelola
          </Button>
        </div>
      )
    }
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Koperasi" description="Kelola seluruh koperasi (tenant) yang terdaftar di platform" />

      <DataTable
        columns={columns}
        data={data ?? []}
        isLoading={isPending}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        onRetry={refetch}
        emptyMessage="Belum ada koperasi terdaftar"
        headerActions={
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            Tambah Koperasi
          </Button>
        }
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Tambah Koperasi</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {apiError && <FormError error={apiError} />}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Nama Koperasi *</Label>
                <Input placeholder="Koperasi Sejahtera Bersama" {...register("tenantName")} />
                {errors.tenantName && <p className="text-xs text-destructive">{errors.tenantName.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label>Slug (subdomain login) *</Label>
                <Input placeholder="sejahtera" {...register("slug")} />
                {errors.slug ? (
                  <p className="text-xs text-destructive">{errors.slug.message}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">Slug: {values.slug || "slug"}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label>Nomor Badan Hukum *</Label>
                <Input placeholder="KOP/001/2026" {...register("registrationNo")} />
                {errors.registrationNo && <p className="text-xs text-destructive">{errors.registrationNo.message}</p>}
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label>Alamat *</Label>
                <Textarea rows={2} placeholder="Jl. Merdeka No. 1, Jakarta" {...register("address")} />
                {errors.address && <p className="text-xs text-destructive">{errors.address.message}</p>}
              </div>

              <div className="grid gap-4 sm:grid-cols-2 sm:col-span-2">
                <div className="space-y-1.5">
                  <Label htmlFor="createProvince">Provinsi</Label>
                  <Select value={values.province || "none"} onValueChange={(v) => setValue("province", v === "none" ? "" : v)}>
                    <SelectTrigger id="createProvince">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Belum diisi</SelectItem>
                      {PROVINCES.map((p) => (
                        <SelectItem key={p.code} value={p.code}>{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="createCity">Kota/Kabupaten</Label>
                  <Input id="createCity" placeholder="Surabaya" {...register("city")} />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Jenis Koperasi *</Label>
                <Select value={values.type} onValueChange={(v: FormValues["type"]) => setValue("type", v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="KONVENSIONAL">Konvensional</SelectItem>
                    <SelectItem value="SYARIAH">Syariah</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Jenis Usaha *</Label>
                <Input placeholder="KSP" {...register("cooperativeType")} />
                {errors.cooperativeType && <p className="text-xs text-destructive">{errors.cooperativeType.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label>Jenis Unit Pertama *</Label>
                <Select
                  value={values.firstUnitType}
                  onValueChange={(v: FormValues["firstUnitType"]) => setValue("firstUnitType", v)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {UNIT_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Nama Unit Pertama *</Label>
                <Input placeholder="Simpan Pinjam" {...register("firstUnitName")} />
                {errors.firstUnitName && <p className="text-xs text-destructive">{errors.firstUnitName.message}</p>}
              </div>
            </div>

            <div className="border-t pt-4">
              <p className="mb-3 text-sm font-medium">Admin Koperasi</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Nama Admin *</Label>
                  <Input placeholder="Budi Santoso" {...register("adminName")} />
                  {errors.adminName && <p className="text-xs text-destructive">{errors.adminName.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label>Email Admin *</Label>
                  <Input type="email" placeholder="admin@koperasi.test" {...register("adminEmail")} />
                  {errors.adminEmail && <p className="text-xs text-destructive">{errors.adminEmail.message}</p>}
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Password Admin *</Label>
                  <Input type="password" {...register("adminPassword")} />
                  {errors.adminPassword && <p className="text-xs text-destructive">{errors.adminPassword.message}</p>}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? "Menyimpan..." : "Simpan"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {assigning && <AssignPartnerDialog tenantId={assigning.id} tenantName={assigning.name} onClose={() => setAssigning(null)} />}
      {subscribing && <TenantSubscriptionDialog tenantId={subscribing.id} tenantName={subscribing.name} onClose={() => setSubscribing(null)} />}

      <Dialog open={managing !== null} onOpenChange={(open) => !open && setManaging(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Kelola {managing?.name}</DialogTitle>
            {(managing?.ownerName || managing?.ownerEmail) && (
              <p className="text-xs text-muted-foreground">
                Pendaftar: {[managing.ownerName, managing.ownerEmail].filter(Boolean).join(" · ")}
              </p>
            )}
          </DialogHeader>
          <section aria-label="Status penomoran rekening anggota" className="space-y-1 rounded-md border p-3 text-sm">
            <h3 className="font-semibold">Penomoran rekening anggota</h3>
            {numberingFailed ? <p>Gagal memuat status penomoran.</p> : numbering ? (
              <dl>
                <div><dt className="inline">Kode koperasi: </dt><dd className="inline">{numbering.allocation?.code ?? "Belum dialokasikan"}</dd></div>
                <div><dt className="inline">Kode platform terpakai: </dt><dd className="inline">{numbering.codesUsed} / {numbering.codeCapacity}</dd></div>
                <div><dt className="inline">Urutan terpakai: </dt><dd className="inline">{numbering.allocation?.lastMemberSeq ?? 0} / {numbering.memberCapacity}</dd></div>
                <div><dt className="inline">Anggota bernomor kanonis: </dt><dd className="inline">{numbering.numbered} / {numbering.total}</dd></div>
                <div><dt className="inline">Backfill: </dt><dd className="inline">{numbering.run ? `${numbering.run.state} (${numbering.run.processed})` : "Belum dimulai"}</dd></div>
                <div><dt className="inline">Tampilan kanonis: </dt><dd className="inline">{numbering.canonicalAccountDisplay ? "Aktif" : "Nonaktif"}</dd></div>
                <div><dt className="inline">VA bank: </dt><dd className="inline">{numbering.bankEnabled ? "Aktif" : "Nonaktif"}</dd></div>
              </dl>
            ) : <p>Memuat status penomoran…</p>}
          </section>
          <form onSubmit={onManageSubmit} className="space-y-4">
            {manageError && <FormError error={manageError} />}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="manageProvince">Provinsi</Label>
                <Select value={manageProvince || "none"} onValueChange={(v) => setManageProvince(v === "none" ? "" : v)}>
                  <SelectTrigger id="manageProvince">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Belum diisi</SelectItem>
                    {PROVINCES.map((p) => (
                      <SelectItem key={p.code} value={p.code}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="manageCity">Kota/Kabupaten</Label>
                <Input id="manageCity" value={manageCity} onChange={(e) => setManageCity(e.target.value)} placeholder="Surabaya" />
              </div>
            </div>

            {(() => {
              const awaitingPayment = Boolean(
                managing && !managing.isActive && (managing.subscriptionStatus === "PENDING_PAYMENT" || managing.hasOpenRegistrationInvoice)
              );
              const awaitingTrial = Boolean(managing && !managing.isActive && managing.trialPending);
              const activationLocked = awaitingPayment || awaitingTrial;
              return (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="manageIsActive"
                      disabled={activationLocked}
                      checked={manageIsActive}
                      onCheckedChange={(checked) => setManageIsActive(checked === true)}
                    />
                    <Label
                      htmlFor="manageIsActive"
                      className={activationLocked ? "cursor-not-allowed font-normal text-muted-foreground" : "cursor-pointer font-normal"}
                    >
                      Koperasi aktif (nonaktifkan untuk memblokir login)
                    </Label>
                  </div>
                  {awaitingPayment && (
                    <p className="text-xs text-muted-foreground">
                      Aktivasi terkunci hingga faktur pendaftaran ditandai lunas di menu{" "}
                      <Link to="/platform/invoices" className="font-medium text-primary underline underline-offset-4" onClick={() => setManaging(null)}>
                        Faktur
                      </Link>
                      .
                    </p>
                  )}
                  {awaitingTrial && (
                    <p className="text-xs text-muted-foreground">
                      Setujui pendaftaran di menu{" "}
                      <Link to="/platform/registrations" className="font-medium text-primary underline underline-offset-4" onClick={() => setManaging(null)}>
                        Pendaftaran Koperasi
                      </Link>{" "}
                      untuk mengaktifkan koperasi ini.
                    </p>
                  )}
                </div>
              );
            })()}

            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="outline" onClick={() => setManaging(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={manageSaving}>
                {manageSaving ? "Menyimpan..." : "Simpan"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
