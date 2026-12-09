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

## Motion probe

William, 12-08: "build a probe, just make sure all the ui is polished and there's not any missing state transition." He picked the port and the needs cross-fade.

`pnpm probe:motion [viewer|hub]` (scripts/motion-probe.ts) runs Granule's probe (`@william_jin/granule/probe`, 0.3.14) on both machines. It walks every transition in a real browser through the harness. For each step it checks two things:

- The page matches the machine (`data-*`, popovers, the sheet, the drag, the explorer).
- Each change moved, and the motion that played is the one `meta.motion` names.

The viewer plays the session over the harness's `k=probe` socket (`POST /probe`). The hub uses the stub panes (`rows=mix`).

Specs: viewer session, needs, signin, overlay; hub rail, narrow (700 px), overlay, drag. Each act is the person's own input (a hover, a key, a click, a drag), never a direct `ui.send`.

What the probe found and what changed:

| Found | Change |
|---|---|
| The cover, the pill, the lock, the bars and the needs words switched with no motion | Each fades; the pill glides its width and stays on one line mid-glide; the needs words cross-fade and stay while the bar closes |
| The pill read the old snapshot; it stayed after the session ended | It reads the action's `as`; the end hides it |
| A cancelled grip drag snapped the width back | `--sidew` is registered and eases 200 ms (`easeWidth`) |
| A cancelled corner drag snapped the panes back | `unpreview()` eases each pane's preview transforms back to none (300 ms) |
| The explorer took the top-row controls away with no motion | They fade with it |
| Pin, a mode change or the grip shut the flyout and its menu; the machine kept the menu | Those edges raise `pop menu shut` |
| A click on a queue row light-dismissed the menu; the machine kept it | `xp` in a popover goes to none |
| Esc shut the explorer, but the machine waited for the page's `xp off` | Esc goes to `shut` itself |
| Esc closed the sidebar menu and the flyout together | An open popover takes the Esc alone (`popped`); a second Esc shuts the flyout. A behaviour change |
| A grip cancel from hidden back to the rail showed the full rows clipped, then swapped to icons | Hidden is a rail of width 0: its rows are icons too |
| The sidebar strip animated its width on a mode change | It sits at the right edge, `--sidew` wide, and slides by translateX (transform only) |
| Esc in a popover left the machine one frame behind (`toggle` is async) | Popovers report the close on `beforetoggle` |
| From the rail, the grip cancel's label named width, but only the clip's transform moves there | The label reads "the sidebar eases back 200ms (its width, when full)" |

Probe rules learned: a step needs a fresh pointer enter (leave first); no click lands inside a 150 ms wait; a scrim covers the buttons under it; a commit that leaves the rail belongs to the drag spec.

Last run (Granule 0.3.14, which counts a clip as paint): 476 steps. Viewer 347, no findings. Hub 129. Left: probe edge cases reported to Granule (a box that grows from none and draws nothing; a relative-time tick; a delayed transition's timer racing a late act under load). ui-proof/2026-12-08-live-motion.md has the shots.

### Hangs (William, 12-08: "there's microhangs when moving between the queues")

The probe checks motion, not frame time, and the fixtures topped out at 48 rows, so it never saw this. On this Mac's feeds, Applications (821 rows) built every row in one task: a 140–160 ms frame. A fade or a stagger cannot hide that: no animation runs while the main thread is blocked.

Options: pages (clicks to reach a row; ⌘F and j/k stop at the page edge), a virtual list (fastest; ⌘F misses off-screen rows; the open row's live frame must not unmount), or rows in steps. William first picked steps (da17fa8), then the virtual list (WA-1639) when steps were still slow in the app.

Steps measured 34 ms cold, 18 ms warm, but in Chromium. The app draws the hub in WKWebView (WebKit). There, any inherited-style change on `#xp` (inert, visibility) restyles every row node: ~16k nodes in 790 rows, 180–220 ms frames on shut, Esc on a row and a queue switch. Rows built in steps still end up all in the page, so steps cannot fix it.

The virtual list (`vlOf`, `vlPaint` in hub.html): TanStack `@tanstack/virtual-core` (through `liveMachines`) works out the range; hub.html puts only the rows near the screen in the page, with `li.qgap` spacers for the rest. Rows stay in flow, so the sticky section heads, the open row's detail and Board's columns keep their layout. Rules it keeps:
- The open row, the focused row and a row asked for (↑↓ or Skip past the edge, `queueRowEl`) stay in the page: a moved row loses focus, and a moved iframe reloads (WebKit has no `moveBefore`).
- Fixed size estimates per kind (53, 71, 64 px). A learned estimate moved every unmeasured row, and the scroll with them.
- `overflow-anchor: none`. WebKit clamps the scroll when the content is shorter for a moment, so a paint puts the scroll back before it measures (same task, no frame sees it).
- `.qr.fresh` fades in a row new to the feed; a row scrolled in does not fade.

Measured (790 rows, the app's feeds): WebKit 30–75 ms input to frame (its floor at this load is ~35 ms); Chromium 17 ms frames. The explorer holds ~600 nodes, not ~16k.

Hang check: Granule 0.3.16 records long tasks and frame gaps per step. The probe runs it on long tasks only (`hang: {taskMs: 50, frameMs: 1000}`); frame gaps on this Mac are load noise. The `hub big queue` spec opens and shuts the explorer on 700 jobs (`f=many`). It needs Granule 0.3.19: before that, the probe's own box sampling was the long task on 700 rows (2 s in the probe, none by hand); 0.3.19 leaves sampling out of the hang count (WA-1636). The probe runs Chromium only, and WebKit has no Long Tasks API. So test/hub-queues.test.ts guards WebKit's cost by its cause: under 2000 nodes in `#xp` for 700 rows, under 60 rows in the page, order kept at the top and the end. test/live-page-names.test.ts fails on a top-level name declared twice in a page's inline scripts (`rowEl` and `kindOf` each replaced another function without an error). The hub's clock is fixed in prep, so a "4m" label never ticks mid-step.
