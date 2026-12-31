# CI quality gates

| Job | Gate |
| --- | --- |
| Backend | Clean lockfile install, offline Prisma generation and schema validation, application coverage with database-free tests, lint, merchant rules, production migration refusal and socket-only PostgreSQL 16 rehearsal with no skipped tests. |
| Frontend | Clean lockfile install, module tests and coverage, calculator-specific coverage, lint, production build, verified SPA headers, and revision-bound release bundle. |
| Dependency audit | Separate backend and frontend full-lockfile checks, including tooling. High or critical advisory findings fail the corresponding job. Moderate and low findings remain visible. Registry availability is required. |
| Secret scan | Checksum-pinned Gitleaks with the default rules and a targeted dotenv DSN rule scans the exported committed tree and all commits introduced by a pull request. Output is redacted. |
| CodeQL | Analyze JavaScript and TypeScript on public repos. Review SARIF in the job and fail on error-level results. The workflow uses read-only permissions and does not upload SARIF. |
| Dependabot | Check the two npm projects weekly and GitHub Actions monthly. |

Workflows run on pushes and pull requests targeting `main`. Manual dispatch also exercises the built SPA in Chrome and the disposable two-API system fixture. The uploaded thin release bundle expires after seven days. Hosted execution of these infrastructure changes awaits publication approval. Third-party action references are pinned to commit SHAs. Checkout leaves credentials out of local Git configuration. Package caching is limited to npm downloads. Workflows use the `.nvmrc` version and require no production database, provider credentials or user data. The PostgreSQL rehearsal starts its own SCRAM cluster on a private Unix socket, creates synthetic databases and cleans them up. A nonzero production migration command alone is insufficient, so CI also checks the refusal text.

## Coverage

Run `cd backend && npm run test:coverage` for the database-free backend suite. Run `cd backend && python3 scripts/migration-rehearsal.py --disposable --coverage` for coverage including real API and PostgreSQL tests. c8 uses V8 counters for every JavaScript file under `backend/src/`, including files with no execution. It excludes `src/tests/`, dependencies and generated Prisma output, standalone scripts and migrations. Spawned integration API processes forward the coverage directory and flush counters in a test-only worker on SIGTERM. The rehearsal fails when the runner reports any skipped cases. The text report and `coverage/coverage-summary.json` include lines, statements, branches and functions.

Run `cd frontend && npm run test:coverage` for built-in Node V8 coverage of loaded modules under `frontend/src/` ending in `.js`. Dependencies, test fixtures, unloaded modules and JSX/browser execution are outside that measurement. `npm run test:calculator` sets focused floors at 95% lines, 90% branches and 100% functions. No global percentage threshold is imposed. Some older backend test files still model business logic locally. Those tests do not turn the copied logic into application coverage. Notification threshold and deduplication checks now use the actual service and database. Convert the remaining copies to module or HTTP tests under the relevant domain phases.

## Secret scanner scope

Run a local full-history review with `gitleaks git --config .gitleaks.toml --log-opts=--all --redact=100 --no-banner .`. CI keeps the history check to newly introduced PR commits. A clean scan means scanner rules found no matches in those inputs. Investigate any finding in a restricted setting and record only redacted rule, path and commit identifiers. Credential rotation and any history rewrite require separate approval.

GitHub-hosted CodeQL, workflow execution and branch protection are verified on an approved pull request run. Use the pinned Linux CodeQL bundle when scanning in a local Linux container on Apple Silicon. `actionlint` validates workflow syntax locally. The local run reported a CSRF middleware error at `backend/src/index.js` where the analyzer did not recognize the custom guard mounted before both routers. Review that finding against the regression evidence before treating the gate as merge-ready. Review remaining warnings and verify job names and required checks before enabling a merge gate.

[Actionlint](https://github.com/rhysd/actionlint) · [Gitleaks](https://github.com/gitleaks/gitleaks) · [CodeQL CLI requirements](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/scan-from-the-command-line/set-up-codeql-cli) · [c8](https://github.com/bcoe/c8)
