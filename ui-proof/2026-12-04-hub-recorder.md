# Hub recorder (WA-1566)

covers:
  - assets/live-view/hub.html 7e27af6c328432f91d64a60edb47edbb21fdea5d

## Precedent

macOS ⌘⇧5 Options: the record settings sit in one popover off the bar. PT-31: a control with an active setting takes a tint. The panel reuses the host queue panel's `#menu` popover and its `.seg3` rows.

## States

Shots: /private/tmp/claude-502/-Users-williamjin-Documents-wren-automation/06194038-08d0-4423-8539-c7b77eaccc82/scratchpad/rec/shots/

- off: bar-off-dark.png, bar-off-light.png; panel /private/tmp/claude-502/-Users-williamjin-Documents-wren-automation/06194038-08d0-4423-8539-c7b77eaccc82/scratchpad/rec/shots/panel-off-dark-1280.png, panel-off-light-1280.png, panel-off-dark-390.png, panel-off-light-390.png
- on: bar-on-dark.png, bar-on-light.png; /private/tmp/claude-502/-Users-williamjin-Documents-wren-automation/06194038-08d0-4423-8539-c7b77eaccc82/scratchpad/rec/shots/panel-on-dark-1280.png, panel-on-light-1280.png, panel-on-dark-390.png, panel-on-light-390.png
- error: bar-err-dark.png, bar-err-light.png; /private/tmp/claude-502/-Users-williamjin-Documents-wren-automation/06194038-08d0-4423-8539-c7b77eaccc82/scratchpad/rec/shots/panel-err-dark-1280.png, panel-err-light-1280.png, panel-err-dark-390.png, panel-err-light-390.png
- setting changed (arrow keys on Frame every): /private/tmp/claude-502/-Users-williamjin-Documents-wren-automation/06194038-08d0-4423-8539-c7b77eaccc82/scratchpad/rec/shots/panel-after-keys.png
- page reloaded: the scratch hub's frames before and after a page-only Update (magenta marker on the old page; 1 frame a second across the reload, same pid).

## Transitions

- Icon color, off/on/error: .15 s ease (the color changes; no move).
- Switch knob: .2 s cubic-bezier(.23,1,.32,1); none under reduced motion. Track color .15 s ease.
- Segment thumb: .2 s slide, the host panel's.
- Error line: fades in (@starting-style) and out (display allow-discrete) in .15 s.
- Panel open: the `#menu` scale .97 to 1 and fade, from the button's left top.
- Played in Playwright (scratchpad rec/bar.mjs): open sets focus on the switch, the switch turns on, arrow keys pick 15 s, Show in Finder sends `rec-show`, Esc closes, a late `rec` message updates the open panel.

## Checks

- box-fit: 1 found and fixed. At 390 the panel ran 4 px past the right edge (REC_W was the inner width); now 90 to 382.
- biome: `#menu .rpn .mv` came after `#menu .mt.over .mv` (noDescendingSpecificity); now `#menu .rpn .mt .mv`, same rows.
- tells: 22 FAIL in hub.html, 2 on my lines, both false alarms: `--rec` (line 52) is a token in the dark token block, like `--t-gold`; the `#fff` switch knob (line 335) matches the slider thumb (macOS knobs are white in both looks). The other 20 are older lines.
- Animation review: 1 finding fixed (the error line left with no fade). Approve.

## Review

Report: /private/tmp/claude-502/-Users-williamjin-Documents-wren-automation/06194038-08d0-4423-8539-c7b77eaccc82/scratchpad/rec/review.md. 3 fixed (Show in Finder affordance, light off-switch contrast, spec text), 7 kept with a reason each.

## Not checked

- A long folder path or a long error message in the panel.
- Hover and focus rings, by eye.
- The animations at slow speed: only played at full speed.
- The real hub with William's windows: proven in a scratch bundle only.
