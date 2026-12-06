# Hub A (WebKit) vs B (CPUI): report

Design: designs/2026-12-05-hub-cpui-ab.md

## Run

Both apps open on the same feeds (~/.local/state/feeds). A: Autobrowse Live, Careers → Queue, no live pane. B: `target/release/hub-cpui`.
Script: per-process CPU seconds from `ps -o time`, 60 s with no input, then a feed tick (copy and rename careers.json) and 10 s.

## Numbers (2026-12-05 23:20, fair run)

| Measure | A (host + WebKit GPU, WebContent, Networking) | B |
|---|---|---|
| Idle CPU, 60 s | 19.7 s (host 2.8, GPU 6.3, WebContent 10.1, Net 0.5) | 0.16 s |
| Feed tick, 10 s | 2.9 s | 0.03 s |
| RSS | 188 MB (27 + 38 + 113 + 10) | 35 MB |
| Binary | app bundle | 4.2 MB release |
| Cold start, scroll frame time, code size | not measured | not measured |

The first run (A on a live run plus a terminal pane) gave 19.5 s idle. The fair run gives the same. So the live pane is not the cost: A's page burns about a third of a core with nothing to do. That is a bug in A (a repaint loop: dock chart, timers or animations), to find with a WebKit timeline.

## After the idle fix (2026-12-06)

Cause: an endless CSS breath on the working-row badge (`background`, so a style recalc and repaint every frame), and the viewer's tab spinner spinning on every tab at opacity 0.
Fix: 3 breaths, then still; the spinner runs only while a tab loads (ui-proof/2026-12-06-hub-idle.md).

| Measure | A before | A after | B |
|---|---|---|---|
| Idle CPU, 60 s, no runs moving | 14.3 s (19.7 in the fair run) | 1.45 s (host 0.68, GPU 0.68, WebContent 1.11, in a 2.5 s window) | 0.16 s |
| Idle CPU, 60 s, runs moving | — | about 3 s | — |

Decision: stay on A (WebKit). The 150 MB more RSS is accepted (William, 12-06).

## Friction log (CPUI 0.1.3)

- No badge outline, no image corner radius, no muted icon color, no `max_lines` on text.
- A separator inside a row draws horizontal; `resizable` stands in for a vertical one.

## Verdict

CPUI: yes for a small local status app (60× less CPU, 5× less memory).
Not yet for the hub: B has no live viewer, no session rows and no hub socket.
First fix A's idle loop; then measure again before any port.
