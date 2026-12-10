import { RupiahInput } from "@/components/ui/rupiah-input";
import { isPokokSavingType } from "@siskop/types";
import { useState } from "react";
import type { SavingTransaction } from "@siskop/types";
import { useParams, Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/api/client";
import { formatRupiah, formatTanggalPendek } from "@/lib/format";
import { usePermissions } from "@/hooks/usePermissions";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { PageLoading } from "@/components/shared/LoadingSpinner";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { SavingStatement } from "@/components/savings/SavingStatement";
import { ArrowDownCircle, ArrowUpCircle, AlertTriangle } from "lucide-react";
import { SavingPostRecovery } from "./SavingPostRecovery";
import { useSavingPosting } from "./useSavingPosting";

interface SavingDetail {
  id: string;
  member: { id: string; fullName: string; memberId: string };
  savingConfig: { name: string; type: string; rateType: string; rate: string };
  balance: string;
  isActive: boolean;
  createdAt: string;
}

type ActionType = "deposit" | "withdraw" | null;

export function SavingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = usePermissions();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [action, setAction] = useState<ActionType>(null);
  const [amount, setAmount] = useState("");
  const [cashAtTeller, setCashAtTeller] = useState(false);
  const [note, setNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { pending, submit, retry, clearPending } = useSavingPosting();

  const { data: saving, isPending } = useQuery({
    queryKey: ["savings", id],
    queryFn: () => apiFetch<SavingDetail>(`/savings/${id}`)
  });

  function resetTransaction() {
    setAction(null);
    setAmount("");
    setNote("");
    setCashAtTeller(false);
  }

  const handleTransaction = async () => {
    if (!id || !saving || !action || !amount || parseFloat(amount) <= 0) return;
    setIsSubmitting(true);
    try {
      const transaction = await submit<SavingTransaction>({
        kind: action,
        accountId: id,
        accountLabel: `${saving.member.fullName} · ${saving.member.memberId} · ${saving.savingConfig.name}`,
        payload: { amount: parseFloat(amount), note: note || undefined, cashAtTeller }
      });
      toast({ title: action === "deposit" ? "Setoran berhasil" : "Penarikan berhasil",
        description: transaction.reference ?? undefined });
      resetTransaction();
      await queryClient.invalidateQueries({ queryKey: ["savings", id] });
      if (cashAtTeller) void queryClient.invalidateQueries({ queryKey: ["teller-cash"] });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Terjadi kesalahan";
      toast({ title: "Gagal", description: message, variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isPending) return <PageLoading />;
  if (!saving) {
    return (
      <div className="space-y-5">
        <PageHeader title="Rekening simpanan" breadcrumb={[{ label: "Simpanan", href: "/savings" }, { label: "Rekening simpanan" }]} />
        <Card>
          <CardContent>
            <EmptyState title="Rekening tidak ditemukan" description="Tautannya mungkin sudah tidak berlaku, atau datanya sudah dihapus. Kembali ke daftar untuk memilih lagi." action={<Button asChild variant="outline"><Link to="/savings">Kembali ke daftar</Link></Button>} />
          </CardContent>
        </Card>
      </div>
    );
  }

  const isPOKOK = isPokokSavingType(saving.savingConfig.type);

  return (
    <div className="space-y-6">
      <PageHeader title={saving.savingConfig.name} breadcrumb={[{ label: "Simpanan", href: "/savings" }, { label: saving.savingConfig.name }]} />
      {pending && can("savings", "create") && (
        <SavingPostRecovery key={pending.key} pending={pending} retry={retry} clearPending={async () => { await clearPending(); resetTransaction(); }} />
      )}

      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-sm text-muted-foreground">
                {saving.member.fullName} — {saving.member.memberId}
              </p>
              <div className="mt-2 flex gap-2">
                <Badge variant="secondary">{saving.savingConfig.type}</Badge>
                <Badge variant="outline">
                  {saving.savingConfig.rateType} {saving.savingConfig.rate}%
                </Badge>
              </div>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-xs text-muted-foreground">Saldo</p>
              <p className="text-3xl font-bold text-primary">{formatRupiah(saving.balance)}</p>
              <p className="mt-1 text-xs text-muted-foreground">Sejak {formatTanggalPendek(saving.createdAt)}</p>
            </div>
          </div>

          {can("savings", "create") && !pending && (
            <div className="mt-5 flex gap-3">
              <Button variant="outline" onClick={() => { setCashAtTeller(false); setAction("deposit"); }}>
                <ArrowDownCircle className="mr-2 h-4 w-4 text-success" /> Setor
              </Button>
              <Button variant="outline" onClick={() => { setCashAtTeller(false); setAction("withdraw"); }}>
                <ArrowUpCircle className="mr-2 h-4 w-4 text-warning" /> Tarik
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <section id="riwayat-simpanan" aria-label="Riwayat simpanan">
        <SavingStatement savingId={saving.id} />
      </section>

      <Dialog open={!pending && !!action} onOpenChange={(o) => !o && setAction(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{action === "deposit" ? "Setor Dana" : "Tarik Dana"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {action === "withdraw" && isPOKOK && (
              <div className="flex items-start gap-2 rounded-md bg-warning/10 p-3 text-sm text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                Simpanan pokok tidak dapat ditarik jika ada pinjaman aktif.
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="transaction-amount">Nominal (Rp)</Label>
              <RupiahInput id="transaction-amount" placeholder="0" value={amount} onValueChange={setAmount} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={cashAtTeller} onChange={event => setCashAtTeller(event.target.checked)} />
              Tunai di kas teller
            </label>
            <div className="space-y-1.5">
              <Label>Catatan (opsional)</Label>
              <Textarea rows={2} placeholder="Keterangan transaksi" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)}>
              Batal
            </Button>
            <Button onClick={handleTransaction} disabled={isSubmitting || !amount}>
              {isSubmitting ? "Memproses..." : "Konfirmasi"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
