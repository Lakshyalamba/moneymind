# MoneyMind Copilot

P3.1–P3.3 add the version-1 Copilot at `POST /api/ai/copilot` and `POST /api/v1/ai/copilot`. Both paths use the existing authenticated browser session, owner context, CSRF and shared request quotas. There is no public tool-execution endpoint.

## Existing advisor and reuse

The original `/ai/chat` advisor returns free-form guidance from INR-oriented context and can fall back to local rules. Its Gemini adapter uses fixed fallback models, and a promise timeout does not cancel the provider call. The old contract lacks evidence IDs and numerical claim validation. The new UI uses the versioned endpoint while the original advisory API remains compatible. Transaction categorization keeps its existing provider integration.

The Copilot reuses exact transaction reports and their reversal and legacy rules, account journal reads, budget actuals, recurring calendars, goals, the health score, and authorized import revisions. Reports use the accepted database and shared Decimal helpers. No migration or dependency is added.

## Turn flow

1. Verify the session, CSRF and browser context where applicable. Apply shared admission and validate the bounded JSON question.
2. Interpret the question locally into a small menu of tools with server-bound filters. Supported English phrases resolve periods, currency codes, common categories and explicit record references. One prior user question can disambiguate a short follow-up.
3. Give the provider a fixed intent, candidate tool descriptions and evidence identifiers, types and completeness. The provider returns a structured decision to call approved tools, answer with existing evidence, or abstain.
4. Validate every call, charge the shared tool quota and execute sequentially with the verified owner. Validate the resulting packet before presentation.
5. Assemble the response using authoritative facts, explicit limitations and a short next step when useful.

Planning favors a bounded intent vocabulary. Open-ended advice and unsupported date or filter language can require clarification. A purchase price with an explicit denomination supports current-state subtraction. Future commitments, debt and reserves are outside that calculation.

## Configuration and budgets

| Control | Default and limit |
| --- | --- |
| `MONEYMIND_COPILOT_QUESTION_LENGTH` | 1,200 characters per question. Configurable down to 128. |
| `MONEYMIND_COPILOT_HISTORY` | One previous user question. Set to 0 to ignore it. The browser displays up to 24 messages in memory. |
| `MONEYMIND_COPILOT_MAX_CALLS` / `MONEYMIND_COPILOT_MAX_ROUNDS` | Six sequential calls and four decisions. Each tool name executes once per turn. |
| `MONEYMIND_COPILOT_TOTAL_MS` / `MONEYMIND_COPILOT_TOOL_MS` | 30 s overall and 5 s per tool. |
| `MONEYMIND_COPILOT_PROVIDER_MS` / `MONEYMIND_COPILOT_RETRIES` | 6.5 s per attempt, up to 7 s. One retry for transient transport or status failures. |
| `MONEYMIND_COPILOT_CONTEXT_BYTES` / `MONEYMIND_COPILOT_OUTPUT_TOKENS` | 12,000 serialized context bytes per round and 1,000 requested output tokens. Hard caps are 14,000 and 1,200. |
| Admission | Existing 40 IP and 10 owner AI requests per minute across both prefixes and advisor routes. A second shared window caps tool attempts at 36 per owner per minute. Global API admission also applies. |
| Payload | 12 KiB HTTP body, 48 KiB provider envelope, 4 KiB provider decision, 24 evidence cards and 24 KiB response. |

Cancellation and disconnect abort the provider transport and prevent further calls. An already-issued Prisma operation may finish afterward because Prisma does not provide per-call cancellation here. Turn telemetry records correlation IDs, bounded outcomes, counts, elapsed time, serialized sizes and provider-reported tokens when available. It omits questions, evidence labels, amounts and provider bodies.

## Controlled preview and later provider smoke test

Use the pinned Node version. This command builds and opens the feature in the controlled browser harness with synthetic data, a disposable PostgreSQL cluster and a clearly labeled controlled provider.

```sh
npm --prefix backend run build
npm --prefix frontend run build
python3 backend/scripts/browser-owner-rehearsal.py --disposable --scenario copilot \
  --copilot-preview /tmp/moneymind-copilot-preview.png
```

The page, dashboard and floating panel share the session-scoped chat hook. Owners can inspect evidence, cancel, clear or retry explicitly. The app removes conversation state on session replacement.

Use the separately gated evaluation runner for a future synthetic live smoke test. It requires explicit approval and a separate credential, checks input tokens, and applies its own caps and failure stops. [Evaluation instructions](AI_EVALUATION.md)

Missing provider configuration returns 503. Production mode refuses both providers. The controlled provider uses deterministic tool decisions, and live model performance remains unverified.

[Tool contracts](AI_TOOL_CONTRACTS.md) · [Evidence grounding](AI_EVIDENCE_GROUNDING.md) · [Evaluation](AI_EVALUATION.md)

## Verified language scope

The planner recognizes current and previous month, inclusive ISO date pairs for reporting, historical balances with an explicit as-of date, and expense comparison. It separates income from tracked cash. Ranked purchase searches select expenses and respect requested ranks from one through six, including written numbers. Requests for all purchases show a bounded recent page with a truncation notice when more exist. Common category phrases map to existing named categories. One currency code can filter a question, or unfiltered tools report separate denominations. Follow-ups such as “What about last month?” use the previous question locally. An unambiguous price reply can continue a purchase question. Record references are explicit and are always authorized in the database.

Income comparisons, unknown denomination codes, larger ranks, unsupported relative dates, historical budgets or goals, and ambiguous statement filters can return qualification or clarification. Unrecognized descriptive text does not become a search filter. This is a deterministic supported-intent grammar with a constrained model decision step. General conversation understanding remains unverified.

The Gemini adapter uses stateless structured JSON decisions. It intentionally does not send native tool declarations, function arguments, function results, or continuation tokens. A subsequent round builds a fresh minimized request from local state. Fake HTTP tests inspect that entire request body on initial generation, transient retry and continued orchestration. Malformed or incomplete generations and native function-call parts fail closed. Prompt, candidate, thinking and total token fields are logged only when supplied by the provider.


## Safety and privacy boundary

Provider metadata is built from validated fixed tags and process-local evidence IDs. Raw prompts, prior questions, financial values, source text and record identifiers stay inside MoneyMind. Recognized mutation and secret requests abstain, including in the controlled UI. The legacy `/ai/chat` endpoint reports `legacy_local` and uses deterministic local advice. External legacy categorization requires a separate explicit non-production opt-in. [Threat model](AI_SECURITY.md)
