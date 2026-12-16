---
title: Dock charts keep their hour in sessionStorage
covers:
  - assets/live-view/hub.html f9e132e0b79f3c0b53e973f6fc2f93d8b5aec012
---

## Precedent

- No new UI. The dock's load and memory charts look and behave as before. Only where the page keeps their last hour changed: sessionStorage (memory, survives a reload) instead of localStorage (disk). WA-1765.

## States

| State | Shots (390 light, 390 dark, 1280 light, 1280 dark) |
|---|---|
| Dock with 10 samples | /Users/williamjin/Pictures/ui-proof/autobrowse/dock-hist/390-light-dock.png /Users/williamjin/Pictures/ui-proof/autobrowse/dock-hist/390-dark-dock.png /Users/williamjin/Pictures/ui-proof/autobrowse/dock-hist/1280-light-dock.png /Users/williamjin/Pictures/ui-proof/autobrowse/dock-hist/1280-dark-dock.png |
| After a page reload: series kept | /Users/williamjin/Pictures/ui-proof/autobrowse/dock-hist/390-light-reload.png /Users/williamjin/Pictures/ui-proof/autobrowse/dock-hist/390-dark-reload.png /Users/williamjin/Pictures/ui-proof/autobrowse/dock-hist/1280-light-reload.png /Users/williamjin/Pictures/ui-proof/autobrowse/dock-hist/1280-dark-reload.png |

## Worst case

None: no new data shape. The series keeps the same 240-sample cap.

## Transitions

- Reload: the series comes back from sessionStorage (10 samples before, 20 after the harness adds more). The line folds back on itself in the reload shots because the harness's fake timestamps restart; live samples only move forward.

## Checks

box-fit: 0 overflows (no new text or box). tells: 0 (no new copy).

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/dock-hist/review.md

## Not checked

- The real app (WKWebView) was not restarted to see the WAL shrink; it shrinks when the hub app next quits.
