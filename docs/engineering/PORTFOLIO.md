# MoneyMind AI portfolio brief

MoneyMind is a full-stack financial intelligence workspace that connects an exact account journal to reviewable statement imports, an evidence-grounded AI Copilot, forecasts and a read-only scenario simulator.

## Project overview

MoneyMind brings personal finance records, explanations, and projections into one workspace. Account balances come from a PostgreSQL journal, while statement uploads preserve source evidence and require review before posting. A read-only Copilot answers supported questions using ten owner-scoped tools, with application-validated financial facts. The predictive workspace evaluates simple models on earlier forecast origins and reports insufficient data explicitly. A Financial Digital Twin compares one baseline with up to three scenario paths and surfaces reserve and goal effects. The local demo serves the prebuilt SPA, creates a disposable database, and exercises these workflows with synthetic records and a controlled provider.

## Engineering achievements

- Built a PostgreSQL and Prisma ledger with exact per-currency amounts, append-only activity, idempotent transfers and audited reversals. Rehearsed fresh migration, adoption, restricted grants and restore on two PostgreSQL versions.
- Implemented an evidence-grounded Copilot with ten typed, owner-scoped read-only tools. Reproduced 116 synthetic cases in each of two controlled provider modes, with zero observed authorization violations in nine scoped cases per mode.
- Built a rolling-origin forecasting pipeline and read-only Digital Twin. Scored 408 synthetic forecasts and verified exact cash-flow reconciliation across 128 generated simulation paths in four currencies.
- Reduced a matched local simulation history query from 193 ms to 6.7 ms and end-to-end p95 from 394 ms to 94 ms across ten requests. Reduced initial SPA JavaScript from 87.8 to 75.6 kB gzip in a separate bundle comparison.

## Interview discussion

| Focus | Trade-off to discuss |
| --- | --- |
| AI engineering | Resolve the intent and tool arguments in the application, let the provider order permitted steps, and validate both the facts and references before UI rendering. Describe the privacy projection, abstention criteria, and exact scope of the two controlled evaluations. |
| Backend engineering | Trace a transfer, recurrence or statement confirmation through idempotency, owner scope, locks and one database commit. Explain why the API and worker use separate grants and why outbox publication is atomic with the business event. |
| Machine learning | Walk through temporal alignment and rolling-origin baseline selection. Compare the selector with the mean on USD longer horizons, describe the interrupted INR challenge, and explain why historical residual bands have limited coverage. |
| Security and correctness | Trace trusted origin, cookie proof, active session and browser context. Discuss why the frontend discards stale owner responses, when amount calculations require ties-to-even, and which release gates require external evidence. |

The synthetic evaluation establishes behavior on known fixtures. The project’s current evidence covers local execution. OCR, FX conversion, hosted operation, live model performance and full assistive-technology coverage require separate work. [Architecture](ARCHITECTURE.md) · [Validation](FINAL_VALIDATION.md)

## 90-second demo

Stage the synthetic CSV on disk and open the preview in a signed-in browser. If recording, keep the sign-in file out of frame.

| Time | On screen | Narration |
| --- | --- | --- |
| 0–12 s | Dashboard, then Accounts | “MoneyMind connects financial records to explanations and projections. These are fictional records. The account journal tracks INR 86,674.00.” |
| 12–33 s | Upload the sample bank CSV against Daily spending | “The extractor preserves the original line and a category suggestion. I can inspect the exact debit and duplicate checks before posting.” |
| 33–45 s | Select and save the row, confirm and show receipt | “Confirmation binds this revision to one atomic posting. The tracked total now reflects the INR 632.51 debit.” |
| 45–59 s | Ask Copilot “Show my financial summary” | “The controlled Copilot uses owner-scoped tools and shows the financial facts behind the answer.” |
| 59–71 s | Dashboard predictive card | “This spending forecast uses historical baselines and known recurring obligations, with the data window and limitations visible.” |
| 71–90 s | Digital Twin with a purchase and reserve threshold | “I can compare a large purchase with the same baseline and see the change in closing balances and reserve coverage. The journal is untouched by the simulation.” |
