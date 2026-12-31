# MoneyMind AI design system

P6 brings the workspace, public pages and feature views into a shared visual system. Neutral surfaces put exact financial amounts first. Mint identifies general actions and recorded activity, violet identifies intelligence and hypothetical series, and amber marks caution. Status text, icons and stroke patterns carry meaning alongside color.

## Semantic tokens

| Area | Definition |
| --- | --- |
| Surfaces and contrast | `styles/tokens.css` defines canvas, surface, raised surface, text, muted text, borders, control borders, focus and status roles. Light uses a near-white neutral canvas. Dark uses a charcoal canvas and slightly lifted surfaces. Components consume roles such as `--accent-fill` with `--on-accent`. |
| Typography | Local system sans-serif with Inter and Geist as installed-font preferences. No web fonts are requested. Scale runs from 12 px labels to fluid headings. Financial summaries use tabular numerals. |
| Space and shape | Four-pixel spacing increments, modest three-level radii, thin borders and restrained elevation. Modal content has separate overlay elevation. |
| Charts | Shared actual, estimate, comparison, grid and band roles work in both themes. Predictive lines distinguish recorded and estimated data by stroke. Simulator series use separate line patterns. Keep exact display values out of rounded plotting coordinates. |
| Controls and motion | Main interactive controls are typically 44 CSS pixels tall. A persistent two-pixel focus indicator and a short 150 ms color transition apply to shared controls. Reduced-motion CSS removes meaningful animation duration. |
| Breakpoints | The 62 rem shell breakpoint replaces the desktop sidebar with a native modal drawer. Layouts generally stack their panels near 46 rem. Dense tables use a compact layout or explicitly labelled local scrolling. |

## Components

`components/ui/Elements.jsx` provides the brand, page heading, badge, notice, empty state and native dialog. `styles/components.css` provides control variants, inputs, cards, exact-money typography, a table region, progress indicators, skeletons and chart framing. Use native input, date, select, button, table, progress, details and dialog semantics with these classes. Pagination and segmented filters use native controls and expose the selected state.

`ThemeProvider` applies semantic tokens at the document root. System mode follows the operating system and responds to changes during the session. The Appearance control and Settings use one preference. The only new theme state is the choice `system`, `light` or `dark` under the existing preference key. It does not include owner or financial data.

## Content rules

Use one page heading and a short description when it helps a user act. Show the currency and scope for money. Use unavailable and incomplete states where facts are missing. Keep recorded, scheduled, estimated, and hypothetical values identifiable in both charts and text. Authentication and public content describe available workflows without user counts, testimonials, or security guarantees.
