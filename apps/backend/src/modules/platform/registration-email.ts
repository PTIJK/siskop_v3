import { REJECTION_REASONS, type RejectionReason } from "@siskop/types";
import { registrationUrl } from "../onboarding/cookie.js";
import { escapeHtml, resendConfiguration, sendResendEmail } from "../onboarding/resend.js";

interface Message {
  to: string;
  tenantName: string;
  category: string;
  idempotencyKey: string;
  subject: string;
  lines: string[];
  link: (origin: string) => { label: string; url: string };
}

/** Best effort: a decision is already committed, so a delivery problem is only logged. */
async function deliver(message: Message): Promise<void> {
  try {
    const config = resendConfiguration();
    if (!config) {
      console.warn("Registration decision email skipped: Resend is not configured", { category: message.category });
      return;
    }
    const link = message.link(new URL(config.loginUrl).origin);
    await sendResendEmail({
      from: config.from,
      to: [message.to],
      subject: message.subject,
      tags: [{ name: "category", value: message.category }],
      text: [...message.lines, "", `${link.label}: ${link.url}`].join("\n"),
      html: message.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("") +
        `<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>`
    }, message.idempotencyKey, config.apiKey);
  } catch (error) {
    console.warn("Registration decision email not sent", {
      category: message.category, reason: error instanceof Error ? error.message : "unknown"
    });
  }
}

/** For an approval that activates the workspace at once (zero-priced package). */
export function sendActivationEmail(tenantId: string, to: string, tenantName: string): Promise<void> {
  return deliver({
    to, tenantName, category: "registration-approved", idempotencyKey: `registration-approved/${tenantId}`,
    subject: "Pendaftaran NexKop disetujui",
    lines: [`Pendaftaran koperasi ${tenantName} disetujui. Workspace Anda sudah aktif.`],
    link: () => ({ label: "Masuk ke workspace dengan akun pendaftar", url: registrationUrl(tenantId) })
  });
}

export function sendRejectionEmail(
  applicationId: string, to: string, tenantName: string, reason: RejectionReason, note: string | null
): Promise<void> {
  return deliver({
    to, tenantName, category: "registration-rejected", idempotencyKey: `registration-rejected/${applicationId}`,
    subject: "Pendaftaran NexKop belum dapat disetujui",
    lines: [
      `Pendaftaran koperasi ${tenantName} belum dapat disetujui.`,
      `Alasan: ${REJECTION_REASONS[reason]}`,
      ...(note ? [`Catatan: ${note}`] : []),
      "Anda dapat mendaftar kembali setelah data diperbaiki."
    ],
    link: (origin) => ({ label: "Daftar kembali", url: new URL("/register", origin).href })
  });
}
