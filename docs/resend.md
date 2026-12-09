# NexKop email operations

The Hostinger API sends account setup, invitations, password reset, and billing email through Resend. Set `RESEND_API_KEY` and `RESEND_FROM_EMAIL` in the private backend runtime configuration. Use a sending key scoped to a verified domain. Keep the key out of builds, frontend configuration, and repository files.

Use Resend's delivery log to distinguish acceptance from inbox delivery. An account invitation email contains a 20-minute link. Accepting the invitation verifies the address and activates the membership after the recipient sets a password.

Automated tests use synthetic recipients and intercept email. Production release probes are read-only. The legacy SISKOP site is outside the deployment and email checks.

After payment activation, the registration outbox tracks provider acceptance independently of paid access. Retries use the same `registration-complete/<orderId>` idempotency key. Inspect the [read-only paid registration query](../infra/tenant-web/paid-registrations.sql) and Resend's `registration_id` tag before replaying a payment webhook. Replays can send email. The application marks unresolved sends for review after 23 hours to stay within Resend's idempotency window.
