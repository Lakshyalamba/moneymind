# P6 visual verification

## Baseline and evidence

The original P5 screens were rendered using production-built assets and a disposable local PostgreSQL database. Before-and-after captures share the same synthetic account, transaction, schedule, budget, goal and statement fixtures. Copilot answers use the existing controlled provider. The simulator reads the same synthetic journal as the transaction and account views.

The first audit found a crowded mobile tab strip that cut off labels, dark sign-in text with poor contrast against white cards, and inconsistent dark-mode panels across transactions and simulation. The 390 px statement review required 463 px of document width. The dashboard initially put the predictive panel ahead of tracked balance and period totals. Login/signup constraints, exact amounts, separate statement evidence, forecast provenance and explicit owner-bound actions were retained.

The paired set contains 76 PNGs per build across 19 screen and section states at 1440 × 900 and 390 × 844 in both themes. The states cover landing, sign-in, signup, dashboard, budgets, health, predictions, transactions, transaction entry, accounts, recurring bills, subscriptions, savings goals, alerts, settings, Copilot, statement review, simulation controls and simulation results. The final browser run also checked these states at 1280 × 800, 1024 × 768, 768 × 1024, 360 × 800, and 320 × 800. The captures and browser metrics are local evidence outside the repository.

Screenshot names follow `<screen>-<theme>-<width>.png` in the before and after directories. Review the dark mobile sign-in, dashboard, statement review, and simulator pairs first. These expose the biggest differences in contrast, hierarchy, reflow and exact result presentation.

## Bundle and local browser measurements

Node 22.23.1, Vite production builds and loopback Chromium on Apple Silicon. Static file sizes are bytes served and deterministic gzip-compressed sizes. Each entry lists raw / gzip bytes.

| File or chunk role | P5 | P6 |
| --- | ---: | ---: |
| Initial HTML-referenced JavaScript | 269,232 / 87,765 | 234,281 / 75,586 |
| Initial HTML-referenced CSS | 72,006 / 12,787 | 18,529 / 4,765 |
| Largest lazy JavaScript chunk, shared charts | 326,378 / 97,485 | 325,642 / 97,095 |
| Dashboard route | 87,923 / 23,289 | 89,636 / 23,788 |
| Financial Digital Twin route | 22,057 / 7,776 | 22,509 / 7,974 |

Feature routes remain lazy-loaded. The floating Copilot is also deferred. The browser collects DOM content loaded, first contentful paint, JavaScript resource count and an approximate heap observation at the first desktop capture for each route. Matched passes included 15 route navigations per version on a reused local browser. Median DOMContentLoaded was 19 ms on P5 and 20 ms on P6. Median first contentful paint was 44 ms on both. The browser reported median sampled heap of 18.8 MB and 26.9 MB respectively, and median JavaScript resource counts of three and seven. In individual samples, dashboard first contentful paint was 56 / 132 ms, transactions 92 / 80 ms, accounts 44 / 48 ms, Copilot 40 / 36 ms, and simulator 44 / 44 ms. The dashboard sample and higher observed heap merit checking in hosted staging. Measurements are descriptive, sensitive to local contention and browser memory reporting, and unsuitable for hosted Core Web Vitals claims.

## Reproduction and review

Build with `npm run build` in `frontend`. Run `node scripts/check-build.mjs`, `npm run test:coverage`, and `npm run test:calculator`. Use the existing isolated Chromium owner fixture in `backend/scripts/browser-owner-rehearsal.py` with `--disposable` and the nine approved scenarios for owner and feature regressions. For visual comparisons, use the same synthetic fixtures, viewport sizes, appearance and representative states for both builds. Run scanners against source only. Keep generated PNGs, dependency trees, coverage, and browser captures outside tracked source.

The main statement workflow now reflows at 390 and 320 CSS pixels in the measured fixture. Transaction rows retain their labels and amounts when stacked. Dashboard detail and long evidence remain vertically scrollable. Targeted keyboard checks and known accessibility limits are documented separately. [Accessibility verification](UI_ACCESSIBILITY.md)

## Independent P6 acceptance

The submitted 152 PNGs were paired by 19 matching route or section names, two themes and two viewport sizes. The independent Chromium run reused the same disposable account, calendar-relative fixture rows, authenticated permissions, selected report periods and import preview state. It waited for relevant financial content before capture. Additional stress fixtures were captured separately from the paired gallery.

The review retained the clearer balance hierarchy, grouped navigation and readable dark appearance. It reproduced a discrepancy on Transactions. Setting dates could show no confirmed totals while rows from outside the dates remained visible. Both views now share date and currency scope. The list applies server-side filters and counts before pagination. Changing scope resets to page one. Totals show confirmed activity, and search, type and review filters are labelled as list-only. List-only updates reuse the active summary.

The statement review no longer places the floating Copilot launcher over narrow form controls. Approval moves focus to the confirmation heading and returning to review restores the opener. Dashboard deep links land on an explanation if budgets or health are unavailable. Forecast cards distinguish a missing full-horizon range from available daily evidence bands. Dashboard chart series render without entrance animation.

The 171 repeated viewport checks cover exact amounts and text alternatives. Long statement evidence is separately tested at 320, 360 and 390 CSS pixels. Portfolio selections and the full gallery remain outside the Git checkout.

### Matched dashboard benchmark

Five measured Chromium navigations per build followed one warm-up. Both runs used the same synthetic records, 1440 × 900 viewport, production assets and local authenticated API. GC was requested after the dashboard settled. Median first contentful paint was 80 ms on P5 and 68 ms on P6. Median DOMContentLoaded was 48 and 49 ms respectively. Post-GC used JavaScript heap measured 10.32 and 9.98 MB. The route loaded three and nine JavaScript resources respectively, with two profile reads in each build. The previous heap increase did not reproduce under this protocol. The timing series varied substantially and remains local. Stale response protections and lazy route boundaries remain enabled.

The final acceptance build serves 234,190 bytes of initial JavaScript (75,590 gzip) and 18,529 bytes of initial CSS (4,765 gzip). P5 measured 269,232 and 72,006 bytes raw, respectively. The largest lazy chart chunk measured 326,378 bytes on P5 and 325,642 bytes on accepted P6. The dashboard route chunk measured 87,923 and 90,382 bytes respectively.
