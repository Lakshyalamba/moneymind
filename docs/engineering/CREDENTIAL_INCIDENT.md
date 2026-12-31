# Historical database credential incident

**Status: open and release-blocking.** Reviewed on 2026-12-28. No authorized evidence of revocation, rotation, or containment was available.

## Redacted evidence

The affected file is `backend/.env`. The credential category is PostgreSQL connection URLs carrying a database principal and password. External credential-bearing revisions appear at `18ba1fe`, `9df5ab0`, `ca39a96`, and `e630812`. These represent three distinct file versions. The last two share the same file content, so a diff-based Gitleaks result need not list both. The configured history scan exited 1 with six findings under the dotenv database rule, which also flags local or placeholder forms. A local inspection classified the external entries without validating the credentials.

Local `main`, `feat/moneymind-production-foundation`, and their cached `origin` refs contain the affected ancestry. There were no local tags. Remote-only refs, forks, cached PR diffs, clones, and archives were outside the inspection. The current source tree scan exited 0 and private dotenv files are excluded from the index. Default-pattern and targeted scans returned no additional credential categories. If present in provider inventory, separately review historical database direct and migration credentials, JWT signing keys, Google OAuth secrets, Gemini keys and webhook encryption keys. Scanner coverage and current-tree cleanliness do not establish revocation.

## Owner runbook

1. **Repository and database owners** use authorized hosting and secret-store inventory to identify the provider, environment, and affected principals. Record sanitized principal identifiers and the incident window in restricted incident tracking. Keep connection URLs out of tickets and chat.
2. **Database owner** revoke or rotate the exposed credentials through the provider. Coordinate a cutover when a principal is active. Issue least-privileged replacements and record when each old credential was disabled.
3. **Deployment owner** update authorized API, migration, and recovery secret stores as applicable. Keep migration and runtime identities separate. Restart or redeploy only under release authorization.
4. **Database and security owners** review authentication, network, and query audit logs from earliest exposure through revocation. Preserve evidence and follow applicable incident notification procedures.
5. **Database owner** review role grants, suspicious activity, exports, and schema or data changes. Review sessions and adjacent secrets if the affected principal could reach them.
6. **Deployment owner** verify healthy operation using the replacement identities with approved health and synthetic checks. Confirm through provider evidence that old credentials are disabled. Keep production migration execution blocked.
7. **Repository owner** decide whether coordinated history cleanup is needed after containment. Inventory branches, tags, forks, clones, archives, PR caches and integrations before seeking separate rewrite authorization.
8. **Security owner** sign off on containment with revocation evidence, updated secret-store inventory, log review outcome, and the status of any remaining copies. Keep the production release blocked until the repository owner confirms closure.
