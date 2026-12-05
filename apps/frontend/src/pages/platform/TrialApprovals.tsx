import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, apiPost } from "@/api/client";
import { Button } from "@/components/ui/button";

interface Trial {
  id: string;
  name: string;
  trialApprovedAt: string | null;
  ownerName?: string | null;
  ownerEmail?: string | null;
}
export function TrialApprovals() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trials = useQuery({ queryKey: ["platform-trials"], queryFn: () => apiFetch<Trial[]>("/platform/trials") });
  const pending = trials.data?.filter((trial) => !trial.trialApprovedAt) ?? [];
  async function approve(id: string) {
    setBusy(true); setError("");
    try { await apiPost("/platform/tenants/" + encodeURIComponent(id) + "/approve-trial", {}); await trials.refetch(); await queryClient.invalidateQueries({ queryKey: ["platform", "tenants"] }); }
    catch (err) { setError(err instanceof Error ? err.message : "Persetujuan gagal. Coba lagi."); }
    finally { setBusy(false); }
  }
  return <section className="space-y-3 rounded-lg border p-4" aria-label="Persetujuan trial">
    <h2 className="font-semibold">Pendaftaran trial</h2>
    {trials.isLoading && <p>Memuat pendaftaran…</p>}
    {trials.isError && <Button variant="outline" onClick={() => void trials.refetch()}>Muat ulang pendaftaran trial</Button>}
    {pending.map((trial) => <div key={trial.id} className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
      <div>
        <div className="font-medium">{trial.name}</div>
        {(trial.ownerName || trial.ownerEmail) && (
          <div className="text-xs text-muted-foreground">
            {[trial.ownerName, trial.ownerEmail].filter(Boolean).join(" · ")}
          </div>
        )}
      </div>
      <Button disabled={busy} onClick={() => void approve(trial.id)}>Setujui trial 3 hari</Button>
    </div>)}
    {trials.isSuccess && pending.length === 0 && <p className="text-sm text-muted-foreground">Tidak ada pengajuan yang menunggu persetujuan.</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}
