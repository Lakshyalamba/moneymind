# Financial evidence grounding

The model response is a JSON decision with action, tool names and evidence IDs. The agent verifies tool eligibility, remaining round and call counts, and membership and uniqueness of evidence IDs. Model-supplied prose, financial amounts, dates, identifiers and filters cannot enter the structured response.

The backend creates the evidence using canonical financial domains. Related totals within one tool share a repeatable-read snapshot where needed. Exact Decimal arithmetic preserves denominations and produces exact differences. A zero earlier amount leaves percentage change undefined. Different tools read independently, so the response reports potential differences between an aggregate and supporting records if concurrent writes occur.

The UI renders strings with explicit currency codes, dates, completeness and source details. It shows scoped evidence and abstains from unsupported claims. A user-supplied purchase price is labeled as such, and the response qualifies the current-state comparison.

## Privacy and untrusted data

The external adapter receives normalized intent, an allowlisted menu, evidence GUID-derived IDs, metric kinds, currency and completeness. Exact balances, user and account IDs, source references, raw questions, statement text and merchant or transaction descriptions stay out of the model request. Tool labels returned to the owner are inert React text. Ordinary logs omit raw prompts, provider responses and financial records. Request-scoped evidence IDs cannot authorize access.

Bound privileges before provider invocation. The provider has no generic SQL, code, file, network, browser or mutation tool. The configured adapter has one fixed provider endpoint. Adversarial synthetic source text tests verify outbound minimization and owner binding. Prompt instructions supplement structural validation.

The original advisor compatibility endpoint keeps its earlier response contract. External model retention, consent, platform log controls and hosting region require review before using this Copilot with real data.

Independent review replayed a committed expense between summary and transaction lookup. The summary retained its earlier total, the transaction evidence included the new source identity, and the response displayed the separate-snapshot disclosure. The tool and turn boundaries also validate fact kinds, monetary scale, calendar dates, period order, and evidence membership for the current turn. The statement card identifies its amount as a preview rather than a verified posting.

## Conflicting and unsupported evidence

Evidence with the same source, metric, kind, currency, periods, as-of date and record references must agree on exact value and count. Where a record reference is unavailable, the comparison uses the display label. Conflicts cause explicit abstention. A label collision can therefore cause conservative abstention. Different tools can observe different snapshots. The response qualifies those reads and preserves each fact’s observation time. Invalid currency precision, stale or fabricated turn IDs and unsupported narrative fail closed. An empty period without an observed currency stays unsupported instead of synthesizing a zero. A tracked zero balance in a verified denomination remains a valid fact. [Evaluation](AI_EVALUATION.md)
