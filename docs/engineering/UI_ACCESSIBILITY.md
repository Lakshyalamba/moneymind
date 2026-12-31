# P6 accessibility verification

The target is WCAG 2.2 AA where applicable. This scope includes contrast, keyboard operation, focus visibility, accessible names, target size, reflow and conveying chart results beyond color. The applicable criteria come from the [W3C WCAG 2.2 recommendation](https://www.w3.org/TR/WCAG22/).

## Verified locally

- The controlled Chromium matrix exercised mobile drawer activation from the keyboard, Tab inside the drawer, Escape dismissal and focus return. It opened the Budgets deep link and verified the drawer closed. The native savings-goal editor held focus, dismissed on Escape and returned focus to its opener.
- Screens use one main landmark in the checked routes. Sign-in and signup retain visible labels, native autocomplete hints and a button to reveal the password. Pending and unavailable states announce meaningful changes. Table column headings, named filters and pagination controls convey context.
- Every capture was checked for page-level width overflow at 1440, 1280, 1024, 768, 390, 360 and 320 CSS pixels. Controlled desktop and mobile captures cover both themes. A 320 CSS pixel viewport exercises reflow. Chromium also retained the savings screen at two-times visual zoom. Tables that still need two-dimensional space scroll within their named region.
- Paired semantic tokens passed automated contrast checks in both themes. The checks cover body and muted text, control borders, focus, primary button foregrounds and caution/intelligence status treatments. The minimum tested ratio was 5.91:1 for text and 3.14:1 for control and focus pairs. Untested combinations need manual review.
- System appearance followed emulated OS color preference changes and persisted across reload. Reduced motion applied under the matching media preference. Chart captions, legends and text summaries convey the main financial outputs, including conditional and unavailable states.

## Remaining review

Complete a manual VoiceOver and NVDA pass on complex statement review, charts and filters. Review keyboard order and focus announcement with assistive technology, and test additional browser engines, touch devices, forced colors and text enlargement. This scoped verification leaves full conformance assessment open.

## Independent accessibility checks

Chromium reproduced token minimums of 5.91:1 for representative text and 3.14:1 for tested focus and control pairs in light and dark themes. Keyboard checks covered Tab through a native modal, Escape focus restoration, navigation to a dashboard landmark, and 200 percent visual zoom alongside 320 CSS pixel reflow. The review also checked system appearance persistence, reduced motion, and exact financial summaries outside plots. Statement confirmation receives focus as a distinct review step and returns focus to its trigger on dismissal. Dashboard chart entrance animation was removed. Full assistive-technology, cross-device and WCAG conformance review remains open.

Firefox headless startup reached a host sandbox and framebuffer limitation and produced no verified render. No screen-reader smoke test was recorded. The acceptance evidence is scoped to Chromium keyboard, visual and computed checks.
