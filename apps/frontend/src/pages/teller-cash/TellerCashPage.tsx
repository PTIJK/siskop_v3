import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TellerCashOverview, TellerCashSession } from "@siskop/types";
import { apiFetch, apiPost } from "@/api/client";
import { PageHeader } from "@/components/shared/PageHeader";
import { FormError } from "@/components/shared/FormError";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { RupiahInput } from "@/components/ui/rupiah-input";
import { useAccessibleUnits } from "@/hooks/useAccessibleUnits";
import { formatRupiahRinci, formatTanggalJamWib } from "@/lib/format";

export function TellerCashPage() {
  const units = useAccessibleUnits();
  const [selectedUnit, setSelectedUnit] = useState("");
  const available = units.data ?? [];
  const unitId = available.find(unit => unit.id === selectedUnit)?.id
    ?? available.find(unit => unit.isActive)?.id ?? "";
  const [amount, setAmount] = useState("");
  const queryClient = useQueryClient();
  const key = ["teller-cash", unitId] as const;
  const overview = useQuery({
    queryKey: key,
    queryFn: () => apiFetch<TellerCashOverview>(`/teller-cash?unitId=${encodeURIComponent(unitId)}`),
    enabled: Boolean(unitId)
  });
  const active = overview.data?.active;
  const currentUnit = available.find(unit => unit.id === unitId);
  const mutation = useMutation({
    mutationFn: () => active
      ? apiPost<TellerCashSession>(`/teller-cash/${active.id}/close`, { amount })
      : apiPost<TellerCashSession>("/teller-cash", { unitId, amount }),
    onSuccess: async () => {
      setAmount("");
      await queryClient.invalidateQueries({ queryKey: key });
    },
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
    }
  });

  return (
    <div className="space-y-5">
      <PageHeader title="Kas teller" description="Buka sesi per unit. Setoran, penarikan, dan angsuran yang ditandai tunai masuk ke saldo sesi." />
      <div className="max-w-md space-y-2">
        <Label htmlFor="teller-unit">Unit</Label>
        <NativeSelect
          id="teller-unit"
          value={unitId}
          disabled={units.isPending || mutation.isPending}
          onChange={event => {
            setSelectedUnit(event.target.value);
            setAmount("");
            mutation.reset();
          }}
        >
          {!unitId && <option value="">Pilih unit</option>}
          {available.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
        </NativeSelect>
      </div>
      {units.error && <FormError error={units.error.message} />}
      {overview.error && <FormError error={overview.error.message} />}
      {Boolean(unitId) && overview.isPending && <p role="status">Memuat sesi kas…</p>}
      {overview.data && (
        <>
          <Card className="max-w-md">
            <CardHeader><CardTitle>{active ? "Sesi terbuka" : "Buka sesi kas"}</CardTitle></CardHeader>
            <CardContent>
              {active && (
                <dl className="mb-4 space-y-1 text-sm">
                  <div className="flex justify-between gap-3"><dt>Dibuka</dt><dd>{formatTanggalJamWib(active.openedAt)}</dd></div>
                  <div className="flex justify-between gap-3"><dt>Saldo awal</dt><dd>{formatRupiahRinci(active.openingAmount)}</dd></div>
                  <div className="flex justify-between gap-3"><dt>Kas seharusnya</dt><dd className="font-semibold">{formatRupiahRinci(active.expectedAmount)}</dd></div>
                </dl>
              )}
              <form className="space-y-3" onSubmit={event => { event.preventDefault(); mutation.mutate(); }}>
                <Label htmlFor="teller-amount">{active ? "Uang fisik yang dihitung" : "Saldo awal tunai"}</Label>
                <RupiahInput id="teller-amount" value={amount} onValueChange={setAmount} maxIntegerDigits={13} disabled={mutation.isPending} />
                {mutation.error && <FormError error={mutation.error.message} />}
                <Button type="submit" disabled={amount === "" || mutation.isPending || (!active && !currentUnit?.isActive)}>
                  {active ? "Tutup sesi" : "Buka sesi"}
                </Button>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Riwayat penutupan</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {overview.data.history.length === 0 && <p className="text-sm text-muted-foreground">Belum ada sesi yang ditutup.</p>}
              {overview.data.history.map(session => (
                <div key={session.id} className="grid gap-1 border-b pb-3 text-sm sm:grid-cols-4">
                  <span>{formatTanggalJamWib(session.closedAt ?? session.openedAt)}</span>
                  <span>Kas seharusnya {formatRupiahRinci(session.expectedAmount)}</span>
                  <span>Fisik {formatRupiahRinci(session.countedAmount ?? "0")}</span>
                  <span>Selisih {formatRupiahRinci(session.variance ?? "0")}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
