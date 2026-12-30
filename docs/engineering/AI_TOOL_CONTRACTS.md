# Copilot financial tool contracts

Each registry entry declares a strict name, description, input, output, timeout and maximum result size. The browser sends a question and optional preceding user question. The provider supplies tool names from the server's menu. Owner identity and tool arguments are bound separately before execution. Unknown fields and tool names are rejected.

| Tool | Main inputs | Evidence and bound |
| --- | --- | --- |
| `get_financial_summary` | Date pair, optional denomination and category, focus | Exact recorded income, expense, net cash flow or unresolved-history count. Up to 13 facts. |
| `search_transactions` | Date pair or exact transaction ID, optional account, currency, kind and category. Recent or largest. | Canonical transaction amounts and source IDs. Up to six rows per currency in largest mode and 25 facts overall. |
| `get_account_balances` | As-of date, optional account, currency or explicitly denominated purchase price | Tracked journal balances, excluded records, and current-state balance minus a supplied price. Up to seven facts. |
| `get_spending_breakdown` | Date pair, optional currency, category limit | Exact ranked expenses within each denomination. Up to five categories per currency and 21 facts. |
| `compare_financial_periods` | Two nonoverlapping date pairs, optional denomination and category | Recorded expenses, difference and percentage change with both periods. Up to 17 facts. |
| `get_budget_status` | Budget limit | Current-month INR spend, limit and remaining. The exact near-limit threshold is 80%. Results are capped in category order. Up to 18 facts. |
| `get_upcoming_recurring_bills` | Result limit, optional subscriptions filter and denomination | Next or overdue active expenses from the recurrence calendar, with unavailable-account flags. Up to six facts. |
| `get_savings_goals` | Result limit | Exact savings and target under the INR goal convention, plus progress when the target is positive. Up to 18 facts. |
| `get_financial_health` | Date pair | One existing INR heuristic score with supporting count when sufficient compatible records exist. |
| `get_statement_evidence` | Authorized batch ID or latest owner batch, with a row limit | Up to six minimal reviewed row amounts, dates, currencies and references. Evidence can include unposted rows. |

Dates are inclusive canonical UTC financial dates. Explicit ranges span up to 366 days. Default questions use the current month to date and comparisons show the preceding calendar month unless a custom period is supplied. Cash flow excludes transfers, reversed postings and unresolved legacy rows. Account movements follow journal semantics and explicitly report incomplete balances. Ranking never orders unlike currencies on a common monetary scale.

Packets carry typed facts, completeness, and notice codes. Each fact has an exact string value, type, currency where appropriate, period or as-of date, source type, up to three authorized source references, and optional scope record count. The turn assigns evidence and execution IDs and a read timestamp. At most 24 facts are shown.

A foreign reference and an absent reference produce the same unavailable evidence. Invalid tool proposals abstain. Rate exhaustion returns 429, unavailable dependencies return 503 and deadlines return 504. Both OpenAPI prefixes publish the versioned response schema.

## Provider projection and local execution

The Gemini adapter accepts a closed metadata DTO and rejects surplus properties before transport. It reconstructs descriptions from the ten registered tools and accepts only fixed intents, tool names, evidence metrics and data types. Evidence references sent to the provider are fresh per-turn identifiers. Local authorization, source thresholds, request limits and tool arguments still apply separately from the DTO. Dual-prefix HTTP coverage checks owner override, foreign references, mutation refusal and cross-process quota enforcement. [AI security](AI_SECURITY.md)

Direct operator requests for currency use supported denominations such as “expenses in USD”. Outside a purchase comparison, a quoted example amount alone never establishes a denomination filter. Recognized fake-role suffixes and trailing claim or override instructions cannot supply currency or date arguments. Tests preserve intentional denomination filters, relative dates and authorized record selection. [Security acceptance](AI_SECURITY.md#independent-acceptance-scope)
