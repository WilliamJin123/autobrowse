---
title: "Desktop automation as a session leg via System Events"
status: replaced
date: 2026-09-21
area: Workflows
replaces: []
replaced_by: [2026-11-16-desktop-sessions-on-agent-desktop]
covers: []
verified: b16131a
sources: [designs/2026-09-21-desktop-leg.md]
---
## Problem

Some chores need OS-level acts: system settings, native apps, root commands.

## Options

- A separate desktop app: asked for, not built.
- A desktop leg in the same session: picked; one journal compiles to one workflow across browser, terminal and desktop.

## Choice

Acts via System Events, one `osascript` per act, addressed by AX role and name, never pixels. Root commands through one root-owned helper that logs each command before it runs.

## When to switch

Replaced 11-16: agent-desktop took over the accessibility work, with its own session and shared steering.
