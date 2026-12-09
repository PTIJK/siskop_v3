import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { REJECTION_REASONS, type RegistrationApplicationDetail, type RejectionReason } from "@siskop/types";
import { apiPost } from "@/api/client";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { FormError } from "@/components/shared/FormError";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { approveDescription, rejectionProblem, shownProblem } from "./decision";

/** Setujui and Tolak, offered only while the application is waiting. */
export function RegistrationDecision({ detail }: { detail: RegistrationApplicationDetail }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"approve" | "reject" | null>(null);
  const [reason, setReason] = useState<RejectionReason | "">("");
  const [note, setNote] = useState("");
  const [attempted, setAttempted] = useState(false);

  if (detail.status !== "PENDING") return null;
  const name = detail.cooperative.name;

  async function decide(action: "approve" | "reject", body: object) {
    setBusy(true);
    try {
      await apiPost(`/platform/registrations/${encodeURIComponent(detail.id)}/${action}`, body);
      setDialog(null);
      toast({ title: action === "approve" ? "Pendaftaran disetujui" : "Pendaftaran ditolak", description: name });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Keputusan belum tersimpan",
        description: error instanceof Error ? error.message : "Coba lagi."
      });
    } finally {
      // Refresh either way: a 409 means someone else already decided.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["platform", "registrations"] }),
        queryClient.invalidateQueries({ queryKey: ["platform", "tenants"] })
      ]);
      setBusy(false);
    }
  }

  function submitRejection(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (!rejectionProblem(reason, note))void decide("reject", { reason, ...(note.trim() ? { note: note.trim() } : {}) });
  }

  return (
    <div className="flex flex-wrap gap-3">
      <Button disabled={busy} onClick={() => setDialog("approve")}>
        <Check aria-hidden="true" /> {busy && dialog !== "reject" ? "Memproses..." : "Setujui"}
      </Button>
      <Button variant="outline" disabled={busy} onClick={() => setDialog("reject")}>
        <X aria-hidden="true" /> Tolak
      </Button>

      <ConfirmDialog
        open={dialog === "approve"}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Setujui pendaftaran?"
        description={approveDescription(name, detail.package.code)}
        confirmLabel="Setujui pendaftaran"
        isLoading={busy}
        onConfirm={() => decide("approve", {})}
      />

      <Dialog open={dialog === "reject"} onOpenChange={(open) => !open && !busy && setDialog(null)}>
        <DialogContent>
          <form onSubmit={submitRejection} className="space-y-4" noValidate>
            <DialogHeader>
              <DialogTitle>Tolak pendaftaran?</DialogTitle>
              <DialogDescription>
                Koperasi dan akun pengurus {name} dihapus permanen. Alasan dikirim ke email pengurus, dan mereka boleh
                mendaftar lagi. Keputusan tidak bisa diubah.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="reject-reason">Alasan penolakan</Label>
              <NativeSelect id="reject-reason" value={reason} disabled={busy}
                onChange={(event) => setReason(event.target.value as RejectionReason | "")}>
                <option value="" disabled>Pilih alasan</option>
                {Object.entries(REJECTION_REASONS).map(([code, label]) => (
                  <option key={code} value={code}>{label}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-2">
              <Label htmlFor="reject-note">Catatan {reason === "LAINNYA" ? "(wajib)" : "(opsional)"}</Label>
              <Textarea id="reject-note" rows={3} maxLength={500} value={note} disabled={busy}
                onChange={(event) => setNote(event.target.value)} />
            </div>
            <FormError error={shownProblem(attempted, reason, note)} />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setDialog(null)}>Batal</Button>
              <Button type="submit" variant="destructive" disabled={busy}>
                {busy ? "Memproses..." : "Tolak pendaftaran"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
