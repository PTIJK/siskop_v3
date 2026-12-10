import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiRequestError, apiFetch } from "@/api/client";
import { useSavingPosting } from "./useSavingPosting";

vi.mock("@/stores/auth", () => ({
  useAuth: (select: (state: { user: { id: string; tenantId: string } }) => unknown) =>
    select({ user: { id: "teller", tenantId: "cooperative" } })
}));
vi.mock("@/api/client", () => ({
  apiFetch: vi.fn(),
  ApiRequestError: class extends Error {
    constructor(message: string, public code: string, public status: number) { super(message); }
  }
}));

const storage = new Map<string, string>();
const held = new Set<string>();
const request = vi.mocked(apiFetch);
const original = { kind: "withdraw" as const, accountId: "account-a", accountLabel: "Anggota 001 · Sukarela",
  payload: { amount: 100_000, cashAtTeller: true } };

beforeEach(() => {
  storage.clear();
  held.clear();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  });
  vi.stubGlobal("navigator", { locks: {
    request: async (name: string, options: { ifAvailable: boolean }, callback: (lock: object | null) => Promise<unknown>) => {
      expect(options.ifAvailable).toBe(true);
      if (held.has(name)) return callback(null);
      held.add(name);
      try { return await callback({}); } finally { held.delete(name); }
    }
  } });
  vi.stubGlobal("crypto", { randomUUID: () => "original-key" });
});

afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

async function mountPosting() {
  let posting!: ReturnType<typeof useSavingPosting>;
  let view!: ReactTestRenderer;
  function Page() { posting = useSavingPosting(); return null; }
  await act(async () => { view = create(<Page />); });
  return { get posting() { return posting; }, unmount: async () => { await act(async () => view.unmount()); } };
}

it("recovers the original drawer and payload in a fresh tab after a lost response", async () => {
  request.mockResolvedValueOnce({ id: "drawer-a" });
  request.mockRejectedValueOnce(new DOMException("Timed out", "AbortError"));
  const first = await mountPosting();
  await act(async () => { await expect(first.posting.submit(original)).rejects.toThrow("Status transaksi belum diketahui"); });
  expect(request.mock.calls[0]?.[0]).toBe("/savings/teller-session?savingId=account-a");
  const sent = request.mock.calls[1];
  expect(sent?.[1]?.body).toBe(JSON.stringify({ ...original.payload, tellerCashSessionId: "drawer-a" }));
  await first.unmount();

  const second = await mountPosting();
  expect(second.posting.pending).toEqual({ ...original, key: "original-key", tellerCashSessionId: "drawer-a" });
  await act(async () => {
    await expect(second.posting.submit({ ...original, accountId: "account-b" })).rejects.toThrow("Selesaikan transaksi sebelumnya");
  });
  expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValueOnce({ reference: "SV-20261210-001-1" });
  await expect(second.posting.retry(second.posting.pending!)).resolves.toEqual({ reference: "SV-20261210-001-1" });
  expect(request.mock.calls[2]).toEqual(sent);
  await act(async () => { await second.posting.clearPending(); });
  expect(storage.size).toBe(0);

  request.mockResolvedValueOnce({ id: "drawer-b" });
  request.mockRejectedValueOnce(new ApiRequestError("Saldo tidak mencukupi", "INSUFFICIENT_BALANCE", 422));
  await act(async () => { await expect(second.posting.submit(original)).rejects.toThrow("Saldo tidak mencukupi"); });
  expect(storage.size).toBe(0);
  await second.unmount();
});

it("rejects a competing submission while another tab owns the lock, without queueing a new posting", async () => {
  const first = await mountPosting();
  const second = await mountPosting();
  let complete!: (value: { reference: string }) => void;
  request.mockResolvedValueOnce({ id: "drawer-a" });
  request.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const inFlight = first.posting.submit(original);
  await expect(second.posting.submit(original)).rejects.toThrow("diproses di tab lain");
  complete({ reference: "SV-20261210-001-1" });
  await expect(inFlight).resolves.toEqual({ reference: "SV-20261210-001-1" });
  expect(request).toHaveBeenCalledTimes(2);
  await first.unmount();
  await second.unmount();
});
