import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Calculator } from "lucide-react";
import type { PricingCatalog, PricingQuote, PricingSelection } from "@siskop/types";
import { apiPost } from "@/api/client";
import { formatRupiahRinci } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { limitLabel } from "./pricingAdmin";
import { errorMessage, LIMIT_FIELDS, usePricingDraft } from "./pricingUi";
import { SelectionEditor } from "./SelectionEditor";

function Simulator({ catalog }: { catalog: PricingCatalog }) {
  const [source, setSource] = useState<"draft" | "published">("draft");
  const [selection, setSelection] = useState<PricingSelection>({
    packageCode: catalog.packages[0]?.code ?? "",
    billingCycle: catalog.settings.enabledCycles[0] ?? "MONTHLY",
    featureKeys: [],
    addons: []
  });

  const body = { ...selection, source, featureKeys: selection.featureKeys ?? [] };
  const quote = useQuery({
    queryKey: ["platform", "pricing", "quote", body],
    queryFn: () => apiPost<PricingQuote>("/platform/pricing/quote", body),
    enabled: selection.packageCode !== "",
    retry: false
  });

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-start">
      <Card>
        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Simulasi Kombinasi Paket</CardTitle>
            <CardDescription>Uji skenario harga sebelum mempublikasikan draf.</CardDescription>
          </div>
          <Select value={source} onValueChange={(v) => setSource(v as "draft" | "published")}>
            <SelectTrigger controlSize="sm" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="draft">Sumber: Draf</SelectItem>
              <SelectItem value="published">Sumber: Versi aktif</SelectItem>
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent className="border-t pt-4">
          <SelectionEditor catalog={catalog} value={selection} onChange={setSelection} />
        </CardContent>
      </Card>

      <Card className="lg:sticky lg:top-6">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Calculator className="h-4 w-4 text-primary" aria-hidden="true" />
            Rincian Estimasi Tagihan
          </CardTitle>
          <CardDescription>
            Dihitung langsung oleh mesin harga dari {source === "draft" ? "draf saat ini" : "versi yang sedang berlaku"}.
          </CardDescription>
        </CardHeader>
        <CardContent className="border-t pt-4">
          {quote.isPending && <p className="text-sm text-muted-foreground">Menghitung...</p>}
          {quote.isError && <p className="text-sm text-destructive">{errorMessage(quote.error)}</p>}
          {quote.data && (
            <div className="space-y-4">
              <Table>
                <TableBody>
                  {quote.data.lines.map((l) => (
                    <TableRow key={`${l.kind}-${l.key}`}>
                      <TableCell className="py-2">
                        <Badge variant="outline" className="mr-2 text-[10px]">
                          {l.kind}
                        </Badge>
                        <span className="text-sm">{l.label}</span>
                      </TableCell>
                      <TableCell className="py-2 text-right tabular-nums">{formatRupiahRinci(l.amount)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell className="py-2 font-medium">Tagihan per siklus</TableCell>
                    <TableCell className="py-2 text-right font-medium tabular-nums">
                      {formatRupiahRinci(quote.data.amountPerCycle)}
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="py-2 text-muted-foreground">Dukungan tahunan</TableCell>
                    <TableCell className="py-2 text-right tabular-nums">
                      {formatRupiahRinci(quote.data.supportYearly)}
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="py-2 text-muted-foreground">Subtotal faktur pertama</TableCell>
                    <TableCell className="py-2 text-right tabular-nums">{formatRupiahRinci(quote.data.subtotal)}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="py-2 text-muted-foreground">
                      PPN {quote.data.taxRate === null ? "(belum diisi)" : `${Number(quote.data.taxRate) * 100}%`}
                    </TableCell>
                    <TableCell className="py-2 text-right tabular-nums">{formatRupiahRinci(quote.data.taxAmount)}</TableCell>
                  </TableRow>
                  <TableRow className="bg-muted/40">
                    <TableCell className="py-2.5 font-semibold">Total faktur pertama</TableCell>
                    <TableCell className="py-2.5 text-right text-base font-bold tabular-nums">
                      {formatRupiahRinci(quote.data.total)}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>

              <div className="flex flex-wrap gap-2 border-t pt-3">
                {LIMIT_FIELDS.map((f) => (
                  <Badge key={f.key} variant="secondary" className="font-normal">
                    {f.label}: <strong className="ml-1 tabular-nums">{limitLabel(quote.data.effectiveLimits[f.key])}</strong>
                  </Badge>
                ))}
                <Badge variant="outline" className="font-normal">
                  Fitur aktif: <strong className="ml-1 tabular-nums">{quote.data.effectiveFeatures.length}</strong>
                </Badge>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function SimulatorTab() {
  const { data, isPending, isError } = usePricingDraft();
  if (isPending) return <p className="text-sm text-muted-foreground">Memuat...</p>;
  if (isError) return <p className="text-sm text-destructive">Gagal memuat draf harga.</p>;
  // Re-keyed on the package list so a freshly loaded draft resets the initial selection.
  return <Simulator key={data.catalog.packages.map((p) => p.code).join()} catalog={data.catalog} />;
}
