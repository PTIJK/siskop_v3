import { useState } from "react";
import type { Saving, SavingTransaction } from "@siskop/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRupiahRinci, formatTanggalJamWib } from "@/lib/format";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { sendSavingPost, wasRejected, type useSavingPosting } from "./useSavingPosting";

type Posting = ReturnType<typeof useSavingPosting>;
type Recovered = { reference: string | null; date: string; balance: string | null; accountId: string };

export function SavingPostRecovery({ pending, clearPending }: { pending: NonNullable<Posting["pending"]>; clearPending: () => void }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Recovered | null>(null);
  const [error, setError] = useState("");
  const [rejected, setRejected] = useState(false);
  const amount = pending.kind === "open" ? pending.payload.initialDeposit : pending.payload.amount;

  async function recover() {
    if (busy) return;
    setBusy(true);
    setError("");
    setRejected(false);
    try {
      if (pending.kind === "open") {
        const saving = await sendSavingPost<Saving & { initialDepositReference: string | null }>(pending);
        setResult({ reference: saving.initialDepositReference, date: saving.createdAt, balance: saving.balance, accountId: saving.id });
      } else {
        const transaction = await sendSavingPost<SavingTransaction>(pending);
        setResult({ reference: transaction.reference ?? null, date: transaction.createdAt,
          balance: transaction.balanceAfter ?? null, accountId: transaction.savingId });
      }
      void client.invalidateQueries({ queryKey: ["savings"] });
      void client.invalidateQueries({ queryKey: ["dashboard"] });
      if (pending.payload.cashAtTeller) void client.invalidateQueries({ queryKey: ["teller-cash"] });
    } catch (err) {
      setRejected(wasRejected(err));
      setError(wasRejected(err) ? err.message : "Status transaksi masih belum diketahui. Coba pulihkan lagi.");
    } finally {
      setBusy(false);
    }
  }

  return <Card>
    <CardHeader><CardTitle>{result ? "Bukti transaksi" : "Ada transaksi yang belum dikonfirmasi"}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm">{pending.kind === "open" ? "Buka rekening" : pending.kind === "deposit" ? "Setoran" : "Penarikan"} · {formatRupiahRinci(amount)}</p>
      {result ? <>
        <dl className="space-y-2 text-sm">
          {result.reference && <div><dt>No. transaksi</dt><dd className="break-all font-mono font-semibold">{result.reference}</dd></div>}
          <div><dt>Waktu</dt><dd>{formatTanggalJamWib(result.date)}</dd></div>
          {result.balance !== null && <div><dt>Saldo setelah transaksi</dt><dd>{formatRupiahRinci(result.balance)}</dd></div>}
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button onClick={clearPending}>Selesai</Button>
          <Button asChild variant="outline"><Link to={`/savings/${result.accountId}`} onClick={clearPending}>Lihat rekening</Link></Button>
        </div>
      </> : <>
        <p className="text-sm text-muted-foreground">Coba kembali dengan permintaan yang sama. Jika sudah tercatat, bukti transaksi yang lama akan muncul.</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button loading={busy} onClick={() => void recover()}>Pulihkan transaksi</Button>
          {pending.kind !== "open" && <Button asChild variant="outline">
            <Link to={`/savings/${pending.accountId}#riwayat-simpanan`}>Periksa riwayat rekening</Link>
          </Button>}
          {rejected && <Button variant="outline" onClick={clearPending}>Saya sudah memeriksa dan ingin menutup permintaan</Button>}
        </div>
      </>}
    </CardContent>
  </Card>;
}
