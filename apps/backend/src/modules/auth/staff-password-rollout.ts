import { z } from "zod";
import { db } from "../../lib/db.js";
import { firebaseAuth } from "../onboarding/firebase.js";
import { escapeHtml, resendConfiguration, sendResendEmail } from "../onboarding/resend.js";
import { issueGoogleStaffTemporaryPassword, staffLocalPasswordEnabled, staffLocalTotpEnabled } from "./staff-password-activation.js";

const addresses = z.array(z.string().trim().email().max(254).transform(email => email.toLowerCase())).min(1).max(20);

async function verifiedRecipients(input: string[]) {
  const emails = addresses.parse(input);
  if (new Set(emails).size !== emails.length) throw new Error("Duplicate approved recipient");
  const entries = await db.accountIdentity.findMany({
    where: { isActive: true, user: { is: { isActive: true, isPlatformAdmin: false, authProvider: "google.com",
      email: { in: emails, mode: "insensitive" }, tenant: { isActive: true } } } },
    select: { id: true, firebaseUid: true, localEmail: true, localPasswordHash: true,
      localTemporaryPasswordExpiresAt: true, user: { select: { email: true } } }
  });
  if (entries.length !== emails.length) throw new Error("An approved recipient has no eligible Google staff account");
  const { users } = await firebaseAuth().getUsers(entries.map(entry => ({ uid: entry.firebaseUid })));
  return emails.map(email => {
    const entry = entries.find(item => item.user?.email.toLowerCase() === email);
    const identity = users.find(user => user.uid === entry?.firebaseUid);
    if (!entry?.user || (entry.localEmail !== null && entry.localEmail !== email) ||
        !identity?.emailVerified || identity.disabled || identity.email?.toLowerCase() !== email ||
        !identity.providerData.some(provider => provider.providerId === "google.com")) {
      throw new Error("An approved recipient did not pass mailbox verification");
    }
    const ready = entry.localPasswordHash === null ||
      (entry.localTemporaryPasswordExpiresAt !== null && entry.localTemporaryPasswordExpiresAt <= new Date());
    return { id: entry.id, uid: entry.firebaseUid, currentEmail: entry.user.email, email, ready };
  });
}

async function run() {
  const [operation, ...recipients] = process.argv.slice(2);
  if (operation !== "--dry-run" && operation !== "--send") throw new Error("Pass --dry-run or --send followed by approved addresses");
  if (process.env.NODE_ENV !== "production" || process.env.PUBLIC_APP_URL !== "https://nexkop.id" ||
      !staffLocalPasswordEnabled() || !staffLocalTotpEnabled() || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error("Local staff rollout requires the NexKop production runtime");
  }
  const roster = await verifiedRecipients(recipients);
  if (operation === "--dry-run") {
    console.log(JSON.stringify(roster.map(({ email, ready }) => ({ email, ready }))));
    return;
  }
  const config = resendConfiguration();
  if (!config) throw new Error("Resend is not configured");
  for (const entry of roster) {
    if (!entry.ready) {
      console.log(JSON.stringify({ email: entry.email, status: "skipped_existing_password" }));
      continue;
    }
    const { count } = await db.accountIdentity.updateMany({
      where: { id: entry.id, firebaseUid: entry.uid, isActive: true,
        user: { is: { email: entry.currentEmail, isActive: true, authProvider: "google.com", isPlatformAdmin: false, tenant: { isActive: true } } },
        OR: [{ localEmail: null }, { localEmail: entry.email }] },
      data: { localEmail: entry.email, localEmailVerifiedAt: new Date() }
    });
    if (count !== 1) throw new Error("Staff account changed since verification");
    const { password, expiresAt } = await issueGoogleStaffTemporaryPassword(entry.id);
    const loginUrl = new URL(config.loginUrl);
    loginUrl.searchParams.set("aktivasi", "staf");
    const text = `Buka ${loginUrl} dan masuk dengan email ini serta kata sandi awal.\n\n` +
      `Kata sandi awal: ${password}\n\nGanti kata sandi dalam 24 jam.`;
    await sendResendEmail({ from: config.from, to: [entry.email], subject: "Kata sandi awal staf NexKop", text,
      html: `<p><a href="${escapeHtml(loginUrl.href)}">Masuk ke NexKop</a></p><p>Kata sandi awal: <strong>${escapeHtml(password)}</strong></p><p>Ganti kata sandi dalam 24 jam.</p>`, tags: [{ name: "purpose", value: "staff-activation" }] },
    `staff-activation/${entry.id}/${expiresAt.getTime()}`, config.apiKey);
    console.log(JSON.stringify({ email: entry.email, status: "sent" }));
  }
}

void run().catch(() => {
  console.error("Staff rollout stopped. Check verified recipients, deployment configuration, and Resend delivery status before retrying.");
  process.exitCode = 1;
}).finally(() => db.$disconnect());
