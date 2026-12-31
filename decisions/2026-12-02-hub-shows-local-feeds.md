---
title: "File-based status feeds polled by the hub; hub stays up while paused"
status: current
date: 2026-12-02
area: Live view
replaces: []
replaced_by: []
covers: [native/overlay/src/hub_mac.rs, assets/live-view/hub.html, src/browser/live-hub.ts]
verified: 259e14c7
sources: [wren designs/2026-12-02-queue-feed.md, designs/2026-11-25-live-view.md]
---
## Problem

12-02: careers queue sent nothing for 40+ min, no screen said why. Hub showed running sessions only; a paused host starts no runs, so the hub quit after 30 s.

## Options

Transport:
- A. Atomic write-rename JSON per producer in `~/.local/state/feeds/`; hub stats the folder: picked.
- B. Host agent serves SSE: new server; feed dies with the agent.
- C. Via wren door: round trips for local data; no pending-runs route.
- D. Local pub/sub broker: overkill for two producers, one viewer.

Lifetime while paused:
- a. Visible only when opened: repeats the incident.
- b. `idle()` false while `host.json` is fresh and paused (not by the owner's own pause): picked (owner).
- c. Menu-bar item: new UI surface.

## Choice

A + b. `tick` stats the folder each second; on mtime change, stats each file and reads changed ones; removed = null. Page renders feeds by shape (status, counts, queue), by name only for the `host` panel; computes staleness on its own clock; unknown `v` shows one line. Hub stays behind the front app, never takes focus. A feed opens in an explorer (WA-1548); runs tag `JOB_REF` (`HubJob.ref`) so a taken job shows as running, matched by id. Job `url` opens via `open-url` (http/https only). Answers and item actions return as local files. WA-1530: a feed and a run carry `topic` (`AUTOBROWSE_TOPIC`); the hub filters both by topic, the polling unchanged.

## When to switch

Remote viewer (phone, web): needs a network transport. Queue reorder: needs more than the per-item write path.
