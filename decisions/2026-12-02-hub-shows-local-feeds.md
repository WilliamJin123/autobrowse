---
title: The hub shows local feed files, and stays up while the host is paused
status: current
date: 2026-12-02
area: Live view
replaces: []
replaced_by: []
covers: [native/overlay/src/hub_mac.rs, assets/live-view/hub.html, src/browser/live-hub.ts]
verified: 9b694e4
sources: [wren designs/2026-12-02-queue-feed.md, designs/2026-11-25-live-view.md]
---
## Problem

On 2026-12-02 the careers queue sent nothing for over 40 minutes, and no screen said why. The hub showed running sessions only. Holds and a paused host lived in logs. A paused host starts no runs, so the hub quit 30 s later and showed nothing.

## Options

Priorities, in order: local reliability, no new server, autobrowse stays generic (it learns no careers or wren words).

- A. Atomic JSON files in one folder (`~/.local/state/feeds/`, one per producer); the hub stats the folder (picked).
- B. The host agent serves SSE; careers posts to it: a new server, and the careers feed dies with the agent.
- C. Through the wren door (prod DB): round trips for local data; no route lists pending runs.
- D. A local pub/sub broker: too much for two producers and one viewer.

Hub lifetime while the host is paused (the owner's pick, 2026-12-02):

- a. Visible only while a person opened it: repeats the 12-02 problem.
- b. `idle()` is false while `host.json` is fresh and paused (picked).
- c. A menu-bar item: a new UI surface.

## Choice

A and b. `tick` stats the feeds folder once a second, as it does `settings.json`. Only on a folder mtime change does it stat each file and read the ones that changed; a removed file goes to the page as null. The page renders feeds by shape (a status line, counts, a queue), never by name, and computes stale on its own clock. A feed with an unknown `v` shows one line. The hub stays up behind the front app while the host is paused; it never raises or takes focus.

WA-1520 (12-02): the sidebar shows the next 5 jobs that can start; the full queue opens in a window sheet. A run names its job with `JOB_REF` (sent as `HubJob.ref`), so a job a run took leaves the queue; the match is by id, and autobrowse still learns no careers words. A job's `url` opens in the default browser through `open-url` (http and https only). That is the page's one way out; it changes no queue.

## When to switch

A remote viewer (phone, web) needs a transport other than local files. Queue control from the hub (reorder, skip) needs a write path the files do not give.
