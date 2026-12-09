import { useState, type FormEvent } from "react";
import { apiPost, ApiRequestError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthenticatorCancelled } from "@/features/onboarding/components/useAuthenticator";
import { FinancialApprovalList, useApprovalQueue } from "@/features/financial-approval/FinancialApprovalList";
import { useFinancialVerification } from "@/features/financial-approval/useFinancialVerification";
import type { ReferralPartnerDetail } from "@siskop/types";

type Account = Pick<ReferralPartnerDetail, "bankName" | "bankAccountNo" | "bankAccountName">;
export type AccountChange = { before: Account; account: Account };

export function PayoutAccountApprovals({ partner, onSaved }: { partner: ReferralPartnerDetail; onSaved: () => void }) {
  const path = `/platform/partners/${partner.id}/payout-account-approvals`;
  const queue = useApprovalQueue<AccountChange>(path);
  const verification = useFinancialVerification();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);
  const fields = [
    { name: "bankName", label: "Nama bank" },
    { name: "bankAccountNo", label: "Nomor rekening" },
    { name: "bankAccountName", label: "Nama pemilik rekening" }
  ] as const;

  async function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const account = Object.fromEntries(fields.map(({ name }) => [name, String(data.get(name) ?? "").trim()]));
    setBusy(true);
    setFeedback(null);
    try {
      const idToken = await verification.verify();
      await apiPost(path, { account, idToken });
      setOpen(false);
      setFeedback({ message: "Permintaan rekening dikirim. Admin lain perlu menyetujuinya." });
      void queue.refetch();
    } catch (error) {
      if (!(error instanceof AuthenticatorCancelled))
        setFeedback({ message: error instanceof ApiRequestError ? error.message : "Permintaan belum dapat dikirim.", error: true });
    } finally {
      setBusy(false);
    }
  }

  if (queue.isError) return <p role="alert" className="text-sm">Daftar persetujuan rekening tidak dapat dimuat.</p>;
  if (!queue.data?.enabled) return null;
  return <div className="space-y-3">
    {verification.dialog}
    {feedback && <p role={feedback.error ? "alert" : "status"} className="text-sm">{feedback.message}</p>}
    <Button variant="outline" onClick={() => { setFeedback(null); setOpen(true); }}>Ajukan perubahan rekening</Button>
    <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ubah rekening pencairan</DialogTitle>
          <DialogDescription>Rekening baru berlaku setelah disetujui oleh admin platform lain.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={request}>
          {fields.map(({ name, label }) => <div key={name} className="space-y-1.5">
            <Label htmlFor={name}>{label}</Label>
            <Input id={name} name={name} defaultValue={partner[name]} required disabled={busy}
              inputMode={name === "bankAccountNo" ? "numeric" : undefined}
              pattern={name === "bankAccountNo" ? "[0-9]{5,25}" : undefined}
              maxLength={name === "bankAccountNo" ? 25 : 100} />
          </div>)}
          <Button type="submit" loading={busy}>Verifikasi dan ajukan</Button>
        </form>
      </DialogContent>
    </Dialog>
    <FinancialApprovalList path={path} title="Persetujuan rekening pencairan" approvals={queue.data.items}
      renderSummary={({ before, account }) => <>
        <p className="text-sm">Rekening saat ini · {before.bankName} · {before.bankAccountNo} · {before.bankAccountName}</p>
        <p className="text-sm font-medium">Rekening yang diajukan · {account.bankName} · {account.bankAccountNo} · {account.bankAccountName}</p>
      </>} onApproved={() => { void queue.refetch(); onSaved(); }} />
  </div>;
}
