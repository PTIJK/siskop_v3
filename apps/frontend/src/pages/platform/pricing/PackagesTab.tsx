import { useState } from "react";
import { Pencil } from "lucide-react";
import type { PricingCatalogPackage, PricingLimits } from "@siskop/types";
import { apiPut } from "@/api/client";
import { useToast } from "@/hooks/use-toast";
import { formatRupiah } from "@/lib/format";
import { FormError } from "@/components/shared/FormError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { limitLabel } from "./pricingAdmin";
import { errorMessage, LIMIT_FIELDS, LimitInput, MoneyInput, usePricingDraft, useRefreshPricing } from "./pricingUi";

function PackageDialog({ pkg, onClose }: { pkg: PricingCatalogPackage; onClose: () => void }) {
  const { toast } = useToast();
  const refresh = useRefreshPricing();
  const [name, setName] = useState(pkg.name);
  const [isPublic, setIsPublic] = useState(pkg.isPublic);
  const [sortOrder, setSortOrder] = useState(pkg.sortOrder);
  const [monthly, setMonthly] = useState<string | null>(pkg.priceMonthly);
  const [yearly, setYearly] = useState<string | null>(pkg.priceYearly);
  const [limits, setLimits] = useState<PricingLimits>(pkg.limits);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setError("");
    if (!pkg.isCustom && monthly !== null && yearly === null) {
      setError("Isi harga tahunan jika harga bulanan diisi.");
      return;
    }
    setSaving(true);
    try {
      await apiPut(`/platform/pricing/packages/${pkg.code}`, {
        name,
        isPublic,
        sortOrder,
        ...(pkg.isCustom ? {} : { priceMonthly: monthly, priceYearly: yearly, limits })
      });
      toast({ title: "Paket disimpan ke draf" });
      await refresh();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Ubah paket {pkg.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pkg-name">Nama paket</Label>
              <Input id="pkg-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pkg-sort">Urutan tampilan</Label>
              <Input
                id="pkg-sort"
                type="number"
                className="tabular-nums"
                value={sortOrder}
                onChange={(e) => setSortOrder(Number(e.target.value))}
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-sm">
            <Checkbox checked={isPublic} onCheckedChange={(c) => setIsPublic(c === true)} />
            <span>Tampilkan di halaman pendaftaran publik</span>
          </label>

          {pkg.isCustom ? (
            <p className="rounded-lg border border-dashed p-3.5 text-sm text-muted-foreground">
              Paket Custom tidak memiliki harga dasar — harganya adalah total fitur terpilih ditambah add-on. Batas dasarnya diatur di tab{" "}
              <strong>Aturan &amp; Keterangan</strong>.
            </p>
          ) : (
            <>
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Harga (tanpa PPN)</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pkg-monthly">Per bulan</Label>
                    <MoneyInput id="pkg-monthly" controlSize="default" value={monthly} onChange={setMonthly} placeholder="Kosong = gratis" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pkg-yearly">Per tahun</Label>
                    <MoneyInput id="pkg-yearly" controlSize="default" value={yearly} onChange={setYearly} placeholder="Kosong = gratis" />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Batas kuota</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  {LIMIT_FIELDS.map((f) => (
                    <LimitInput
                      key={f.key}
                      label={f.label}
                      value={limits[f.key]}
                      onChange={(v) => setLimits({ ...limits, [f.key]: v })}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          <FormError error={error} />
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={onClose}>
              Batal
            </Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? "Menyimpan..." : "Simpan ke draf"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function PackagesTab() {
  const { data, isPending, isError } = usePricingDraft();
  const [editing, setEditing] = useState<PricingCatalogPackage | null>(null);

  if (isPending) return <p className="text-sm text-muted-foreground">Memuat...</p>;
  if (isError) return <p className="text-sm text-destructive">Gagal memuat draf harga.</p>;

  return (
    <>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Katalog Paket</CardTitle>
          <CardDescription>Atur nama, harga bulanan/tahunan, kapasitas, dan visibilitas setiap paket.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto border-t">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <TableHead>Paket</TableHead>
                  <TableHead className="text-right">Bulanan</TableHead>
                  <TableHead className="text-right">Tahunan</TableHead>
                  <TableHead className="text-right">Anggota</TableHead>
                  <TableHead className="text-right">Pengguna</TableHead>
                  <TableHead className="text-right">Simpanan</TableHead>
                  <TableHead className="text-right">Pinjaman</TableHead>
                  <TableHead className="text-center">Visibilitas</TableHead>
                  <TableHead className="w-[96px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.catalog.packages.map((p) => (
                  <TableRow key={p.code}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <span>{p.name}</span>
                        {p.isCustom && <Badge variant="outline">Custom</Badge>}
                      </div>
                    </TableCell>
                    {p.isCustom ? (
                      <TableCell colSpan={6} className="text-xs text-muted-foreground">
                        Harga dihitung per fitur; batas dasar diatur di tab Aturan &amp; Keterangan
                      </TableCell>
                    ) : (
                      <>
                        <TableCell className="text-right tabular-nums">
                          {p.priceMonthly === null ? <span className="text-muted-foreground">Gratis</span> : formatRupiah(p.priceMonthly)}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {p.priceYearly === null ? <span className="text-muted-foreground">Gratis</span> : formatRupiah(p.priceYearly)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{limitLabel(p.limits.members)}</TableCell>
                        <TableCell className="text-right tabular-nums">{limitLabel(p.limits.users)}</TableCell>
                        <TableCell className="text-right tabular-nums">{limitLabel(p.limits.savingTypes)}</TableCell>
                        <TableCell className="text-right tabular-nums">{limitLabel(p.limits.loanTypes)}</TableCell>
                      </>
                    )}
                    <TableCell className="text-center">
                      <Badge variant={p.isPublic ? "default" : "secondary"}>{p.isPublic ? "Publik" : "Tersembunyi"}</Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" onClick={() => setEditing(p)}>
                        <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        Ubah
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
      {editing && <PackageDialog key={editing.code} pkg={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
