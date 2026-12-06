# Hub B test: the queue hub in CPUI

William, 12-05: "i want to test how good this component system is for local apps which autobrowse live is … an alternative UI … A/B testing where this is the B test". System: CPUI, https://github.com/DEEIX-AI/cpui (Rust, CPU-rendered, immediate mode, Apache-2.0, 0.1 series).

## Goal

A verdict: should the next local app (or a later hub) be built in CPUI? The B build exists to produce that verdict, with evidence.

- A = the Live hub today: `native/overlay` (wry + WKWebView) showing `assets/live-view/hub.html`.
- B = `native/hub-cpui`, a standalone CPUI binary that shows the same queue surface from the same files.

## Scope

In: the hub's queue surface, read from `~/.local/state/feeds/*.json` (wren designs/2026-12-02-queue-feed.md).
- The header with host load and memory (`host.json`), and the load chart with its tag.
- Board (columns from the feed), Up next, Needs you, Answers (`ask {q, n, kind, options}`), Done (the `done` list).
- Rows that expand in place to their detail.
- A light/dark toggle that is visible.
- Redraw when a feed file changes (a folder mtime poll, as `Feeds::poll` in `native/overlay/src/hub_mac.rs`).

Out:
- The stream viewer and session rows. They come over the hub socket, and the hub is one per Mac user. B never binds or dials that socket and never touches the Live app bundle.
- Writes in v1. B is read-only by default. Feed replies move real applications, and the load drag writes `controls.json`.
  - The answer box writes only with `--live-writes`. Its writer must match `feed_reply` in `hub_mac.rs` byte for byte: path, `<ms>-<fnv1a64 hex>.json`, temp then rename.
  - A test under a temp `HOME` proves the match. It never touches the real folders.

## Rules B must keep (William's, from the hub work)

- Mono palette: black and white. Purple only as a small accent, never a tinted background.
- Needs-you reasons are purple in the row and in the open detail; never grey in one place and purple in the other.
- Dark mode: little grey body text; it must read easily.
- No colored side stripe on any row or card.
- Every change is a transition (MO-1): rows expand, numbers and the load line tween. Use `ui.animate` and the theme `motion` token.
- Hide a zero count, such as "Live runs 0".

## Method

1. Spike first. Pin `cpui = "=0.1.3"` from crates.io. In order, check:
   - text quality on Retina in dark mode;
   - 76 items and 100 done rows, with a redraw on a feed change;
   - an expand in place with `animate`;
   - the mono theme and the purple accent, with dark-mode contrast;
   - the feed `icons` strings (check their format first);
   - the load chart with a draggable tag on Canvas, display only.

   A failure is a finding for the report. It does not stop the build.
2. Use stock widgets. Each drop to Canvas or Custom goes into the friction log with the reason.
3. Bad input never crashes B: a missing feed, bad JSON, or a `v` other than 1 shows as one line, as A does.

## Measures (A vs B, same feeds, same window size and state, release builds)

| Measure | How |
|---|---|
| Memory | RSS. For A, sum the host and its WebKit helpers (WebContent, Networking, GPU). |
| Idle CPU | over 60 s, no input |
| CPU on a feed tick | `touch` a feed |
| Cold start | launch to first frame |
| Binary size | release, stripped |
| Scroll frame time | Done list, 100 rows |
| Code size | lines for the same surface |

## Proof

- One `screencapture -l <windowid>` per state, light and dark, A beside B. `shoot.mjs` cannot shoot a native window.
- A fresh-eye review of the B shots against the rules above.

## Deliverable

`native/hub-cpui/REPORT.md` holds:
- the run command and the numbers table;
- the shot pairs;
- the friction log;
- a yes or no on CPUI for the next local app, with reasons.

## Repo constraints

- B is a standalone crate with its own `Cargo.lock`. Never edit `native/overlay`.
- Check that `package.json` `files`, `unshared.json`, CI and `ui-proof.json` neither ship the crate nor break on it.
- Use `cargo build -j 4`, with one release build for the numbers. Stop every app and process you start.
