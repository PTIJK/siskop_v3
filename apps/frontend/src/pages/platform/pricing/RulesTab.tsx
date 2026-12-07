import { useState } from "react";
import { AlertTriangle, Building2, CalendarClock, ReceiptText } from "lucide-react";
import type { PricingCatalogSettings, PricingLimits } from "@siskop/types";
import { apiPut } from "@/api/client";
import { useToast } from "@/hooks/use-toast";
import { FormError } from "@/components/shared/FormError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, LIMIT_FIELDS, LimitInput, usePricingDraft, useRefreshPricing } from "./pricingUi";

/** Stored as a fraction (0.11); the owner thinks in percent (11). */
const toPercent = (fraction: string | null) => (fraction === null ? "" : String(Math.round(Number(fraction) * 10000) / 100));

function RulesForm({ initial, packages }: { initial: PricingCatalogSettings; packages: { code: string; name: string }[] }) {
  const { toast } = useToast();
  const refresh = useRefreshPricing();
  const [yearlyMultiplier, setYearlyMultiplier] = useState(initial.yearlyMultiplier);
  const [cycles, setCycles] = useState(initial.enabledCycles);
  const [defaultPackageCode, setDefaultPackageCode] = useState(initial.defaultPackageCode);
  const [customEnabled, setCustomEnabled] = useState(initial.customEnabled);
  const [baseLimits, setBaseLimits] = useState<PricingLimits>(initial.customBaseLimits);
  const [addonsOnFixed, setAddonsOnFixed] = useState(initial.addonsOnFixedPackages);
  const [graceDays, setGraceDays] = useState(initial.paymentGraceDays);
  const [purgeDays, setPurgeDays] = useState(initial.unpaidRegistrationPurgeDays);
  const [taxPercent, setTaxPercent] = useState(toPercent(initial.taxRate));
  const [instructions, setInstructions] = useState(initial.paymentInstructions ?? "");
  const [oneFree, setOneFree] = useState(initial.oneFreeTenantPerRegistrationNo);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const toggleCycle = (c: "MONTHLY" | "YEARLY", on: boolean) =>
    setCycles(on ? [...new Set([...cycles, c])] : cycles.filter((x) => x !== c));

  const save = async () => {
    const percent = taxPercent.trim() === "" ? null : Number(taxPercent.replace(",", "."));
    if (percent !== null && (!Number.isFinite(percent) || percent < 0 || percent > 100)) {
      setError("PPN harus antara 0 dan 100 persen.");
      return;
    }
    if (cycles.length === 0) {
      setError("Aktifkan minimal satu siklus tagihan.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      await apiPut("/platform/pricing/settings", {
        yearlyMultiplier,
        enabledCycles: cycles,
        defaultPackageCode,
        customEnabled,
        customBaseLimits: baseLimits,
        addonsOnFixedPackages: addonsOnFixed,
        paymentGraceDays: graceDays,
        unpaidRegistrationPurgeDays: purgeDays,
        taxRate: percent === null ? null : (percent / 100).toFixed(4),
        paymentInstructions: instructions.trim() === "" ? null : instructions.trim(),
        oneFreeTenantPerRegistrationNo: oneFree
      });
      toast({ title: "Aturan & keterangan disimpan ke draf" });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Card 1: Keterangan Pembayaran & PPN */}
        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ReceiptText className="h-4 w-4 text-primary" aria-hidden="true" />
              Keterangan Pembayaran &amp; PPN
            </CardTitle>
            <CardDescription>Tampil di faktur pendaftaran dan tagihan perpanjangan koperasi.</CardDescription>
          </CardHeader>
          <CardContent className="flex-1 space-y-4">
            <div className="grid gap-4 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-start">
              <div className="space-y-1.5">
                <Label htmlFor="r-tax">Tarif PPN (%)</Label>
                <Input
                  id="r-tax"
                  inputMode="decimal"
                  className="tabular-nums"
                  placeholder="11"
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(e.target.value)}
                />
              </div>
              <div className="space-y-1.5 pt-1 sm:pt-6">
                {taxPercent.trim() === "" ? (
                  <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Kosong = faktur diterbitkan tanpa PPN.
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    PPN {taxPercent}% ditambahkan otomatis ke subtotal faktur.
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="r-pay">Keterangan / petunjuk transfer bank</Label>
              <Textarea
                id="r-pay"
                rows={4}
                placeholder={"Nama bank, nomor rekening, dan nama pemilik rekening\nCantumkan nomor faktur pada berita transfer."}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
              />
              {instructions.trim() === "" && (
                <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Belum diisi — pendaftar berbayar belum menerima instruksi transfer di faktur.
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-1 text-xs text-muted-foreground">
              <Badge variant="outline" className="font-normal">
                Format faktur: {initial.invoiceNumberFormat}
              </Badge>
              <Badge variant="outline" className="font-normal">
                Metode: {initial.paymentProvider}
              </Badge>
            </div>
          </CardContent>
        </Card>

        {/* Card 2: Siklus & Masa Tenggang */}
        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarClock className="h-4 w-4 text-primary" aria-hidden="true" />
              Siklus &amp; Masa Tenggang
            </CardTitle>
            <CardDescription>Siklus tagihan aktif serta batas waktu pembayaran pendaftaran.</CardDescription>
          </CardHeader>
          <CardContent className="flex-1 space-y-4">
            <div className="space-y-2">
              <Label>Siklus tagihan yang tersedia</Label>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-sm">
                  <Checkbox checked={cycles.includes("MONTHLY")} onCheckedChange={(c) => toggleCycle("MONTHLY", c === true)} />
                  <span>Bulanan</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-sm">
                  <Checkbox checked={cycles.includes("YEARLY")} onCheckedChange={(c) => toggleCycle("YEARLY", c === true)} />
                  <span>Tahunan</span>
                </label>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="r-mult">Pengali tahunan</Label>
                <Input
                  id="r-mult"
                  type="number"
                  min={1}
                  className="tabular-nums"
                  value={yearlyMultiplier}
                  onChange={(e) => setYearlyMultiplier(Math.max(1, Math.floor(Number(e.target.value))))}
                />
                <p className="text-[11px] text-muted-foreground">Paket Custom (× bulan)</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="r-grace">Tenggang bayar</Label>
                <Input
                  id="r-grace"
                  type="number"
                  min={0}
                  className="tabular-nums"
                  value={graceDays}
                  onChange={(e) => setGraceDays(Math.max(0, Math.floor(Number(e.target.value))))}
                />
                <p className="text-[11px] text-muted-foreground">Hari sebelum jatuh tempo</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="r-purge">Hapus belum bayar</Label>
                <Input
                  id="r-purge"
                  type="number"
                  min={0}
                  className="tabular-nums"
                  value={purgeDays}
                  onChange={(e) => setPurgeDays(Math.max(0, Math.floor(Number(e.target.value))))}
                />
                <p className="text-[11px] text-muted-foreground">Hari otomatis dibersihkan</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Card 3: Aturan Paket & Custom */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
            Aturan Paket &amp; Custom
          </CardTitle>
          <CardDescription>Paket bawaan, kebijakan paket Free/Custom, serta kapasitas dasar paket Custom.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 md:grid-cols-[240px_minmax(0,1fr)] md:items-start">
            <div className="space-y-1.5">
              <Label>Paket bawaan pendaftaran</Label>
              <Select value={defaultPackageCode} onValueChange={setDefaultPackageCode}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {packages.map((p) => (
                    <SelectItem key={p.code} value={p.code}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2.5 pt-1 sm:grid-cols-3 md:pt-6">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                <Checkbox checked={customEnabled} onCheckedChange={(c) => setCustomEnabled(c === true)} />
                <span>Paket Custom aktif</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                <Checkbox checked={addonsOnFixed} onCheckedChange={(c) => setAddonsOnFixed(c === true)} />
                <span>Add-on di paket tetap</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                <Checkbox checked={oneFree} onCheckedChange={(c) => setOneFree(c === true)} />
                <span>1 Free / no. badan hukum</span>
              </label>
            </div>
          </div>

          <div className="space-y-2 border-t pt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Batas dasar paket Custom</p>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {LIMIT_FIELDS.map((f) => (
                <LimitInput
                  key={f.key}
                  label={f.label}
                  value={baseLimits[f.key]}
                  onChange={(v) => setBaseLimits({ ...baseLimits, [f.key]: v })}
                />
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <FormError error={error} />
        </div>
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? "Menyimpan..." : "Simpan ke draf"}
        </Button>
      </div>
    </div>
  );
}

export function RulesTab() {
  const { data, isPending, isError } = usePricingDraft();
  if (isPending) return <p className="text-sm text-muted-foreground">Memuat...</p>;
  if (isError) return <p className="text-sm text-destructive">Gagal memuat draf harga.</p>;
  return <RulesForm initial={data.catalog.settings} packages={data.catalog.packages} />;
}
