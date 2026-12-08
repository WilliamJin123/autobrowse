# Live pages on state machines (WA-1630)

William, 12-08: scope B. A part with more than on and off runs on an XState machine (Canon SV-24, SV-25). Viewer first, then the hub.

## Target

- One machine per page. Each region is a state, not a flag.
- Two overlays never show at once. Nothing opens after the session ends.
- Tests come from the machine: every shortest path, played on spies.
- `<html data-*>` shows each region's state, so a shot or a probe reads it.

## How a page gets XState

| Option | Cost | Verdict |
|---|---|---|
| A. Machines in `src/`; esbuild bundles them with XState into `assets/live-view/machines.js` (44 KB); the host inlines it | one gen step; lint checks it is fresh | picked |
| B. Serve `machines.js` by URL | a Rust change to the abhub scheme (new app binary, no in-place Update); a token-free route on the viewer server | no |
| C. Paste the bundle into each HTML | 44 KB minified in files peers edit by hand; no stale check | no |
| D. Build the whole page (Vite) | the pages stop being plain files the harness serves | later, if pages share more code |

Priorities, in order: the in-place Update keeps working, one source for the machines, no new server routes.

`livePage(name)` (src/browser/live-pages.ts) swaps `<script src="machines.js">` for the bundle. live-view.ts serves it. overlay-host.ts copies and stamps it. `pnpm gen:live` writes the bundle; `pnpm lint` runs it with `--check`. Card: decisions/2026-12-08-live-page-state-machines.md.

## Flag rule

A transition carries `meta.motion` (how it moves) or `meta.instant` (why it does not). A test fails a transition with neither.

## Viewer

Before: 11 flags (gone, readOnly, first-as-cover, sheet, menu, dlg, account list open, signing, sug.open, the needs class, the cover class).

After: 17 leaf states in 5 regions (src/browser/viewer-machine.ts):

| Region | States |
|---|---|
| session | connecting, live, moving, ended |
| access | unknown, viewOnly, canEdit |
| needs | idle, asking |
| signin | idle, signing |
| overlay | none, suggest, accounts, sheet, menu, dialog |

Behaviour changes:

- A page dialog or menu replaces a person's overlay (suggest, accounts, sheet). Before, the dialog hid under the shortcuts sheet.
- An ended session closes the needs bar.
- Nothing new opens after the session ends.

Not done: the terminal connect flow.

## Hub

15 leaf states in 4 regions (src/browser/hub-machine.ts):

| Region | States |
|---|---|
| flyout | closed, peek, pinned |
| overlay | none; popover: menu, xpmenu, filter, display; keys: waiting, shown |
| drag | idle, grip, corner |
| explorer | shut, open |

Before: the flags peek, pin, sizing, drag, keysWait, the sheet's `on` class, xpOf, and `menuOpen()` reads.

- The sidebar menu holds the flyout open: a guard on the flyout's close (`popover.menu`), not a nested state, because the menu also opens from the recorder and speed buttons with the flyout shut.
- Browser closes come in as events: each popover's `toggle`, the grip's `lostpointercapture`, window `blur`.
- Drag geometry stays in plain variables (`sizing`, `drag`); the machine holds the phase.
- Actions run before XState moves its snapshot, so the drawn flyout reads `flyShown`, which only `flyoutMoved` writes.
- One Esc does one thing: a drag, then the sheet, the explorer, the flyout. Before, an Esc that cancelled a corner drag also closed the next thing in that list.

Pairs the machine newly forbids (William's yes, 12-08):

- ⌘/ over an open popover: the popover closes, then the sheet shows. Before, the menu floated over the sheet.
- No overlay during a drag: ⌘/ and popovers do nothing until the drop. Before, ⌘/ opened the sheet mid-drag.
- One resize at a time: the grip and a pane corner never drag together.

Not changed: Esc during a corner drag still reaches the pane under focus, not the hub (as before).
