---
title: "Headed Chrome with a focus-steal guard"
status: replaced
date: 2026-11-25
area: Live view
replaces: []
replaced_by: [2026-11-25-live-view-headless-stream]
covers: []
verified: b16131a
sources: [designs/2026-11-25-headed-focus.md, WA-1445]
---
## Problem

Headed Chrome takes the front at launch and when a site opens a tab or popup.

## Options

- Background launch plus a guard that undoes each steal: picked.
- No visible window (D): rejected; the person must take over in a real window.

## Choice

Launch relay with `open -g`, background first window, pid guard on the activation notification for the session. Own tabs open in the background. Live proof failed: 2-3 of 6 site-caused steals undone; macOS lets Chrome self-activate. Kept as best effort for `window` view.

## When to switch

Switched 11-26: proof failed, so headed can't meet "never takes focus".
