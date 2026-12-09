import { findBillingContact } from "../../lib/payments/emails.js";
import { registrationUrl } from "./cookie.js";
import { escapeHtml, resendConfiguration, sendResendEmail } from "./resend.js";

export async function sendTrialAccessEmail(tenantId: string, endsAt: Date): Promise<void> {
  try {
    const config = resendConfiguration();
    if (!config) {
      console.warn("Trial approval email skipped: Resend is not configured", { tenantId });
      return;
    }
    const contact = await findBillingContact(tenantId);
    if (!contact) return;
    const url = registrationUrl(tenantId);
    const deadline = new Intl.DateTimeFormat("id-ID", {
      dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta"
    }).format(endsAt) + " WIB";
    await sendResendEmail({
      from: config.from, to: [contact.email], tags: [{ name: "category", value: "trial-approved" }], subject: "Trial NexCoop disetujui",
      text: "Trial koperasi Anda disetujui. Trial berakhir " + deadline + ".\nBuka workspace dengan akun pendaftar: " + url,
      html: '<p>Trial koperasi Anda disetujui.</p><p>Trial berakhir ' + escapeHtml(deadline) +
        '.</p><p><a href="' + escapeHtml(url) + '">Masuk ke workspace</a> dengan akun pendaftar.</p>'
    }, "trial-approved/" + tenantId, config.apiKey);
  } catch {
    console.warn("Trial approval email could not be delivered", { tenantId });
  }
}
