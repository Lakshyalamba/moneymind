# Engineering progress

| Work | Status |
|---|---|
| Repository audit at 302e4f3 | Completed |
| Persistent instructions and engineering planning | Completed and verified |
| P0 Safe releases and security containment | Pending approval |
| P1 Financial correctness and reliable ingestion | Pending |
| P2 Production delivery and verification | Pending |
| P3 Read-only financial copilot | Pending |
| P4 Predictive financial intelligence | Pending |
| P5 Financial digital twin | Pending |
| P6 Premium frontend and product experience | Pending |
| P7 Production validation and portfolio release | Pending |

## Open findings and ownership

| Owner phase | Open work |
|---|---|
| P0.1 | Build/start schema mutation, startup seed, ignored migrations, safe adoption of existing schemas. |
| P0.2–P0.4 | Token purpose and revocation, CSRF, OAuth binding and account-linking rules, webhook destinations and secrets, stale generated Prisma client, tracked dependencies and unsafe test env loading. |
| P1 | Exact money/currency and date constraints, ledger and net-worth semantics, import/CSV validation and atomicity, recurrence races, schedule edge cases and statement reconciliation. |
| P2 | Durable webhook and notification delivery, monthly alert deduplication, request-triggered jobs, unbounded reads, shared limits, frontend and database test gaps, reproducible CI, observability and recovery. |
| P3–P5 | AI minimization, grounding, trace and evaluation gaps, forecast/anomaly validity, subscription inference and deterministic simulations. |
| P6–P7 | Calculator eval and SPA CSP must be resolved before release, along with accessibility, localization, documentation links and unsupported usage claims. Expedite policy/code remediation in an approved P0 security review if deployment requires it. |

[AUDIT.md](AUDIT.md) records severity and file evidence. These findings remain open because planning changes documentation only.

## Decisions, assumptions and blockers

Keep React/Vite, modular Express and PostgreSQL/Prisma. Use a shared client per process, an outbox and a PostgreSQL worker. Implement the first copilot as read-only and evidence-backed. Require evidence and explicit scope before MCP or approval-bound financial writes.

Planning started on the same clean commit as the audit. Hosting commands, topology and production schema are unverified. An authorized owner must establish those facts before an existing-database migration is scheduled. Decide the legacy currency and timezone policy before the financial backfill. Measure workload and set SLOs before performance and infrastructure choices. P0.1 implementation awaits user approval.

## Update process

After each phase, record date, commit or PR, completed scope, acceptance checks and exact results, skips, unresolved risks, architecture decisions, migration and rollback evidence, and the next gate. Keep historical measurements in [BASELINE.md](BASELINE.md). Mark a phase complete only after checking its acceptance criteria and recording any exceptions. Keep pending work and external release approval separate.

Verification passed at HEAD `302e4f3`. Git status showed exactly the seven requested untracked Markdown paths, with zero staged or tracked changes. `git diff --check` passed. Separate checks covered whitespace in the new files, relative document links, and all 24 roadmap subphases. No application checks were rerun.
