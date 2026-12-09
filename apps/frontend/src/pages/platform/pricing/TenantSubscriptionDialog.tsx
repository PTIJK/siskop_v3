import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import type { AdminTenantSubscriptionDetail, PricingCatalog, PricingDraft, PricingLimits, PricingSelection, VolumeItem } from "@siskop/types";
import { apiFetch, apiPut } from "@/api/client";
import { useToast } from "@/hooks/use-toast";
import { formatRupiah, formatRupiahRinci, formatTanggalIndonesia } from "@/lib/format";
import { FormError } from "@/components/shared/FormError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { limitLabel } from "./pricingAdmin";
import { errorMessage, LIMIT_FIELDS } from "./pricingUi";
import { SelectionEditor } from "./SelectionEditor";

const NO_SUPPORT = "none";

const QUOTA_ROWS: ReadonlyArray<{
  limitKey: keyof PricingLimits;
  addonKey: VolumeItem;
  label: string;
  unit: string;
}> = [
  { limitKey: "members", addonKey: "MEMBERS", label: "Anggota", unit: "anggota" },
  { limitKey: "users", addonKey: "USERS", label: "Pengguna", unit: "pengguna" },
  { limitKey: "savingTypes", addonKey: "SAVING_TYPES", label: "Jenis simpanan", unit: "jenis" },
  { limitKey: "loanTypes", addonKey: "LOAN_TYPES", label: "Jenis pinjaman", unit: "jenis" }
];

type Status = "ACTIVE" | "PAST_DUE" | "CANCELLED";

const STATUS_LABEL: Record<string, string> = {
  PENDING_PAYMENT: "Menunggu Pembayaran",
  ACTIVE: "Aktif",
  PAST_DUE: "Lewat Jatuh Tempo",
  CANCELLED: "Dibatalkan"
};

function statusBadgeVariant(status: string): "default" | "destructive" | "secondary" | "outline" {
  if (status === "ACTIVE") return "default";
  if (status === "PAST_DUE") return "destructive";
  if (status === "PENDING_PAYMENT") return "outline";
  return "secondary";
}

function UsageMeters({ detail }: { detail: AdminTenantSubscriptionDetail }) {
  if (!detail.limits) return null;
  const limits = detail.limits;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {LIMIT_FIELDS.map((f) => {
        const used = detail.usage[f.key];
        const cap = limits[f.key];
        const pct = cap === null || cap === 0 ? 0 : Math.min(100, Math.round((used / cap) * 100));
        return (
          <div key={f.key} className="space-y-1">
            <div className="flex justify-between text-sm">
              <span>{f.label}</span>
              <span className={cap !== null && used > cap ? "font-medium text-destructive" : "text-muted-foreground"}>
                {used.toLocaleString("id-ID")} / {limitLabel(cap)}
              </span>
            </div>
            <Progress value={pct} className="h-2" />
          </div>
        );
      })}
    </div>
  );
}

function EditForm({
  tenantId,
  detail,
  catalog,
  onSaved
}: {
  tenantId: string;
  detail: AdminTenantSubscriptionDetail;
  catalog: PricingCatalog;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const sub = detail.subscription;
  const isPendingPayment = sub?.status === "PENDING_PAYMENT";

  const initialAddons = Object.entries(sub?.addons ?? {})
    .map(([itemKey, qty]) => ({ itemKey: itemKey as VolumeItem, qty: qty ?? 0 }))
    .filter((a) => a.qty > 0);
  const hasAdvancedValues =
    Boolean(sub?.supportPlanCode) ||
    initialAddons.length > 0 ||
    Object.values(sub?.limitOverrides ?? {}).some((v) => v !== null && v !== undefined);

  const [selection, setSelection] = useState<PricingSelection>({
    packageCode: sub?.packageCode ?? catalog.settings.defaultPackageCode,
    billingCycle: sub?.billingCycle ?? "MONTHLY",
    supportPlanCode: sub?.supportPlanCode ?? undefined,
    featureKeys: sub?.selectedFeatureKeys ?? [],
    addons: initialAddons
  });
  const [overrides, setOverrides] = useState<Partial<Record<keyof PricingLimits, string>>>(() =>
    Object.fromEntries(Object.entries(sub?.limitOverrides ?? {}).map(([k, v]) => [k, v === null ? "" : String(v)]))
  );
  const [nextBilling, setNextBilling] = useState(sub?.nextBillingDate?.slice(0, 10) ?? "");
  const [status, setStatus] = useState<Status>(sub && sub.status !== "PENDING_PAYMENT" ? sub.status : "ACTIVE");
  const [showAdvanced, setShowAdvanced] = useState(hasAdvancedValues);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const activeAdvancedCount =
    (selection.supportPlanCode ? 1 : 0) +
    (selection.addons?.filter((a) => a.qty > 0).length ?? 0) +
    LIMIT_FIELDS.filter((f) => (overrides[f.key] ?? "").trim() !== "").length;

  const save = async () => {
    setError("");
    const limitOverrides: Partial<PricingLimits> = {};
    for (const f of LIMIT_FIELDS) {
      const raw = overrides[f.key];
      if (raw !== undefined && raw.trim() !== "") limitOverrides[f.key] = Math.max(0, Math.floor(Number(raw)));
    }
    setSaving(true);
    try {
      await apiPut(`/platform/tenants/${tenantId}/subscription`, {
        ...selection,
        featureKeys: selection.featureKeys ?? [],
        limitOverrides,
        nextBillingDate: nextBilling === "" ? null : new Date(`${nextBilling}T00:00:00.000Z`).toISOString(),
        ...(isPendingPayment ? {} : { status })
      });
      toast({ title: "Langganan diperbarui" });
      await qc.invalidateQueries({ queryKey: ["platform"] });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const addonByKey = new Map(catalog.volumeAddons.map((a) => [a.itemKey, a]));
  const qtyOf = (item: VolumeItem) => selection.addons?.find((a) => a.itemKey === item)?.qty ?? 0;
  const setQty = (item: VolumeItem, qty: number) => {
    const others = (selection.addons ?? []).filter((a) => a.itemKey !== item);
    setSelection({ ...selection, addons: qty > 0 ? [...others, { itemKey: item, qty }] : others });
  };

  return (
    <div className="space-y-4">
      {isPendingPayment && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300/70 bg-amber-50/70 px-3.5 py-2.5 text-sm text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100">
          <p className="text-xs leading-relaxed">
            Menunggu pembayaran faktur pendaftaran. Aktivasi dilakukan di menu <strong>Faktur</strong>.
          </p>
          <Button asChild size="sm" variant="outline" onClick={onSaved}>
            <Link to="/platform/invoices">
              Buka Faktur <ExternalLink className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      )}

      <SelectionEditor catalog={catalog} value={selection} onChange={setSelection} section="core" />

      {!isPendingPayment && (
        <div className="max-w-xs space-y-1">
          <Label>Status langganan</Label>
          <Select value={status} onValueChange={(v) => setStatus(v as Status)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ACTIVE">Aktif</SelectItem>
              <SelectItem value="PAST_DUE">Lewat jatuh tempo</SelectItem>
              <SelectItem value="CANCELLED">Dibatalkan</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="rounded-lg border">
        <button
          type="button"
          className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm font-medium hover:bg-muted/50"
          aria-expanded={showAdvanced}
          onClick={() => setShowAdvanced((v) => !v)}
        >
          <span className="flex items-center gap-2">
            Pengaturan lanjutan
            {activeAdvancedCount > 0 && (
              <Badge variant="secondary" className="text-[11px]">
                {activeAdvancedCount} aktif
              </Badge>
            )}
          </span>
          {showAdvanced ? (
            <ChevronUp className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          )}
        </button>

        {showAdvanced && (
          <div className="space-y-4 border-t p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Paket dukungan</Label>
                <Select
                  value={selection.supportPlanCode ?? NO_SUPPORT}
                  onValueChange={(v) =>
                    setSelection({ ...selection, supportPlanCode: v === NO_SUPPORT ? undefined : v })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_SUPPORT}>Tanpa dukungan</SelectItem>
                    {catalog.supportPlans.map((s) => (
                      <SelectItem key={s.code} value={s.code}>
                        {s.name} ({formatRupiah(s.yearlyCost)}/thn)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="sub-next">Tagihan berikutnya</Label>
                <Input
                  id="sub-next"
                  type="date"
                  value={nextBilling}
                  onChange={(e) => setNextBilling(e.target.value)}
                />
                <p className="text-[11px] text-muted-foreground">Kosongkan untuk jadwal otomatis</p>
              </div>
            </div>

            <div className="overflow-hidden rounded-md border">
              <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 border-b bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground">
                <span>Kuota</span>
                <span>Tambah berbayar</span>
                <span>Batas khusus</span>
              </div>
              <div className="divide-y">
                {QUOTA_ROWS.map(({ limitKey, addonKey, label, unit }) => {
                  const addon = addonByKey.get(addonKey);
                  const stepLabel = addon
                    ? addon.stepQty > 1
                      ? `${addon.stepQty.toLocaleString("id-ID")} ${unit}`
                      : unit
                    : null;
                  return (
                    <div
                      key={limitKey}
                      className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium leading-tight">{label}</div>
                        {addon && stepLabel && (
                          <div className="text-[11px] text-muted-foreground">
                            {formatRupiah(addon.price)} per {stepLabel}/{addon.period === "YEARLY" ? "thn" : "bln"}
                          </div>
                        )}
                      </div>
                      <Input
                        id={`addon-${addonKey}`}
                        aria-label={`Add-on ${label}`}
                        type="number"
                        min={0}
                        controlSize="sm"
                        className="tabular-nums"
                        disabled={!addon}
                        value={qtyOf(addonKey)}
                        onChange={(e) => setQty(addonKey, Math.max(0, Math.floor(Number(e.target.value))))}
                      />
                      <Input
                        id={`ov-${limitKey}`}
                        aria-label={`Batas khusus ${label}`}
                        type="number"
                        min={0}
                        controlSize="sm"
                        placeholder="Default"
                        className="tabular-nums"
                        value={overrides[limitKey] ?? ""}
                        onChange={(e) => setOverrides({ ...overrides, [limitKey]: e.target.value })}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      <FormError error={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onSaved}>
          Tutup
        </Button>
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? "Menyimpan..." : "Simpan langganan"}
        </Button>
      </div>
    </div>
  );
}

/** Platform admin's view of one tenant's subscription: current plan, usage against limits, and a streamlined change form. */
export function TenantSubscriptionDialog({ tenantId, tenantName, onClose }: { tenantId: string; tenantName: string; onClose: () => void }) {
  const detail = useQuery({
    queryKey: ["platform", "pricing", "tenant-subscription", tenantId],
    queryFn: () => apiFetch<AdminTenantSubscriptionDetail>(`/platform/tenants/${tenantId}/subscription`)
  });
  // Options come from the published version: that is what the engine will price against.
  const published = useQuery({
    queryKey: ["platform", "pricing", "published-catalog"],
    queryFn: async () => {
      const draft = await apiFetch<PricingDraft>("/platform/pricing/draft");
      if (draft.publishedVersion === null) return null;
      return (await apiFetch<{ catalog: PricingCatalog }>(`/platform/pricing/versions/${draft.publishedVersion}`)).catalog;
    }
  });

  const sub = detail.data?.subscription;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Langganan {tenantName}</DialogTitle>
        </DialogHeader>
        {detail.isPending || published.isPending ? (
          <p className="text-sm text-muted-foreground">Memuat...</p>
        ) : detail.isError || published.isError ? (
          <p className="text-sm text-destructive">Gagal memuat langganan.</p>
        ) : published.data === null ? (
          <p className="text-sm text-muted-foreground">Belum ada versi harga yang dipublikasikan. Publikasikan dulu di Harga & Paket.</p>
        ) : (
          <div className="space-y-4">
            {sub ? (
              <div className="space-y-3 rounded-md border p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{sub.packageName}</span>
                  <Badge variant={statusBadgeVariant(sub.status)}>{STATUS_LABEL[sub.status] ?? sub.status}</Badge>
                  <Badge variant="outline">{sub.billingCycle === "MONTHLY" ? "Bulanan" : "Tahunan"}</Badge>
                  <span className="ml-auto text-sm font-medium">{formatRupiahRinci(sub.amountPerCycle)} / siklus</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Harga versi v{sub.pricingVersion} · dibuat via {sub.createdVia} · tagihan berikutnya{" "}
                  {sub.nextBillingDate ? formatTanggalIndonesia(sub.nextBillingDate) : "-"}
                </p>
                <UsageMeters detail={detail.data} />
              </div>
            ) : (
              <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Koperasi ini belum punya langganan.</p>
            )}
            <EditForm tenantId={tenantId} detail={detail.data} catalog={published.data} onSaved={onClose} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
