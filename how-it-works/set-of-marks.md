---
title: "Set-of-marks: numbered boxes on a screenshot, resolved to locator hints"
covers: [src/explore/marks.ts, src/page/marks.ts, src/browser/extras.ts]
verified: 259e14c7
---
## In one line

When the accessibility tree misses a target, the agent asks for marks: a screenshot with a numbered box on each control in view. It picks a number; the number turns into locator hints plus `nth`, never a coordinate.

## The pattern

Set-of-mark prompting: draw numbered marks over the regions of an image so a vision model can name a region by its number instead of guessing pixels. Reference: [Yang et al., Set-of-Mark prompting (2023)](https://arxiv.org/abs/2310.11441).

## How it works here

1. **Tree first.** A look gives the aria snapshot, then up to 20 extras (`MAX_EXTRAS`) from `extrasOf()` in `src/browser/extras.ts`: controls in closed shadow roots, and script-only clickables (`cursor: pointer`, `onclick`, `tabindex`) with no role. Marks are the last resort.
2. **Find.** `marksFor().take()` in `src/explore/marks.ts` runs `find` (`src/page/marks.ts`) in the main frame and each visible iframe. It walks open shadow roots and picks controls by a fixed selector plus the outermost `cursor: pointer` element that holds no control.
3. **Keep only what a press reaches.** A control counts when its box is at least 2×2 px, in view, not hidden, and `elementFromPoint` at its centre is the control or inside it (or its label). A control inside another marked control (a span in a button) is skipped. An iframe's control counts only when no page dialog covers it.
4. **Number.** Sorted top to bottom in 8 px rows, then left to right; at most 150 (`MAX_MARKS`). Each control gets a random attribute (`data-m<8 hex>`) set to its number.
5. **Shoot.** A fixed layer in a closed shadow root, `pointer-events: none`, draws each box and number in one of 6 colours. The screenshot is taken, then the layer is removed.
6. **Resolve.** `hints(n)` takes the control's own hints and tries them, then role only, then tag only. For each it counts matches and finds which one carries the mark: that index becomes `nth`. The journal and a compiled flow store these hints, so the act replays with no picture.

## Edge cases

- **Re-render.** The mark attribute is gone: if the control's own hints still find exactly one element, those are used. Else `StaleMark`: take marks again.
- **Too many matches.** Only the first 300 matches are scanned for the mark (`MAX_MATCHES`).
- **Below the fold.** Only controls in view are marked. The answer says how many px are above and below.
- **Canvas apps.** No DOM controls, so no marks; out of scope ([page perception](../decisions/2026-10-27-page-read-tree-plus-extras.md)).
- **Page detection.** The attribute name is random per session, and the scripts run in Patchright's isolated world.
- **Cross-origin frame tags.** `nth` is read per element through the click's own frame lookup, not `evaluateAll` (WA-1235).

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Page perception: accessibility tree plus missed controls, set-of-marks last](../decisions/2026-10-27-page-read-tree-plus-extras.md)
<!-- /used-by -->
