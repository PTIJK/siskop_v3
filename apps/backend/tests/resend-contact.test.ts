import { afterEach, expect, it, vi } from "vitest";
import { resendConfiguration, sendResendEmail, type EmailPayload } from "../src/modules/onboarding/resend.js";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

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

it("sends staging notifications to their original recipient through the private relay, with a separate idempotency namespace", async () => {
  vi.stubEnv("SISKOP_HOSTING", "hostinger-staging");
  vi.stubEnv("PUBLIC_APP_URL", "https://nextcoop.tech");
  vi.stubEnv("STAGING_MAIL_TOKEN", "a".repeat(64));
  vi.stubEnv("RESEND_FROM_EMAIL", "NexCoop <noreply@example.test>");
  vi.stubEnv("RESEND_API_KEY", "");
  const config = resendConfiguration();
  expect(config?.apiKey).toBe("a".repeat(64));
  const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ id: "staging-email" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const payload: EmailPayload = { from: config!.from, to: ["pengurus@example.test"], subject: "Trial disetujui",
    html: "<p>Masuk ke workspace</p>", text: "Masuk ke workspace", tags: [] };
  await sendResendEmail(payload, "trial-approved/qa", config!.apiKey);
  expect(fetchMock).toHaveBeenCalledWith("http://staging-mail-relay:8082/emails", expect.objectContaining({
    headers: expect.objectContaining({ Authorization: "Bearer " + "a".repeat(64), "Idempotency-Key": "staging/trial-approved/qa" })
  }));
  expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toMatchObject({
    to: ["pengurus@example.test"], subject: "Trial disetujui", html: payload.html, text: payload.text, reply_to: "Info@inovasijayakarsa.id"
  });
});

it("does not enable staging mail from the production Resend key alone", () => {
  vi.stubEnv("SISKOP_HOSTING", "hostinger-staging");
  vi.stubEnv("PUBLIC_APP_URL", "https://nextcoop.tech");
  vi.stubEnv("STAGING_MAIL_TOKEN", "");
  vi.stubEnv("RESEND_FROM_EMAIL", "NexCoop <noreply@example.test>");
  vi.stubEnv("RESEND_API_KEY", "production-key-must-not-enable-staging");
  expect(resendConfiguration()).toBeNull();
});
