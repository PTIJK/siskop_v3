import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import { ApiRequestError, apiFetch } from "@/api/client";
import { sendSavingPost, useSavingPosting } from "./useSavingPosting";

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

afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

it("recovers the exact pending posting after reload and blocks a different posting until resolved", async () => {
  const data = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key)
  });
  vi.stubGlobal("crypto", { randomUUID: () => "original-key" });
  const request = vi.mocked(apiFetch);
  request.mockRejectedValueOnce(new DOMException("Timed out", "AbortError"));
  let posting!: ReturnType<typeof useSavingPosting>;
  let view!: ReactTestRenderer;
  function Page() { posting = useSavingPosting(); return null; }
  await act(async () => { view = create(<Page />); });
  const original = { kind: "withdraw" as const, accountId: "account-a", payload: { amount: 100_000, cashAtTeller: true } };
  await act(async () => { await expect(posting.submit(original)).rejects.toThrow("Status transaksi belum diketahui"); });
  const sent = request.mock.calls[0];
  expect(posting.pending?.key).toBe("original-key");

  await act(async () => view.unmount());
  await act(async () => { view = create(<Page />); });
  expect(posting.pending).toEqual({ ...original, key: "original-key" });
  await act(async () => {
    await expect(posting.submit({ ...original, accountId: "account-b" })).rejects.toThrow("Selesaikan transaksi sebelumnya");
  });
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce({ reference: "SV-20261210-001-1" });
  await expect(sendSavingPost(posting.pending!)).resolves.toEqual({ reference: "SV-20261210-001-1" });
  expect(request.mock.calls[1]).toEqual(sent);
  await act(async () => posting.clearPending());
  expect(data.size).toBe(0);

  request.mockRejectedValueOnce(new ApiRequestError("Saldo tidak mencukupi", "INSUFFICIENT_BALANCE", 422));
  await act(async () => { await expect(posting.submit(original)).rejects.toThrow("Saldo tidak mencukupi"); });
  expect(posting.pending).toBeNull();
  expect(data.size).toBe(0);
  await act(async () => view.unmount());
});
