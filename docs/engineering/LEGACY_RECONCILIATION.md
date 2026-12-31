# Legacy transaction reconciliation

Migration 4 adds denomination, validated kind, normalized financial date, and the legacy marker. All pre-existing rows retain their IDs, owners, amounts, original type/date strings, notes, categories and timestamps. They start with unknown denomination. No country, profile preference, current currency, or timezone serves as historical evidence.

Use the owner-scoped review list and inspect the original statement or another authoritative record. Valid-shaped rows have a positive amount, supported type, valid date-only value and acceptable category and note. Safely normalizable rows can additionally normalize case or surrounding spaces in the original type while retaining its original text. Both groups require explicit currency confirmation. An ISO timestamp or other non-date-only value is ambiguous because its reporting calendar is unknown. An impossible calendar date, invalid type, nonpositive amount, or invalid category or note requires remediation. Reconciliation refuses JPY confirmation where existing fractional units would require rounding.

Currency confirmation sets only the typed fields, retains the stored original values and timestamps, and uses an owner-scoped conditional update. Repeating the same confirmation is idempotent. A different currency after confirmation returns a conflict. Date ambiguity and invalid amounts remain quarantined for separate evidence-backed remediation. This phase does not overwrite or delete legacy evidence. Review endpoints expose only the authenticated owner’s rows and reasons.

Exact summaries omit all unresolved rows. An unresolved row with an unknown financial date might fall in any requested period, so the completeness flag conservatively counts every unresolved row for that owner even when a date range is supplied. The known totals remain available by currency.

### R1 reporting consistency

The original type and date remain on the row for audit. Every authoritative calculation uses the validated kind and financial date after confirmation. In the regression, confirming the synthetic original type `" Expense "` in INR includes 40.00 in transaction, dashboard and advisor expenses, with 100.00 income and 60.00 net cash flow. Confirmation retry preserves IDs, original strings, timestamps and values without increasing report counts. See [canonical reporting](FINANCIAL_CORE.md#p11-r1-canonical-reporting-and-audit) for eligibility and compatibility.

## Rehearsal and rollback

The rehearsals start with byte-verified P0 migrations, representative P0 data, and separate runtime and release principals in a fresh socket-only cluster. The pre/post comparison projects the original columns to verify all original records and exact owner totals. A separate synthetic owner adds USD and JPY rows and an ambiguous timestamp before backup, so the restored snapshot verifies the new shape as well as all original evidence and previously exercised security records. Tests use synthetic owner confirmations only.

Migration 4 is additive, but old writers cannot satisfy its strict default. A rollout must quiesce older writers and verify a compatible artifact. Use a forward correction or checkpointed restore to a separate isolated database if rollback becomes necessary. Restore/replay planning must preserve any confirmations and transactions recorded after the checkpoint. No production migration release is approved.
