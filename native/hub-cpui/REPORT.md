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

## Friction log (CPUI 0.1.3)

- No badge outline, no image corner radius, no muted icon color, no `max_lines` on text.
- A separator inside a row draws horizontal; `resizable` stands in for a vertical one.

## Verdict

CPUI: yes for a small local status app (60× less CPU, 5× less memory).
Not yet for the hub: B has no live viewer, no session rows and no hub socket.
First fix A's idle loop; then measure again before any port.
