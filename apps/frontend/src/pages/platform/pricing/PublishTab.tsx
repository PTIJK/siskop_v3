import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Rocket, RotateCcw } from "lucide-react";
import type { PricingDiff, PricingVersionSummary } from "@siskop/types";
import { apiFetch, apiPost } from "@/api/client";
import { useToast } from "@/hooks/use-toast";
import { formatTanggalIndonesia } from "@/lib/format";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { FormError } from "@/components/shared/FormError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { describeChange } from "./pricingAdmin";
import { errorMessage, usePricingDraft, useRefreshPricing } from "./pricingUi";

const SECTION_LABEL: Record<string, string> = {
  package: "Paket",
  feature: "Fitur",
  addon: "Add-on",
  support: "Dukungan",
  settings: "Aturan"
};

export function PublishTab() {
  const { toast } = useToast();
  const refresh = useRefreshPricing();
  const draft = usePricingDraft();
  const diff = useQuery({ queryKey: ["platform", "pricing", "diff"], queryFn: () => apiFetch<PricingDiff>("/platform/pricing/diff") });
  const versions = useQuery({ queryKey: ["platform", "pricing", "versions"], queryFn: () => apiFetch<PricingVersionSummary[]>("/platform/pricing/versions") });

  const [note, setNote] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [rollbackTo, setRollbackTo] = useState<number | null>(null);
  const [error, setError] = useState("");

  const changes = diff.data?.changes ?? [];
  const publishedVersion = draft.data?.publishedVersion ?? null;
  const noPublishedYet = publishedVersion === null;
  const nextVersion = (publishedVersion ?? 0) + 1;
  const canPublish = (changes.length > 0 || noPublishedYet) && !publishing;

  const doPublish = async () => {
    setError("");
    setPublishing(true);
    try {
      const res = await apiPost<{ version: number }>("/platform/pricing/publish", note.trim() === "" ? {} : { note: note.trim() });
      toast({ title: `Versi v${res.version} aktif`, description: "Koperasi yang sudah berlangganan tidak terpengaruh." });
      setNote("");
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPublishing(false);
    }
  };

  const doRollback = async () => {
    if (rollbackTo === null) return;
    setError("");
    try {
      const res = await apiPost<{ version: number }>("/platform/pricing/rollback", { version: rollbackTo });
      toast({ title: `Versi v${rollbackTo} dipulihkan sebagai v${res.version}` });
      setRollbackTo(null);
      await refresh();
    } catch (err) {
      setRollbackTo(null);
      setError(errorMessage(err));
    }
  };

  return (
    <div className="max-w-3xl space-y-5">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 pb-3">
          <div>
            <CardTitle className="text-base">
              {canPublish ? `Siap dipublikasikan sebagai v${nextVersion}` : `Versi aktif: v${publishedVersion}`}
            </CardTitle>
            <CardDescription>
              Hanya berlaku untuk pendaftaran &amp; langganan baru. Koperasi yang sudah berjalan tidak berubah.
            </CardDescription>
          </div>
          <Badge variant={changes.length > 0 ? "default" : "secondary"}>
            {changes.length > 0 ? `${changes.length} perubahan` : "Sudah sinkron"}
          </Badge>
        </CardHeader>

        <CardContent className="space-y-4 border-t pt-4">
          {diff.isPending ? (
            <p className="text-sm text-muted-foreground">Memuat perubahan...</p>
          ) : changes.length === 0 ? (
            <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>
                {noPublishedYet
                  ? "Katalog awal siap dipublikasikan."
                  : "Tidak ada perubahan baru di draf."}
              </span>
            </div>
          ) : (
            <ul className="divide-y rounded-lg border">
              {changes.map((c) => (
                <li key={`${c.section}-${c.key}`} className="flex items-start gap-2.5 px-3 py-2 text-sm">
                  <Badge variant="outline" className="mt-0.5 shrink-0 text-[10px]">
                    {SECTION_LABEL[c.section] ?? c.section}
                  </Badge>
                  <span>{describeChange(c)}</span>
                </li>
              ))}
            </ul>
          )}

          {canPublish && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Catatan singkat (opsional, mis. Update harga Starter)"
                className="flex-1"
              />
              <Button onClick={() => void doPublish()} disabled={!canPublish}>
                <Rocket className="mr-2 h-4 w-4" aria-hidden="true" />
                {publishing ? "Mempublikasikan..." : `Publikasikan v${nextVersion}`}
              </Button>
            </div>
          )}

          <FormError error={error} />
        </CardContent>
      </Card>

      {(versions.data ?? []).length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Riwayat Versi</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto border-t">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <TableHead>Versi</TableHead>
                    <TableHead>Tanggal</TableHead>
                    <TableHead className="w-[120px]" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(versions.data ?? []).map((v, i) => (
                    <TableRow key={v.version}>
                      <TableCell className="font-medium tabular-nums">
                        <div className="flex items-center gap-2">
                          <span>v{v.version}</span>
                          {i === 0 && <Badge>Aktif</Badge>}
                        </div>
                      </TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">
                        {formatTanggalIndonesia(v.publishedAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        {i > 0 && (
                          <Button variant="outline" size="sm" onClick={() => setRollbackTo(v.version)}>
                            <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Pulihkan
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={rollbackTo !== null}
        onOpenChange={(open) => !open && setRollbackTo(null)}
        title={`Pulihkan versi v${rollbackTo ?? ""}?`}
        description="Draf akan diganti dengan isi versi tersebut dan langsung aktif sebagai versi baru."
        confirmLabel="Pulihkan"
        variant="destructive"
        onConfirm={doRollback}
      />
    </div>
  );
}
