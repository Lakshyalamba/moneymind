# Local infrastructure readiness

P2.3–P2.5 build on the accepted P2.2 checkpoint `ba4fe6e8b0ec6a1a2ca2392c4418b5e6d119e201`. The accepted checkout already had shared quotas, owner-scoped exact financial reads, job leases, and disposable restore fixtures. The remaining gaps were mixed HTTP/worker load, dependency-aware readiness, sanitized correlation, a verified release artifact, and an application rollback drill. The local infrastructure branch records the independent review and the evidence required before publication.

## P2.3 system verification

Use pinned Node from `.nvmrc`, PostgreSQL tools on `PATH`, Chrome, and the hash-locked Python extractor. Run as an unprivileged OS user. Install dependencies from the lockfiles and build the backend and frontend before running the harnesses.

```sh
PRISMA_SKIP_POSTINSTALL_GENERATE=true npm --prefix backend ci
npm --prefix backend run build
npm --prefix frontend ci
npm --prefix frontend run build
node frontend/scripts/check-build.mjs
python3 -m venv /path/to/private/statement-env
/path/to/private/statement-env/bin/python -m pip install --require-hashes --only-binary=:all: -r backend/statement-worker/requirements.txt
MONEYMIND_STATEMENT_PYTHON=/path/to/private/statement-env/bin/python \
  python3 backend/scripts/system-readiness.py --disposable --browser --diagnostics
python3 backend/scripts/scalability-benchmark.py --disposable
```

The browser runners reuse the built SPA and exercise six controlled scenarios. The system fixture uses two actual API listeners and a separately started worker with bounded concurrency against socket-only PostgreSQL. It seeds 10,000 unassigned INR rows for one synthetic owner and exercises a second owner’s account, expense, transfer and import flows. The worker verifies 25 other eligible schedules progress alongside a heavily overdue schedule and an invalid one. A socket-only synthetic receiver verifies timestamped signatures and stable event and delivery identifiers across a transient 503 and retry. The existing transport and crash suites cover destination policy, lost acknowledgements, stale leases and lease expiration. No external identity, AI or webhook service is contacted.

Each HTTP wave reports success and unexpected status counts, nearest-rank p50/p95 and wall-clock throughput. The 2/4-concurrency waves use 24 reads apiece, and the 8-concurrency wave mixes 24 reads and four financial mutations. The separate 62-call quota wave checks rejection across both API processes. Samples report per-process RSS and observed database and queue high-water marks. The 100/1,000/10,000 service benchmark times direct calls and reports query work independently. The local tests have too few samples for p99 and do not establish hosted capacity. Reuse the accepted lock-timeout and browser retry regressions when changing admission, browser replay or the worker.

### Measured HTTP results

The original implementation run used Node 22.23.1 and disposable PostgreSQL 18.6 on Apple Silicon. Throughput is rounded to the nearest request per second.

| Wave | Requests | 2xx | 429 | Unexpected | p50 | p95 | Requests/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Two concurrent operations | 24 | 24 | 0 | 0 | 24.0 ms | 175.9 ms | 26 |
| Four concurrent operations | 24 | 24 | 0 | 0 | 19.2 ms | 610.7 ms | 16 |
| Eight mixed operations | 28 | 28 | 0 | 0 | 32.5 ms | 3,697.6 ms | 6 |
| Eight concurrent quota probes | 62 | 60 | 2 | 0 | 4.3 ms | 10.7 ms | 1,261 |

Peak sampled API and worker RSS were about 92, 92 and 82 MiB, respectively. The fixture saw 16 database connections and 30 pending jobs at peak. The mixed wave includes concurrent same-account writes and import confirmation, and its high tail is a capacity investigation item. A worker stop/restart took 4.442 s through a new recurring occurrence and the outstanding fixture invariants. Twenty-five other schedules posted once, the invalid one was terminal, and the heavily overdue one processed 18 occurrences. Two verified webhook deliveries each received a transient failure and one successful retry. At worker shutdown the queue held three eligible jobs, zero running and one terminal. The accepted lease and acknowledgement-loss tests separately establish stale acknowledgement fencing.

The fixture recorded one receipt for concurrent same-key confirmation, exact INR 94.27 balance after transfer, expense and import, exact INR 0.73 total expenses and INR 0.32 budget usage. The quota lock returned 503 after 760 ms and emitted the timeout category. Both APIs stayed live during a PostgreSQL stop and became ready again within 1.286 s of restart. They still served the same committed balance and released their database connections on shutdown.

The separate 10,000-row service-call p95 results were 3.20 ms for transaction list, 5.15 ms for exact summary and 43.07 ms for dashboard with 50 warm samples each. HTTP and service numbers reflect different workloads. Earlier fixture iterations exposed an incorrect expectation about the replay flag, a stale readiness listener signature, provisional worker startup timing and a disconnected test-only Prisma pool after database restart. Those harness issues were corrected and the final command passed.

### Independent latency investigation

The instrumented reproduction separated cursor reads, dashboard aggregates, import confirmations and ordinary posts. With eight concurrent operations on the original SQL, the mixed p95 was 3,565 ms. Twelve dashboard calls took 1,028–3,642 ms. Cursor reads peaked at 30 ms, confirmations at 42 ms, and posts at 11 ms. Correlated server and client durations were generally within 1 ms for the slow calls. Extraction had completed before the timed waves. The shared quota query peaked at 6.11 ms in SQL statistics. Wait sampling found API queries predominantly executing or runnable, plus occasional worker lock waits. Individual report aggregates took up to 816 ms. The evidence identifies dashboard SQL work and leaves exact CPU utilization and pool wait accounting unmeasured.

The original anti-join plan scanned the ledger's reversal index 260,520 times for 10,020 source rows and touched 280,807 shared buffers in a representative report. A left-join experiment improved the mixed p95 to 1,132.5 ms and still repeated ledger work. The accepted fix materializes just the owner's reversed transaction identities once per SQL statement. The final fixture confirmed a reversed posting had zero effect on the INR total while ordinary and recurring expenses remained counted. The final report plan touched 250 shared buffers, scanned each ledger relation once and executed in 3.137 ms. The opt-in diagnostics assert against repeated ledger rescans, with no wall-clock test threshold.

| Independent final wave | Requests | Successful | Expected 429 | p50 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Two concurrent reads | 24 | 24 | 0 | 17.1 ms | 29.2 ms |
| Four concurrent reads | 24 | 24 | 0 | 16.1 ms | 33.1 ms |
| Eight mixed operations | 28 | 28 | 0 | 24.3 ms | 42.1 ms |
| Eight concurrent quota checks | 62 | 60 | 2 | 4.3 ms | 12.3 ms |

A focus-only rerun during the concurrent verification matrix measured 169.3 ms mixed p95 and again scanned each ledger relation once. These are bounded Apple Silicon results on PostgreSQL 18.6. Database monitoring uses a separate connection to the private synthetic cluster. It logs wait classes, fixed query categories and timings, and omits SQL text and parameters. The fix preserves the existing repeatable-read reporting transaction and exact money arithmetic. Scaling behavior on hosted data remains an open release question.

## P2.4 probes, telemetry and CI

| Signal | Contract |
| --- | --- |
| `GET /api/health/live` | HTTP 200 when the process can answer. No database, AI, Python or webhook check. |
| `GET /api/health/ready` | HTTP 200 when PostgreSQL and the shared quota table are reachable and the runtime role has the required quota privileges. HTTP 503 during outage, quota degradation or drain. |
| `GET /api/health` | Preserves the database-only legacy response. Use `/ready` for routing protected traffic. |
| Worker | Separate opt-in process. Observe startup, attempt outcome by kind and state, queue size and oldest eligible age, recovery and settlement errors, database failures and drain completion. |

Both API prefixes support the probes. The quota readiness check is read-only. It checks object privileges and relation access with short database deadlines. Each probe shares in-flight work of its own type on the same API process. Operator probes do not spend application quota. Keep probe endpoints inside the load balancer or apply a separate probe/IP ceiling at the gateway. Poll every 10 s initially and use two failed readiness responses before removing an instance. API shutdown stops admission, drains in-flight work and releases the client with a 10 s deadline. Worker shutdown stops claims and closes the client within a 25 s deadline. A forcibly stopped job remains subject to lease recovery and fencing.

API logs emit a server-generated `X-Request-Id`, fixed operation/method, response status and latency. Status 0 indicates a disconnected request before response completion. Link incident traces by request ID. Use event, operation, status class, quota policy/outcome, extraction category and job kind/state as metric dimensions. Keep request IDs in logs only. Exclude request paths, query strings, owner identifiers, source content, tokens, DB URLs and signatures from the collector. Worker queue samples are per process on the same database. Take the maximum gauge or nominate a reporting replica. Sum attempt and recovery counters. Apply an explicit retention policy and restricted access to the log store.

GitHub Actions keeps lockfile installs, backend integration and coverage, frontend test/build, merchant checks, dependency audits, Gitleaks, and CodeQL. The frontend job verifies and uploads the checked bundle and checksum with read-only workflow permissions. Browser and mixed-load steps run via manual dispatch to avoid running a second integration matrix on each pull request. Verify the revision, artifact digest and build provenance at the promotion checkpoint. CI artifacts expire after seven days. This workflow does not deploy. Hosted execution of these changes requires publication approval.

### Proposed alerts and operator actions

| Trigger | Triage and safe action |
| --- | --- |
| Quota storage timeouts at least 5/min for 5 min | Inspect `quota_decision` by policy, database locks/pool occupancy, and readiness. Remove failing API instances from rotation if needed. Preserve fail-closed admission. |
| Eligible queue age over 120 s for 5 min while backlog grows | Inspect `worker_queue` and `worker_attempt` by job kind. Check worker activity and database latency. Recover a worker only after confirming dependencies and capacity. |
| 3 lease recoveries or reaps in 5 min | Correlate worker lifecycle and database errors. Investigate process restarts, timeouts and settlement errors. Preserve leases and verify financial receipts before intervening. |
| Any terminal webhook failure | Open an operator ticket. Verify receiver ownership and configuration from approved records. Pause suspected unsafe egress. Receiver cutover or redrive requires explicit approval and delivery-state reconciliation. |
| Database or quota readiness fails twice across all API instances | Page on-call. Compare database and quota states and inspect sanitized database diagnostics. Restore service only after a successful readiness probe and a protected synthetic read. |
| Unexpected HTTP 5xx exceeds 1% for 5 min with at least 100 requests | Inspect request IDs, operation buckets and recent releases. Rehearse a compatible artifact rollback before any production action. |
| Failed backup checksum, inventory, restore or reconciliation | Page data owner. Quarantine the backup. Keep the last verified restore point and prevent delivery from the restored database. Production restore needs separate approval. |

These thresholds are proposed. Local queue drain and HTTP measurements supply a starting comparison, but on-call ownership, retention and hosted thresholds require environment validation.

## P2.5 packaging and recovery

`backend/scripts/release-artifact.py` creates a deterministic, thin tar archive with a hash manifest for counted runtime inputs. Generate it from an identified reviewed checkout and a verified SPA build. It includes frontend assets, API and worker runtime source, lockfile, migration history, merchant rules and the Python extractor. Pull dependencies during artifact preparation from an approved cache or registry. Store an independent archive SHA-256 with reviewed release metadata. SHA-256 verifies integrity against an expected digest supplied through a trusted channel. Promotion checks the expected revision separately from the digest, validates each file hash, and extracts the allowlisted files into a fresh private release directory.

```sh
digest=$(python3 backend/scripts/release-artifact.py build /path/to/output/candidate.tar --revision REVIEWED_REVISION)
python3 backend/scripts/release-artifact.py promote /path/to/output/candidate.tar "$digest" /path/to/output/candidate \
  --revision REVIEWED_REVISION
cd /path/to/output/candidate/backend
PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci --omit=dev --no-audit
npm run build
npm start
```

Inject runtime credentials outside the artifact. Use an explicit HTTPS `FRONTEND_URL` for a locally rehearsed production-mode API and use the same-origin proxy for `/api`, `/api/v1` and the SPA. Apply the verified SPA header contract and history fallback at the static host. Bind API and PostgreSQL to private sockets with restricted directory permissions. Run the API, worker, PostgreSQL and extractor as least-privileged users. Keep releases read-only at runtime and separate writable sockets and database files. Provision PostgreSQL deliberately with a migration role distinct from the API and worker roles. The default API pool is 8. The local worker uses a separate pool of 4 and starts only with `MONEYMIND_WORKER_ENABLED=1`, a local-only restricted DSN in `MONEYMIND_WORKER_DATABASE_URL` and an explicit `npm run worker`. Disable webhook egress during restores. Use an absolute `MONEYMIND_STATEMENT_PYTHON` to the pinned venv. PDF extraction remains synchronous with two subprocess slots per API and a 4.5 s deadline. Hosted filesystem, process and egress controls still need verification.

The disposable migration drill checks fresh deployment, populated upgrades, drift and grants. It times a custom backup, verifies its SHA-256 and archive inventory, restores transactionally into an isolated database and reconciles financial totals, receipts, original records, account and recurrence evidence, OAuth/credentials, webhook ciphertext, outbox, leases and quotas. It replays committed receipts and recovers unfinished jobs with webhook delivery disabled. Use the optional `--release-backends CANDIDATE/backend PREVIOUS/backend` with promoted artifacts whose locked runtime dependencies and Prisma clients were built. The drill rechecks both manifests against the promoted files and confirms identical schema and migration inputs. The candidate creates a synthetic account and session. After the candidate migration replay leaves the P2.2 history intact, the previous P2.2 API reads the account and session on the same restored schema. This establishes the tested backward-compatible reads across an application version switch. The production migration and worker entrypoints remain blocked.

For a compatible rollback, pause admission and workers, preserve the database and queue, verify the current schema against the previous artifact, and switch application versions only after confirming financial receipts and security compatibility. For an incompatible change, prefer an approved forward fix. Approve escalation, snapshot restoration and potential data loss explicitly if restoration is required. Validate encryption key access, restricted roles, reconciled receipts and quarantine before resuming egress. See [backup and restore](DATABASE_BACKUP_RESTORE.md). Local timings measure the synthetic drill. Production RTO and RPO are unset pending backup cadence, retention, replication and recovery approval.

## P3 planning handoff

| Read-only tool candidate | Reuse |
| --- | --- |
| Financial summary and spending categories | Canonical transaction summaries and exact report aggregates in `transactions/transactionReports.js` and analytics queries |
| Transaction search | Owner-scoped cursor and filters in `transactions/transactionsService.js` |
| Account balances | As-of exact balance projection in `ledger/ledgerReads.js` |
| Budget utilization | `budgets/budgetsService.js` and dashboard budget utilization |
| Recurring obligations | Owner-scoped upcoming schedules and subscription totals in `recurrence/reads.js` |
| Financial health | Exact inputs and availability in `analytics/analyticsService.js` |
| Savings goals | Owner goal reads and goal-progress projection in goals and analytics |
| Statement evidence | Owner-scoped reviewed rows and receipts in `imports/importService.js` |
| Advisor context | Deterministic context aggregation and fallback in `ai/aiService.js` |

Bind the authenticated owner outside the model, apply shared quota and authorization on every tool call, and validate allowlisted typed inputs with requested reporting periods and evidence limits. Use exact denomination-aware outputs, stable evidence identifiers and completeness flags. Let the model select from bounded tools and render verified facts with explicit uncertainty. Treat all statement, merchant and transaction text as untrusted data. Minimize evidence sent to providers, enforce limits on tool calls and time, and verify referenced amounts before returning a response. Start with reproducible synthetic evaluations for numerical correctness, isolation, tool selection, injection, abstention, latency and cost. P3 implementation requires separate authorization.
