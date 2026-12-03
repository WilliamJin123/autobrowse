---
title: "File-based status feeds polled by the hub; hub stays up while paused"
status: current
date: 2026-12-02
area: Live view
replaces: []
replaced_by: []
covers: [native/overlay/src/hub_mac.rs, assets/live-view/hub.html, src/browser/live-hub.ts]
verified: dee97c4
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
- b. `idle()` false while `host.json` is fresh and paused: picked (owner).
- c. Menu-bar item: new UI surface.

## Choice

A + b. `tick` stats the folder each second; on mtime change, stats each file and reads changed ones; removed = null. Page renders by shape (status, counts, queue), never by name; computes staleness on its own clock; unknown `v` shows one line. Hub stays behind the front app, never takes focus. WA-1520: sidebar shows next 5 startable jobs, full queue in a sheet; runs tag `JOB_REF` (`HubJob.ref`) so taken jobs leave the queue, matched by id. Job `url` opens via `open-url` (http/https only), read-only. WA-1530: a feed and a run carry `topic` (`AUTOBROWSE_TOPIC`); the hub filters both by topic, the polling unchanged.

## When to switch

Remote viewer (phone, web): needs a network transport. Queue control (reorder, skip): needs a write path.
