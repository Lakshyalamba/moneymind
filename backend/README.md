# Backend lifecycle

Use Node and npm from the [dependency guide](../docs/engineering/DEPENDENCIES.md). Run backend commands from `backend/`. For a clean install use `PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci`, then explicitly run `npm run build`.

| Command | Purpose |
|---|---|
| `npm run build` | Generate Prisma Client. This JavaScript backend has no compilation step. |
| `npm run prisma:generate` | Generate the client explicitly after schema changes. |
| `npm run prisma:validate` | Validate the schema without connecting to PostgreSQL. |
| `npm start` | Load runtime configuration and start Express. Provide a database with the expected schema for database-backed requests. |
| `npm run dev` | Start the watched local application with the same bootstrap. |
| `npm run db:migrate -- --name <name>` | Develop migrations on an explicitly verified disposable local PostgreSQL database. Review the schema changes and abort any reset prompt. Automatic seeding is disabled. |
| `npm run db:migrate:deploy` | Release entry point. Exits before database access until production adoption and release prerequisites are separately verified and approved. |
| `npm run db:seed` | Create an optional synthetic demo account on a dedicated local database, subject to the guards below. |

Prisma 5 reads dotenv independently of the app. The offline wrapper supplies a fixed loopback placeholder in its child environment, so an existing dotenv value cannot become the datasource URL for build or schema validation. The wrapper allows only generate and validate. Generation requires locally available Prisma engines for the configured targets. For isolated verification use a scratch copy containing source and installed dependencies, with no dotenv files or production environment variables. Generated clients and dependencies are ignored by Git.

On normal startup and local development the app loads `backend/.env` with process environment values taking precedence, including empty values. Set `MONEYMIND_SKIP_ENV_FILE=1` in the process environment to bypass app dotenv loading. The test runner sets that flag and `NODE_ENV=test`, blanks provider credentials, and ignores runtime `DATABASE_URL`. Database suites skip by default. To run them, explicitly supply `MONEYMIND_TEST_DATABASE_URL` for a verified disposable PostgreSQL instance provisioned with the expected schema. Those suites delete and recreate synthetic test records. Keep this setting out of normal runtime configuration.

Run `npm run test:coverage` for source coverage, or use `python3 scripts/migration-rehearsal.py --disposable --coverage` for database and HTTP coverage using disposable fixtures. See the [CI gates](../docs/engineering/CI_QUALITY_GATES.md) for scope.

## Authentication setup

Generate a fresh per-environment key with `openssl rand -hex 32` and provide it privately as `AUTH_ACCESS_TOKEN_KEY`. Production processes fail to start without a valid 64-digit hexadecimal key. Configure the key and provision the session migration before exercise of sign-in. Legacy browser tokens require reauthentication. The Vite development proxy and the production HTTPS reverse proxy must expose the API under the SPA origin. See [authentication and sessions](../docs/engineering/AUTHENTICATION.md) for expiry, refresh conflicts, rollback, and Google Cloud callback configuration. Apply the additive Google OAuth transaction migration only through the approved migration process before enabling Google credentials.

## Demo seed

Provision a dedicated local database and restricted login both named `moneymind_demo`. Grant that role access only to the demo database and its application tables. Use a direct local PostgreSQL instance with synthetic data. A loopback tunnel or port forward to another database does not qualify. The program validates the dedicated connection configuration. The operator remains responsible for verifying what service is listening on that port.

Pass all settings explicitly in the invoking process environment. The seed does not load the app dotenv file.

- Set `NODE_ENV` to `development` or `test`, leave `CI` unset, and set `MONEYMIND_ALLOW_DEMO_SEED=1` for this invocation.
- Supply `MONEYMIND_DEMO_DATABASE_URL` with the `postgresql:` scheme, literal `127.0.0.1`, explicit port, dedicated login and database, and no query or fragment. Supply the connection credential through your local secret mechanism.
- Supply `MONEYMIND_DEMO_PASSWORD` of at least 12 characters for the synthetic login.
- Run `npm run db:seed` after the disposable database has the expected schema. The command creates `demo@moneymind.invalid` and its sample records in one transaction. An existing account is left intact. The old delete-and-recreate behavior was removed. Use a fresh disposable database if you need a fresh fixture.

## Webhook delivery

Provision the separate WEBHOOK_ENCRYPTION_KEY via secret management before production startup. Enable outbound connectivity only after reviewing the [webhook security and egress requirements](../docs/engineering/WEBHOOK_SECURITY.md). Rotation reissues a v2 secret and clears the owner’s legacy plaintext. Legacy delivery remains quarantined until then.

## Release and rollback

P0.1B adds the Prisma baseline and a disposable rehearsal for fresh deployment, adoption, drift detection, privileges and restore. For a fresh local schema use reviewed baseline migration SQL through Prisma Migrate on a verified disposable database, following the [migration guide](../docs/engineering/DATABASE_MIGRATIONS.md). The rehearsal command provisions its own isolated databases and removes them afterward.

Production approval requires verification of the actual schema, history, backups and release privileges. Keep runtime credentials separate from migration credentials. Roll back to an application artifact compatible with the deployed schema and safe startup contract. See the [backup and restore guide](../docs/engineering/DATABASE_BACKUP_RESTORE.md).

See the [financial transaction API and currency contract](../docs/engineering/FINANCIAL_CORE.md) for accepted amount strings, date ranges, and unavailable legacy posting paths.

## Optional statement PDF extraction

Create a Python virtual environment outside the checkout and install `statement-worker/requirements.txt` with `python -m pip install --require-hashes --only-binary=:all: -r statement-worker/requirements.txt`. Set `MONEYMIND_STATEMENT_PYTHON` to the absolute path of that environment's interpreter before starting the backend or running the complete database and browser rehearsals. CSV and JSON review do not depend on Python. Run `npm run benchmark:statements` with the interpreter set to measure the version-controlled synthetic fixtures. See the [extraction contract](../docs/engineering/STATEMENT_EXTRACTION.md) and the [benchmark](../docs/engineering/EXTRACTION_BENCHMARK.md).
