import { useRef, useState } from "react";
import { ApiRequestError, apiFetch } from "@/api/client";
import { useAuth } from "@/stores/auth";

type Opening = { memberId: string; savingConfigId: string; initialDeposit: number; cashAtTeller: boolean };
type Movement = { amount: number; cashAtTeller: boolean; note?: string };
export type SavingPost =
  | { kind: "open"; payload: Opening }
  | { kind: "deposit" | "withdraw"; accountId: string; payload: Movement };

type PendingPost = SavingPost & { key: string };
type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

function readSavingPost(storage: Storage, scope: string): PendingPost | null {
  const value = storage.getItem(scope);
  return value ? JSON.parse(value) as PendingPost : null;
}

export function sendSavingPost<T>(post: PendingPost) {
  const path = post.kind === "open" ? "/savings" : `/savings/${encodeURIComponent(post.accountId)}/${post.kind}`;
  return apiFetch<T>(path, {
    method: "POST",
    headers: { "Idempotency-Key": post.key },
    body: JSON.stringify(post.payload)
  });
}

export function wasRejected(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError && [400, 404, 409, 422].includes(error.status);
}

export function useSavingPosting() {
  const user = useAuth(state => state.user);
  const scope = `nexkop.savings.pending.${user?.tenantId}.${user?.id}`;
  const [pending, setPending] = useState<PendingPost | null>(() => {
    try { return readSavingPost(sessionStorage, scope); } catch { return null; }
  });
  const submitting = useRef(false);

  function clearPending() {
    sessionStorage.removeItem(scope);
    setPending(null);
  }

  async function submit<T>(post: SavingPost): Promise<T> {
    if (!user?.tenantId || submitting.current) throw new Error("Transaksi belum bisa dikirim. Coba lagi.");
    submitting.current = true;
    let prepared: PendingPost | undefined;
    try {
      const previous = readSavingPost(sessionStorage, scope);
      if (previous) {
        setPending(previous);
        throw new Error("Selesaikan transaksi sebelumnya terlebih dahulu.");
      }
      const next = { ...post, key: crypto.randomUUID() };
      sessionStorage.setItem(scope, JSON.stringify(next));
      prepared = next;
      const result = await sendSavingPost<T>(prepared);
      clearPending();
      return result;
    } catch (error) {
      if (prepared && wasRejected(error)) clearPending();
      else if (prepared) {
        setPending(prepared);
        throw new Error("Status transaksi belum diketahui. Periksa dan pulihkan transaksi sebelum melanjutkan.");
      }
      throw error;
    } finally {
      submitting.current = false;
    }
  }

  return { pending, submit, clearPending };
}
