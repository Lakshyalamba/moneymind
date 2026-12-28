# Engineering baseline

## Reported measurements from the audit

Audited commit `302e4f3b156a9641a6184563298150c318f651c3`. Local Node 26.5.0. These are historical audit measurements.

| Check | Reported result |
|---|---|
| Backend tests | 29 passed, 2 skipped, 0 failed. Database URL and Gemini configuration explicitly blanked. Cross-user isolation and webhook CRUD skipped. |
| Partial backend coverage | 38.72% lines, 66.91% branches, 36.46% functions for loaded modules, using the direct Node coverage runner. |
| Backend lint | 0 errors, 25 warnings. |
| Frontend lint | 0 errors, 9 warnings. |
| Merchant rules | 36 mappings passed. |
| Frontend compilation | Vite 4.5.14 transformed 758 modules. In-memory compilation with environment loading disabled and React plugin supplied inline. Calculator eval warning. |
| Backend build and startup | Skipped because of unsafe database mutation and startup seeding. |
| Repository | 8,499 tracked dependency-tree files. Stale generated Prisma client with three models versus eight in the source schema. |
| Production | Live release commands, deployment controls, database state, and production behavior unverified. |

The initial audit test attempt exposed automatic loading of the local backend environment. Two database tests failed on an undefined Prisma delegate before any database call. The safe rerun explicitly blanked configuration. See [AUDIT.md](AUDIT.md).

## Checks during engineering planning

The starting checkout was clean on local `main`, with HEAD equal to the audited commit and no intervening commits. Remote state was not refreshed. This documentation phase does not rerun tests, lint, builds, or coverage. The verification record in [PROGRESS.md](PROGRESS.md) covers the planning changes.
