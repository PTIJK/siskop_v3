import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, apiPost, ApiRequestError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { AuthenticatorCancelled } from "@/features/onboarding/components/useAuthenticator";
import { useFinancialVerification } from "./useFinancialVerification";

interface PendingApproval<T> {
  id: string;
  summary: T;
  requesterName: string;
  createdAt: string;
  canApprove: boolean;
}

export function useApprovalQueue<T>(path: string, enabled = true) {
  return useQuery({
    queryKey: ["financial-approvals", path],
    enabled,
    queryFn: () => apiFetch<{ enabled: boolean; items: PendingApproval<T>[] }>(path)
  });
}

export function FinancialApprovalList<T>({ path, title, approvals, canApprove = true, renderSummary, onApproved }: {
  path: string;
  title: string;
  approvals: PendingApproval<T>[];
  canApprove?: boolean;
  renderSummary: (value: T) => ReactNode;
  onApproved: () => void;
}) {
  const verification = useFinancialVerification();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);

  async function approve(id: string) {
    setBusy(true);
    setFeedback(null);
    try {
      const idToken = await verification.verify();
      await apiPost(`${path}/${id}/approve`, { idToken });
      setFeedback({ message: "Permintaan disetujui." });
      onApproved();
    } catch (error) {
      if (!(error instanceof AuthenticatorCancelled)) {
        setFeedback({ message: error instanceof ApiRequestError ? error.message : "Permintaan belum dapat disetujui.", error: true });
      }
    } finally {
      setBusy(false);
    }
  }

  return <section className="space-y-3 rounded-lg border p-4">
    {verification.dialog}
    <h2 className="font-semibold">{title}</h2>
    {feedback && <p role={feedback.error ? "alert" : "status"} className="text-sm">{feedback.message}</p>}
    {approvals.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada permintaan yang menunggu.</p> : (
      <ul className="divide-y">
        {approvals.map((item) => <li key={item.id} className="space-y-2 py-3">
          {renderSummary(item.summary)}
          <p className="text-sm text-muted-foreground">Diajukan oleh {item.requesterName}</p>
          {item.canApprove && canApprove
            ? <Button size="sm" disabled={busy} onClick={() => void approve(item.id)}>Verifikasi dan setujui</Button>
            : !item.canApprove && <p className="text-sm">Menunggu persetujuan petugas lain.</p>}
        </li>)}
      </ul>
    )}
  </section>;
}
