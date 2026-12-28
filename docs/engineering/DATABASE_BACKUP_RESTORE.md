# Database backup, restore and rollback

The approved rehearsal archives a synthetic existing database after baseline adoption. It restores the archive into a separate empty database in the socket-only disposable cluster. Production backup permissions, target PostgreSQL versions, encryption, durability and recovery objectives still require authorized verification.

## Rehearsal

Run the disposable workflow in [Database migrations](DATABASE_MIGRATIONS.md). It invokes the PostgreSQL commands below with explicit private socket, database and owner role. Credentials are passed via a restricted subprocess environment and omitted from logs.

```bash
pg_dump -h "$SOCKET" -p 5432 -U release_owner -d existing -Fc -f "$ARCHIVE"
pg_restore -h "$SOCKET" -p 5432 -U release_owner -d restored \
  --exit-on-error --single-transaction "$ARCHIVE"
```

The final sample took **0.040 s** to dump and **0.030 s** to restore. Both commands exited 0. These timings are for 19 synthetic application rows on a local cluster. The restore matched all ordered record checksums, counts, exact totals and owner relationships. Prisma schema comparison returned 0, migration status returned 0, and the full migration metadata and application sequence positions matched the source. Cleanup stopped the cluster and discarded its archive.

## Preconditions for a live backup or recovery plan

- Obtain approval for the exact source and restore target, and give the backup process only the necessary read access. Use a compatible pg_dump version and verify destination server version, required roles, extensions, ownership and ACL expectations. A per-database archive does not include cluster-global roles or infrastructure configuration.
- Encrypt and restrict backup material. Record the archive identity, checksum, retention, consistent snapshot time and version. Treat the archive as sensitive and executable on restore, and restore only trusted archives into an approved, isolated destination.
- Rehearse recovery using representative volume, then verify migration history, constraints and indexes, sequence positions, tenant links, exact balances, and representative app behavior under the runtime role. Set recovery-point and recovery-time objectives from measured evidence. Assess point-in-time recovery separately.
- Prefer rolling back to an application artifact compatible with the current schema. Use a reviewed forward-fix migration for schema mistakes when feasible. If restoration is necessary, restore separately, verify and obtain cutover approval. Account for writes after the backup point and any external event or job state that must be reconciled. The rehearsal does not establish production recovery objectives.
