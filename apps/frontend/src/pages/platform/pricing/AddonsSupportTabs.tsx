import { useState } from "react";
import type { PricingCatalog } from "@siskop/types";
import { apiPut } from "@/api/client";
import { useToast } from "@/hooks/use-toast";
import { FormError } from "@/components/shared/FormError";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage, MoneyInput, usePricingDraft, useRefreshPricing } from "./pricingUi";

const ITEM_META: Record<string, { label: string; unit: string }> = {
  MEMBERS: { label: "Anggota", unit: "anggota" },
  USERS: { label: "Pengguna", unit: "pengguna" },
  SAVING_TYPES: { label: "Jenis simpanan", unit: "jenis" },
  LOAN_TYPES: { label: "Jenis pinjaman", unit: "jenis" }
};

type Addon = PricingCatalog["volumeAddons"][number];
type Plan = PricingCatalog["supportPlans"][number];

function AddonsForm({ initial }: { initial: Addon[] }) {
  const { toast } = useToast();
  const refresh = useRefreshPricing();
  const [rows, setRows] = useState<(Omit<Addon, "price"> & { price: string | null })[]>(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const patch = (i: number, p: Partial<Omit<Addon, "price"> & { price: string | null }>) =>
    setRows(rows.map((r, idx) => (idx === i ? { ...r, ...p } : r)));

  const save = async () => {
    if (rows.some((r) => r.price === null || r.stepQty < 1)) {
      setError("Periksa harga dan jumlah per kelipatan.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      await apiPut("/platform/pricing/addons", rows);
      toast({ title: "Add-on disimpan ke draf" });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Tarif Add-on Volume</CardTitle>
        <CardDescription>
          Harga tambahan kapasitas di atas batas paket. Tarif tahunan ditagih 1/12 per bulan jika koperasi memilih siklus bulanan.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto border-t">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <TableHead>Kuota</TableHead>
                <TableHead>Kelipatan</TableHead>
                <TableHead className="w-56">Tarif per kelipatan</TableHead>
                <TableHead className="w-40">Periode</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r, i) => {
                const meta = ITEM_META[r.itemKey] ?? { label: r.itemKey, unit: "unit" };
                return (
                  <TableRow key={r.itemKey}>
                    <TableCell className="font-medium">{meta.label}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          min={1}
                          controlSize="sm"
                          className="w-24 tabular-nums"
                          value={r.stepQty}
                          onChange={(e) => patch(i, { stepQty: Math.max(1, Math.floor(Number(e.target.value))) })}
                        />
                        <span className="text-xs text-muted-foreground">{meta.unit}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <MoneyInput value={r.price} onChange={(v) => patch(i, { price: v })} />
                    </TableCell>
                    <TableCell>
                      <Select value={r.period} onValueChange={(v) => patch(i, { period: v as Addon["period"] })}>
                        <SelectTrigger controlSize="sm" className="w-36">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="YEARLY">Tahunan</SelectItem>
                          <SelectItem value="MONTHLY">Bulanan</SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
      <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <div className="min-w-0 flex-1">
          <FormError error={error} />
        </div>
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? "Menyimpan..." : "Simpan ke draf"}
        </Button>
      </CardFooter>
    </Card>
  );
}

export function AddonsTab() {
  const { data, isPending, isError } = usePricingDraft();
  if (isPending) return <p className="text-sm text-muted-foreground">Memuat...</p>;
  if (isError) return <p className="text-sm text-destructive">Gagal memuat draf harga.</p>;
  return <AddonsForm initial={data.catalog.volumeAddons} />;
}

function SupportForm({ initial }: { initial: Plan[] }) {
  const { toast } = useToast();
  const refresh = useRefreshPricing();
  const [rows, setRows] = useState<(Omit<Plan, "yearlyCost"> & { yearlyCost: string | null })[]>(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const patch = (i: number, p: Partial<Omit<Plan, "yearlyCost"> & { yearlyCost: string | null }>) =>
    setRows(rows.map((r, idx) => (idx === i ? { ...r, ...p } : r)));

  const save = async () => {
    if (rows.some((r) => r.yearlyCost === null)) {
      setError("Periksa biaya tahunan.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      await apiPut("/platform/pricing/support-plans", rows);
      toast({ title: "Paket dukungan disimpan ke draf" });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Paket Dukungan Tahunan</CardTitle>
        <CardDescription>
          Opsional untuk paket apa pun. Kunjungan dan SLA dicatat sebagai komitmen layanan.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto border-t">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <TableHead>Kode</TableHead>
                <TableHead>Nama</TableHead>
                <TableHead className="w-52">Biaya / tahun</TableHead>
                <TableHead className="text-center">Remote</TableHead>
                <TableHead className="text-center">On-site</TableHead>
                <TableHead>Kunjungan / thn</TableHead>
                <TableHead>SLA (jam)</TableHead>
                <TableHead className="text-center">AI</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={r.code}>
                  <TableCell className="font-mono text-xs font-medium text-muted-foreground">{r.code}</TableCell>
                  <TableCell>
                    <Input controlSize="sm" className="w-32" value={r.name} onChange={(e) => patch(i, { name: e.target.value })} />
                  </TableCell>
                  <TableCell>
                    <MoneyInput value={r.yearlyCost} onChange={(v) => patch(i, { yearlyCost: v })} />
                  </TableCell>
                  <TableCell className="text-center">
                    <Checkbox aria-label={`${r.code} remote`} checked={r.remote} onCheckedChange={(c) => patch(i, { remote: c === true })} />
                  </TableCell>
                  <TableCell className="text-center">
                    <Checkbox aria-label={`${r.code} on-site`} checked={r.onsite} onCheckedChange={(c) => patch(i, { onsite: c === true })} />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={0}
                      controlSize="sm"
                      className="w-24 tabular-nums"
                      value={r.visitsPerYear}
                      onChange={(e) => patch(i, { visitsPerYear: Math.max(0, Math.floor(Number(e.target.value))) })}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={0}
                      controlSize="sm"
                      className="w-24 tabular-nums"
                      placeholder="-"
                      value={r.slaHours ?? ""}
                      onChange={(e) =>
                        patch(i, { slaHours: e.target.value === "" ? null : Math.max(0, Math.floor(Number(e.target.value))) })
                      }
                    />
                  </TableCell>
                  <TableCell className="text-center">
                    <Checkbox aria-label={`${r.code} AI`} checked={r.aiSupport} onCheckedChange={(c) => patch(i, { aiSupport: c === true })} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
      <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <div className="min-w-0 flex-1">
          <FormError error={error} />
        </div>
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? "Menyimpan..." : "Simpan ke draf"}
        </Button>
      </CardFooter>
    </Card>
  );
}

export function SupportTab() {
  const { data, isPending, isError } = usePricingDraft();
  if (isPending) return <p className="text-sm text-muted-foreground">Memuat...</p>;
  if (isError) return <p className="text-sm text-destructive">Gagal memuat draf harga.</p>;
  return <SupportForm initial={data.catalog.supportPlans} />;
}
