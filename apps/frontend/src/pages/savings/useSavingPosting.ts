import { useEffect, useState } from "react";
import { ApiRequestError, apiFetch } from "@/api/client";
import { useAuth } from "@/stores/auth";

type Opening = { memberId: string; savingConfigId: string; initialDeposit: number; cashAtTeller: boolean };
type Movement = { amount: number; cashAtTeller: boolean; note?: string };
export type SavingPost = { accountLabel: string } & (
  | { kind: "open"; payload: Opening }
  | { kind: "deposit" | "withdraw"; accountId: string; payload: Movement }
);

type PendingPost = SavingPost & { key: string; tellerCashSessionId?: string };

function readSavingPost(scope: string): PendingPost | null {
  const value = localStorage.getItem(scope);
  return value ? JSON.parse(value) as PendingPost : null;
}

async function withPostingLock<T>(scope: string, work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw new Error("Peramban ini belum mendukung penguncian transaksi antartab.");
  return navigator.locks.request(scope, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error("Transaksi simpanan sedang diproses di tab lain.");
    return work();
  });
}

function sendSavingPost<T>(post: PendingPost) {
  const path = post.kind === "open" ? "/savings" : `/savings/${encodeURIComponent(post.accountId)}/${post.kind}`;
  return apiFetch<T>(path, {
    method: "POST",
    headers: { "Idempotency-Key": post.key },
    body: JSON.stringify({ ...post.payload, tellerCashSessionId: post.tellerCashSessionId })
  });
}

export function wasRejected(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError && [400, 404, 409, 422].includes(error.status);
}

export function useSavingPosting() {
  const user = useAuth(state => state.user);
  const scope = `nexkop.savings.pending.${user?.tenantId}.${user?.id}`;
  const [pending, setPending] = useState<PendingPost | null>(() => {
    try { return readSavingPost(scope); } catch { return null; }
  });

  useEffect(() => {
    function sync() {
      try { setPending(readSavingPost(scope)); } catch { setPending(null); }
    }
    function onStorage(event: StorageEvent) {
      if (event.key === scope || event.key === null) sync();
    }
    sync();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [scope]);

  async function clearPending() {
    await withPostingLock(scope, async () => {
      if (pending && readSavingPost(scope)?.key === pending.key) localStorage.removeItem(scope);
      setPending(readSavingPost(scope));
    });
  }

  async function retry<T>(post: PendingPost): Promise<T> {
    return withPostingLock(scope, async () => {
      const current = readSavingPost(scope);
      if (!current || current.key !== post.key) {
        setPending(current);
        throw new Error("Permintaan ini sudah ditangani. Periksa riwayat transaksi.");
      }
      return sendSavingPost<T>(current);
    });
  }

  async function submit<T>(post: SavingPost): Promise<T> {
    if (!user?.tenantId) throw new Error("Transaksi belum bisa dikirim. Coba lagi.");
    return withPostingLock(scope, async () => {
      const previous = readSavingPost(scope);
      if (previous) {
        setPending(previous);
        throw new Error("Selesaikan transaksi sebelumnya terlebih dahulu.");
      }

      const params = post.kind === "open" ? "" : `?savingId=${encodeURIComponent(post.accountId)}`;
      const session = post.payload.cashAtTeller
        ? await apiFetch<{ id: string }>(`/savings/teller-session${params}`)
        : undefined;
      const prepared = { ...post, key: crypto.randomUUID(), tellerCashSessionId: session?.id };
      localStorage.setItem(scope, JSON.stringify(prepared));
      try {
        const result = await sendSavingPost<T>(prepared);
        localStorage.removeItem(scope);
        return result;
      } catch (error) {
        if (wasRejected(error)) localStorage.removeItem(scope);
        else {
          setPending(prepared);
          throw new Error("Status transaksi belum diketahui. Periksa dan pulihkan transaksi sebelum melanjutkan.");
        }
        throw error;
      }
    });
  }

  return { pending, submit, retry, clearPending };
}
