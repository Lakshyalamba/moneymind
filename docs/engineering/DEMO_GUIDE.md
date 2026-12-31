# Reproduce the synthetic portfolio demo

Use a source checkout with Node 22.23.1, npm 10.9.8, Python 3.10+ with venv and PostgreSQL 16 or 18 server tools (`initdb`, `pg_ctl`, `psql`). Run as a regular user on macOS or Linux with a writable `/tmp` and available loopback port. On macOS, put the selected PostgreSQL installation’s `bin` directory on `PATH`. On Linux, PostgreSQL packages often install tools under `/usr/lib/postgresql/<major>/bin`. The versioned evidence uses 16.15 and 18.6, with the complete clean-checkout demo run on 18.6.

From the repository root:

```sh
PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci --prefix backend
npm ci --prefix frontend
python3 -m venv .venv
.venv/bin/python -m pip install --require-hashes --only-binary=:all: -r backend/statement-worker/requirements.txt
npm run build --prefix backend
npm run build --prefix frontend
.venv/bin/python backend/scripts/demo.py --disposable
```

The runner performs the following lifecycle.

1. It creates an isolated temporary directory with a private Unix socket, a SCRAM-only PostgreSQL cluster and no TCP database listener. It generates isolated credentials and a disposable `portfolio` database.
2. It applies all ten migrations with Prisma `migrate deploy`, using the dedicated schema owner against the freshly created socket target. It verifies migration names and checksums before granting object-specific runtime access. The runner accepts no external datasource.
3. It loads 86 journal-backed synthetic transactions, two INR accounts, three recurring schedules, two budgets and two savings goals. The owner’s initial tracked total is INR 86,674.00. History is dated relative to today.
4. It starts the real Express backend on a private socket, enables the controlled Copilot, and proxies the production Vite SPA bundle and `/api` on `http://127.0.0.1:4189`. It applies the checked-in SPA headers for local verification. It ignores project dotenv settings and does not start the worker.
5. It prints a local sign-in file and a path to a synthetic bank CSV. Open the loopback URL, choose sign in, and copy the email and generated password from the mode-0600 file. Leave defaults in place. If the port is occupied, relaunch with `--port 4190`.

On the **Statement imports** screen, select **Daily spending**, choose the supplied CSV, and select the bank CSV extraction option. Review the original narration and exact INR 632.51 debit, select the row, save review and confirm. The tracked total becomes INR 86,041.49. Ask Copilot “Show my financial summary” for structured facts. The dashboard includes predictive intelligence. Open **Financial Digital Twin** for a 7-day comparison and add a manual purchase overlay.

Run the same workflow headlessly with `.venv/bin/python backend/scripts/demo.py --disposable --verify`. It checks the SPA fallback and CSP, both OpenAPI aliases, the browser login protocol, exact balances before confirmation and after extraction, review and confirmation, a stable one-posting receipt on retry, a Copilot answer with facts, a ready prediction and an assumption-only simulation.

Press Ctrl+C in the console to stop both web processes and the private cluster, and remove its temporary data and credentials. Verification mode cleans up automatically. Run installation and build commands again after checkout updates. The ignored project build outputs and your virtual environment are independent of the cluster lifecycle.

For feature development, the [backend lifecycle guide](../../backend/README.md) describes independent API startup. Run `npm run dev --prefix frontend` to start the Vite development server. Its default proxy forwards `/api` to port 3333. [Deployment and approval gates](RELEASE_CHECKLIST.md)
