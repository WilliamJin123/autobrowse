---
title: A person watches in a headed Chrome window, with a focus guard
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

A headed Chrome takes the front: at launch, and when a site opens a tab or a popup. The person loses the app they were typing in.

## Options

- Launch in the background, then a guard that undoes each steal (picked).
- No visible window (option D): rejected, because the person must be able to take over in a real window.

## Choice

A launch relay with `open -g`, a background first window, and a pid guard on the activation note for the whole session. Our own tabs open in the background.

The live proof failed: 2 or 3 of 6 site-caused steals undone. macOS lets Chrome activate itself. The guard stays as a best effort for the `window` view, and the default moved to the live view the next day.

## When to switch

Switched 11-26: the proof failed, so a headed window cannot meet "never takes focus".
