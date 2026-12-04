# SISKOP

SISKOP is a multi-tenant app for managing Indonesian cooperatives.

## Local setup

Use Node.js 22, pnpm 11.19.0, and Docker with Compose.

```sh
git clone https://github.com/PTIJK/siskop_v3.git
cd siskop_v3
pnpm install --frozen-lockfile
docker compose up -d postgres
cp -n apps/backend/.env.example apps/backend/.env
pnpm --filter @siskop/types build
pnpm --filter @siskop/backend db:migrate
pnpm dev
```

- Staff web app at [localhost:3000](http://localhost:3000).
- Member web app at [localhost:3002/anggota/login](http://localhost:3002/anggota/login).
- API health check at [localhost:3001/health](http://localhost:3001/health).
- PostgreSQL on host port `5433`.

For an existing local tenant, open `<slug>.localhost:3000` using its slug. See the [tenant guide](docs/tenant-domains.md#local-verification) for local login and registration checks.

## Where to work

For coding and QA while your laptop is off, use the [Codex Cloud setup](docs/cloud-development.md). It runs a disposable database and Firebase Auth emulator with synthetic accounts.

| Path | What it contains |
| --- | --- |
| `apps/backend` | Express API and Prisma schema |
| `apps/frontend` | Staff, platform, and onboarding web app |
| `apps/mobile` | Member web app |
| `packages/types` | Shared API and domain types |
| `infra` | Local tooling and deployment configuration |

## Deployment

Merging to `main` starts the release. The pipeline automatically applies pending Prisma migrations on Contabo before switching to the new API version. If your PR changes the database schema, include the migration files in the PR.

```text
┌────────────────────────────────────────┐
│ Buka PR ke main                        │
│ Tunggu GitHub CI lulus                 │
└────────────────────────────────────────┘
                    ↓
┌────────────────────────────────────────┐
│ Merge ke main                          │
│ Cloud Build mulai otomatis             │
└────────────────────────────────────────┘
                    ↓
┌────────────────────────────────────────┐
│ Rilis di Contabo                       │
│ Migrasi PostgreSQL dan ganti API       │
└────────────────────────────────────────┘
                    ↓
┌────────────────────────────────────────┐
│ Publikasi Firebase                     │
│ Tenant dan anggota, lalu situs pusat   │
└────────────────────────────────────────┘
                    ↓
┌────────────────────────────────────────┐
│ Cek rilis live                         │
│ Setelah build SUCCESS, cocokkan        │
│ Build ID dan uji fitur                 │
└────────────────────────────────────────┘
```

[Deployment guide](infra/firebase/CONTINUOUS-DEPLOYMENT.md) · [Archify SVG](docs/architecture/deployment-flow.svg) · [Interactive diagram](docs/architecture/deployment-flow.html)

## Checks before pushing

Run `pnpm hooks:install` once per clone. The pre-push hook checks affected workspaces. To check committed changes against `origin/main` without pushing, fetch `main` and run `pnpm prepush:check` from a clean working tree.

The hook starts a disposable PostgreSQL container for backend tests. Install Chrome for the PDF tests with `pnpm --filter @siskop/backend exec puppeteer browsers install chrome`. If you run backend tests directly, create and migrate a separate local `siskop_test` database first. The suite reads `apps/backend/.env.test` and clears fixture tables during tests.

Use `pnpm lint`, `pnpm typecheck`, and `pnpm build` for workspace-wide checks. GitHub Actions runs the backend and infrastructure tests on PRs. Frontend checks cover lint, types, and builds; UI behavior is verified manually.

VS Code users can open [siskop.code-workspace](siskop.code-workspace) for debug configurations.
