import { afterEach, expect, it, vi } from "vitest";
import { sendResendEmail, type EmailPayload } from "../src/modules/onboarding/resend.js";

afterEach(() => vi.unstubAllGlobals());

it("routes replies to the support inbox while keeping the notification recipient and verified sender", async () => {
  const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ id: "email-qa" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const payload: EmailPayload = {
    from: "NexCoop <notifications@example.test>", to: ["pengurus@example.test"],
    subject: "Faktur INV-001", html: "<p>Faktur</p>", text: "Faktur", tags: []
  };
  expect(await sendResendEmail(payload, "invoice/qa-1", "qa-key")).toBe("email-qa");
  const init = fetchMock.mock.calls[0]![1]!;
  expect(JSON.parse(String(init.body))).toEqual({ ...payload, reply_to: "Info@inovasijayakarsa.id" });
  expect(init.headers).toMatchObject({ "Idempotency-Key": "invoice/qa-1" });
});
