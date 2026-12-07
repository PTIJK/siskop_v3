# NexKop production deployment

A push to `main` starts [GitHub Actions](../../../.github/workflows/ci.yml). The `verify` job must pass before `deploy-hostinger-production` builds and publishes an immutable image. The production environment is restricted to `main`. Its Tailscale identity can reach only the Hostinger SSH port, and the dedicated SSH key can invoke only the deployment receiver.

The receiver checks GitHub's proof for the exact commit and attempt, takes a backup, applies pending Prisma migrations, and switches the web assets and API together. If its health checks fail, it restores the previous assets and image. Include forward-compatible migrations in database changes because rolling the app back does not undo a migration.

Check the completed GitHub job and compare its commit to `https://nexkop.id/release.json`. The release probes read pricing and confirm native NexKop login is enabled. They send no email. The old `siskop-main-deploy` Google Cloud Build trigger is disabled.

Keep production runtime settings and secrets on Hostinger. See [email operations](../../../docs/resend.md) for Resend.
