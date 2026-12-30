# Initial Copilot evaluation

Synthetic fixtures use a fixed reporting date of 2025-04-26 and populate journal transfers, budgets, recurring schedules, savings goals, statement previews, unresolved rows, and exact amounts in INR, USD, EUR and JPY. Three development examples precede a separate 14-case holdout. The holdout is visible in the repository for reproducibility and does not measure blinded model reasoning.

| Controlled conversation | Verified result |
| --- | --- |
| How much did I spend this month? | INR 90.30 recorded expenses. |
| Compare this month's food spending with last month. | INR 80.29 and INR 40.00. Difference of INR 40.29 and 100.7250%. |
| Which transactions support this spending total? | INR 90.30 aggregate and source facts, including the INR 80.00 posting. The two lookups disclose separate snapshots. |
| How much money do I have across accounts? | INR 39.71 tracked. Unassigned activity is disclosed. The separate currency-owner fixture preserves JPY 0. |
| Can I afford INR 30.00? | INR 39.71 less the user-supplied price leaves INR 9.71 tracked. Other commitments and reserves are unknown. |
| Can I afford that purchase? | Ask for a price and currency. |

Run integration through `python3 backend/scripts/migration-rehearsal.py --disposable --coverage`. Unit tests cover tool validation, repeated and unknown actions, unknown evidence IDs, bounded retries and cancellation, the fake HTTP protocol, and quota refusal. Database tests use production services and synthetic owners. Controlled Chrome verifies evidence presentation, unavailable feedback, explicit retry and owner replacement.

The runner reports exact-match fixtures and labeled observations for tool counts, latency, provider decision counts, serialized context and decision bytes and abstentions. The controlled provider has no reported token consumption or cost. A fake Gemini transport validates the usage telemetry format. Live model quality, token usage, cost and latency are unverified.

P3.4 should extend the adversarial source-text and authorization corpus and verify model data-handling and consent. P3.5 should freeze a larger held-out dataset, predeclare numerical and isolation thresholds, and evaluate real model selection, abstention, latency and cost separately with approved synthetic workloads.

## Local results

All 17 synthetic question cases passed their expected facts and abstention rules. The isolated PostgreSQL 18.6 run used 17 financial tool calls and 33 controlled provider decisions, with two abstentions. Tool p95 was 6 ms and turn p95 was 7 ms. The same cases in the full concurrent suites measured 35 ms tool and 35 ms turn p95 on PostgreSQL 16.15, and 98 ms tool and 126 ms turn p95 on PostgreSQL 18.6. These durations reflect the respective local fixture runs. The maximum aggregate context per turn was 1,686 bytes and the maximum total decision size per turn was 520 bytes. No usage was reported by the controlled provider.

Two focused iterations corrected fixture expectations for a posting service's receipt wrapper and a stale browser assertion. The direct transaction evidence contract also gained optional dates for exact ID lookups. The final suite passed foreign transaction, account and statement reference checks and verified that the real UI withheld a delayed response after owner replacement.

## Independent reproduction

The three original development examples and all 14 labeled holdout scenarios passed their expected facts or abstentions. The 14 cases had been used in implementation verification and were visible during independent review. There was no blinded or frozen provider holdout. New focused checks used separate synthetic cases for historical balances, rank and direction, nested and encoded arguments, a reconciled EUR record, negative cash flow, a commit between reads, and transport-captured privacy.

The timing starts within the agent, immediately before the provider and tool loop, and ends at finalized output. The tool timer includes its admission hook and service work. The fixture supplies a no-op tool quota hook for those samples. Authentication, HTTP, browser rendering, setup and real inference are outside the timing. Three isolated PostgreSQL 18.6 reruns measured turn p95s of 15, 6 and 8 ms across 17 questions, with 17 tool calls, 33 controlled decisions, two expected abstentions and a maximum aggregate 1,686 context bytes and 520 decision bytes per turn. The original 7 ms observation is within that local range. Under the concurrent verification matrix, turn p95 was 49 ms on PostgreSQL 16.15 and 258 ms on 18.6. With 17 samples, nearest-rank p95 is the largest observed value. These observations establish no live latency, usage or cost.

The real HTTP fixture separately verified six calls per turn across two API processes, reaching exactly 36 owner tool charges before the next attempt returned 429. A timing probe used actual delays and the default settings, returning `TOOL_TIMEOUT` at 5.006 s and `COPILOT_TIMEOUT` at 30.002 s. Fake Gemini tests verified bounded JSON, retry, cancellation at the decision layer, invalid or unfinished generations, and provider-shaped usage fields. Each scoped answer used deterministic backend Decimal calculations, and the controlled provider was never billed.
