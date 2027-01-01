# Hosted portfolio runtime

This profile is for invited reviewers using synthetic financial data on a dedicated Neon project. The public entry point is https://moneymind-personalfinance.netlify.app/. Netlify serves the SPA and proxies both API aliases to one Render web service. Repository builds and pushes do not deploy. The rollout and every hosted database operation require separate owner approval.

The API still runs in production mode with host-only Secure cookies, CSRF proofs, owner-scoped queries and PostgreSQL quotas. Copilot uses the existing labelled Controlled provider and a 20-second maximum request budget. It makes no Gemini calls. Public registration, Google sign-in, the legacy advisor API, PDF uploads, outbound webhooks and background workers are unavailable. Manual recurrence, CSV/JSON review and confirmation, forecasts and read-only simulation remain available. Share the generated sign-in privately with a reviewer. Keep the demo limited to synthetic data and retire access when review ends.

## Current deployment

The restricted synthetic portfolio went live on January 1, 2027 at 04:29 UTC. The original site returned HTTP 200 and Netlify confirmed that deploy `6b36a1c9cf1c2bc7a7ecc4b7` is the active production deploy with automatic builds stopped. The deploy retains its original `deploy-preview` context in Netlify metadata. The owner signed in on the production origin and confirmed the upgraded dashboard and expected synthetic balance of INR 86,041.49. [Live portfolio](https://moneymind-personalfinance.netlify.app/) · [Published Netlify deploy](https://app.netlify.com/projects/moneymind-personalfinance/deploys/6b36a1c9cf1c2bc7a7ecc4b7)

The deployed source is `acfd51969dcf0e26d93676db9764f58a5f3c0950`. The reviewed Render deploy `dep-dcra6tcipgvc73dqsc40` uses `ghcr.io/lakshyalamba/moneymind-portfolio@sha256:45e70d983e1818115e9b5da34a95bc1349f6aa6f1017645d6977ca9ad9494424`. GitHub reports both PRs #12 and #11 merged at `b485ccbcd745f25ed66c6b385fe6be6f3b3794e2`, which has the same source tree as the deployed revision. [PR #12](https://github.com/Lakshyalamba/moneymind/pull/12) · [PR #11](https://github.com/Lakshyalamba/moneymind/pull/11) · [Render deploy](https://dashboard.render.com/web/srv-dcr89nv40ujc73ejmo60/deploys/dep-dcra6tcipgvc73dqsc40)

### Hosted acceptance results

| Scope | Verified result |
| --- | --- |
| D4 database | All ten Prisma migrations applied to the dedicated Neon portfolio database. Restricted grants, pooled TLS, synthetic restore and eight denied runtime operations were verified. |
| D6 hosted draft | Two synthetic owners remained isolated across accounts, transactions, statement imports, Copilot and session context. CSV confirmation and replay produced one posting. Controlled Copilot, the seven-day forecast and a read-only Digital Twin scenario passed. The API blocked signup, Google OAuth, legacy advisor, PDF extraction and webhooks. |
| D6.1 corrected draft | Signed ingress, unsigned direct backend denial, forged-header rejection, secure host-only cookies, CSRF, refresh rotation, sign-out and `no-store` passed. Both login aliases shared the Wi-Fi client's quota. In the same window, the cellular hotspot request passed the quota check and reached CSRF validation. Render logs matched all three request IDs. |
| D7 live origin | Both `/api/health/ready` and `/api/v1/health/ready` returned HTTP 200 with `no-store` and reported PostgreSQL and the quota store available. The owner confirmed successful sign-in and the original reviewer’s balance. |

### Rollback

With owner approval, open [Netlify deploy `6b32420fe4d6fcdf3271f39b`](https://app.netlify.com/projects/moneymind-personalfinance/deploys/6b32420fe4d6fcdf3271f39b) and choose **Options → Publish deploy** to restore the previous frontend. Keep builds stopped. Verify the production pointer and public HTTPS against that deployment's baseline.

If a backend rollback is needed and separately approved, confirm schema compatibility and that Render can still pull the private image. Restore `ghcr.io/lakshyalamba/moneymind-portfolio@sha256:e06501293e8fc32988f50aa8d78984cbdc2d45448188fd8df20a9ca206188da8` with its matching proxy and origin settings. Verify both readiness aliases against the restored configuration. Preserve Neon data and grants during either rollback.

### Commercial production limitations

Access is invite-only and uses synthetic data. Controlled Copilot makes zero live Gemini calls. Public signup, Google sign-in, the legacy advisor API, public PDF uploads, background workers and outbound webhooks remain disabled. Free-tier cold starts and usage limits remain operating constraints. Commercial release remains blocked on historical credential incident closure and the remaining release gates for hosted isolation, database adoption and grants, backup and restore, monitoring and TLS. [Release checklist](RELEASE_CHECKLIST.md) · [Credential incident](CREDENTIAL_INCIDENT.md)

## 1. Build and verify the release

From a clean reviewed checkout, run the following on a trusted machine. Pin the actual accepted Git revision when publishing. The Linux amd64 image uses digest-pinned Alpine bases, explicitly versioned OS updates, the checked-in npm lockfiles, Node 22.23.1, npm 10.9.8 and hash-pinned pypdf. It assembles the runtime through the existing release manifest verifier. Docker inputs exclude dotenv files, generated dependencies and Git metadata.

```sh
docker build --platform linux/amd64 \
  --build-arg SOURCE_DATE_EPOCH="$(git log -1 --format=%ct)" \
  --build-arg SOURCE_REVISION="$(git rev-parse HEAD)" \
  -t moneymind-portfolio:reviewed .
```

The default command is `node --no-experimental-sqlite src/bootstrap.js` in `/app/backend`. The verified SPA is in `/app/frontend/dist`. Run an unfiltered vulnerability and secret scan against the built image before approving registry publication. Publish only the reviewed digest to an owner-approved registry. Rebuild and re-review if an exact pinned Alpine package has rotated off the public repository. The build and start commands have no migration or seed step. [Independent container review](HOSTED_PORTFOLIO_ACCEPTANCE.md)

## 2. Verify and initialize the fresh Neon database

In **Neon Console → project → Branches**, verify the owner-created project is dedicated to the portfolio and uses PostgreSQL 16 or 18. In an approved admin `psql` session, create normal non-elevated LOGIN roles `release_owner` and `app_runtime` with separately generated random passwords. Roles created with SQL avoid the elevated role assigned to console-created database roles. The schema owner owns a new empty database named `moneymind_portfolio`. Give the runtime no role memberships or privileges in any other database. Use the **Connect** dialog to verify the direct endpoint of the intended branch. Keep admin and schema-owner credentials in the operator secret store. Never paste a connection string into a ticket, deploy log or command argument. [Neon role behavior](https://neon.com/docs/reference/compatibility#roles-and-permissions)

After approval, connect as the project database administrator with libpq `sslmode=verify-full` to the verified direct endpoint. The interactive password prompts keep passwords out of shell arguments and SQL history. Execute `CREATE DATABASE` outside a transaction.

```sql
CREATE ROLE release_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE app_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
\password release_owner
\password app_runtime
-- PostgreSQL 16+ requires the creating administrator to be able to SET ROLE to the owner.
GRANT release_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
CREATE DATABASE moneymind_portfolio OWNER release_owner;
```

Connect as `release_owner` to the newly created database using the same verified direct endpoint. Run the following statement there as owner before applying the schema. Confirm that runtimes and reviewer traffic are still off. Ensure the project has no unrelated user databases that grant `app_runtime` access via `PUBLIC`. Cluster-level access that Neon grants to shared read-only system catalogs belongs to the managed service.

```sql
REVOKE CONNECT, TEMPORARY ON DATABASE moneymind_portfolio FROM PUBLIC;
```

Use the locked backend install and run the following from the repository root **only after the owner approves this exact fresh endpoint**. Inject `MONEYMIND_PORTFOLIO_SCHEMA_URL` from the secret manager. Its DSN must use the direct Neon DNS host, `release_owner`, database `moneymind_portfolio` and the Prisma TLS options `sslmode=require&sslaccept=strict`. Replace `APPROVED_DIRECT_HOST` with the verified plain hostname.

```sh
PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci --prefix backend
npm run build --prefix backend
node backend/scripts/portfolio-schema.mjs --apply-fresh-portfolio APPROVED_DIRECT_HOST
```

The operator script validates the direct endpoint, database name and owner, PostgreSQL major version, empty public catalog and restricted runtime role before it invokes locked Prisma `migrate deploy`, `migrate status` and `migrate diff --exit-code`. Apply once with no API traffic and one operator. A failed or partial bootstrap requires investigation before proceeding. `npm run db:migrate:deploy` still refuses execution. No production migration, pushing schema state, or resolving history is part of this procedure.

In a private local libpq service profile named `moneymind-portfolio-owner`, set the same direct host, port 5432, database, schema-owner login, `sslmode=verify-full` and the system trust root (for libpq 16 supply the CA bundle path as `sslrootcert`). Use the approved password manager or interactive `psql -W`. Neon can terminate TLS at its proxy, so client verification is the evidence for the external connection. [Neon TLS](https://neon.com/docs/connect/connect-securely)

```sh
PGSERVICE=moneymind-portfolio-owner psql -X -v ON_ERROR_STOP=1 \
  -f deploy/portfolio/runtime-grants.sql
```

Prove the API login has quota and ledger access and cannot create table objects, access migration history, update immutable ledger evidence, read or create webhook subscriptions, insert users, change their login credentials, or update jobs. Verify that updating a profile display name still succeeds. Match the owner and runtime connections to the same branch before continuing.

## 3. Export and load synthetic data

Run the disposable demo exporter on a local regular-user machine with Node, the generated Prisma client and PostgreSQL 16 or 18 server tools on PATH. Choose a new private directory **outside the repository**. It creates its own socket-only cluster, generates one fictional owner and fresh sign-in, and exports only its own seed data. The export excludes migration history and queued deliveries. Save the login in the owner’s password manager and send it privately.

```sh
SEED_DIR=/absolute/private/path/moneymind-portfolio-seed
python3 backend/scripts/demo.py --disposable --export-seed "$SEED_DIR"
(cd "$SEED_DIR" && sha256sum --check synthetic-seed.sha256)
PGSERVICE=moneymind-portfolio-owner psql -X -v ON_ERROR_STOP=1 --single-transaction \
  -f deploy/portfolio/seed-preflight.sql -f "$SEED_DIR/synthetic-seed.sql"
```

Use `shasum -a 256 -c` on macOS if `sha256sum` is unavailable. Run the restore only on the separately approved, schema-ready, empty portfolio database. Use a `psql` version at least as recent as the exporting `pg_dump`. Keep the exported SQL and `access.json` private. The preflight checks the database, schema owner, ten migration rows and empty application tables. It locks the owner table until the seed transaction ends. The verification workflow starts from INR 86,674.00. Confirming the sample statement once brings it to INR 86,041.49. Regenerate the seed shortly before the rehearsal so forecasts use recent synthetic history. CSV evidence is staged in PostgreSQL. Without a hosted worker, expiry hides stale batches from active review but does not automatically delete the stored evidence. Document a retention window and approve manual cleanup in the demo database before opening uploads.

## 4. Configure Render and preserve the Netlify URL

In **Render → New → Web Service → Existing Image**, select the reviewed image digest and **Free** instance. If reusing an isolated image-backed service, use **Settings → Build → Source**. Use a region close to the Neon project. Keep the registry private if supported by the selected plan, and leave the deploy hook unused. Leave the Docker Command and pre-deploy fields empty. Set **Settings → Health Check Path** to `/api/health/live`. For each rehearsal, check `/api/health/ready` through the signed Netlify draft for the database and quota store. Both paths also exist below `/api/v1/health/`.

| Render runtime setting | Value |
|---|---|
| `NODE_ENV`, `PORT`, `MONEYMIND_SKIP_ENV_FILE`, `MONEYMIND_HOSTED_PORTFOLIO` | `production`, `10000`, `1`, `1` |
| `FRONTEND_URL`, `BACKEND_URL` | `https://moneymind-personalfinance.netlify.app` with no trailing slash. For a temporary test origin use an exact approved HTTPS origin. Remove it before promotion. |
| `DATABASE_URL` | Fresh pooled Neon DSN for `app_runtime` and `moneymind_portfolio`. Use port 5432 and exactly `sslmode=require&sslaccept=strict`, with the image’s system CA trust. Verify the pooled hostname belongs to the same branch as the approved direct endpoint. |
| `AUTH_ACCESS_TOKEN_KEY`, `WEBHOOK_ENCRYPTION_KEY` | Two different generated 32-byte hex secrets stored in Render **Environment**. |
| `MONEYMIND_STATEMENT_PYTHON` | `/opt/moneymind/statement-venv/bin/python` is baked in for later validation. PDF stays disabled in this profile. |
| `MONEYMIND_PORTFOLIO_INGRESS_KEY` | Required for this image. Generate a separate 32-byte hex key and set the same value in the Render and Netlify runtime secret stores. |
| `MONEYMIND_TRUSTED_PROXY_CIDRS` | Leave unset. The portfolio profile rejects CIDR overrides. |
| External provider and worker settings | Leave `GEMINI_API_KEY`, `MONEYMIND_COPILOT_GEMINI_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MONEYMIND_COPILOT_PROVIDER`, `MONEYMIND_COPILOT_LIVE`, `MONEYMIND_EXTERNAL_CATEGORIZATION`, `MONEYMIND_WORKER_ENABLED` and `MONEYMIND_WORKER_WEBHOOKS` unset. The profile selects the controlled provider. |

The same-origin API now uses an authenticated Netlify Edge Function. For the exact manual build-free draft, separate Render release, verification and rollback sequence, follow [Hosted ingress and client quotas](HOSTED_PORTFOLIO_INGRESS.md). Keep builds stopped. The verified SPA files are copied into the publish directory, and Netlify bundles the Edge Function separately.

## 5. Hosted acceptance and rollback

- Verify the pinned image and release revision, both health aliases, deep links, HTTPS, CSP, and distinct REST versus SPA responses. Check that the proxy preserves cookie attributes, session context, request IDs, no-store headers and status. Verify entry CSRF, refresh and sign-out, rejected foreign origins, and stale or foreign session context denial.
- Use a second separately provisioned synthetic owner to check account, transaction, import and Copilot isolation. Check controlled answer evidence, a ready forecast, and a simulation that produces no posting. Stage, review and confirm the sample CSV. Replay the confirmation and require one posting and the exact balance. Verify disabled signup, Google OAuth, legacy advisor, webhooks and PDF endpoints over both aliases. The second reviewer account needs separately approved provisioning. The export includes one account.
- Record wake latency after 15 minutes idle and repeat a warm journey. Render Free provides 512 MB and shares 750 instance hours per workspace, with roughly a minute of possible wake time. The Edge Function sets a 38-second upstream deadline and Netlify imposes a 40-second response-header deadline. Browser session checks allow five seconds. A cold first attempt can fail. Test recovery without repeatedly sending mutations. Keep Copilot under the 20-second application budget and test response margins. Do not add keepalive traffic.
- Check **Neon → project → Usage** and Render resource metrics against the $0 budget. Neon Free has 100 CU-hours per project monthly. Even 0.25 CU continuously for 30 days uses 180 CU-hours. The existing five-second quota cleanup can keep Neon awake while Render is running. Keep database readiness off frequent probe loops, let the app sleep naturally and stop the rehearsal if budgets cannot hold. Treat memory and cold-start performance as hosted verification items. [Render Free](https://render.com/docs/free) · [Neon plans](https://neon.com/docs/introduction/plans)
- To roll back, republish the previous known Netlify deploy and redeploy the prior verified Render image digest only if it supports the current schema. Suspend admission and leave the dedicated database intact. Preserve evidence and investigate before attempting another rollout. Production migration and background-worker guards remain active.

The historical TiDB incident remains separate and unresolved. This runbook does not approve production release.
