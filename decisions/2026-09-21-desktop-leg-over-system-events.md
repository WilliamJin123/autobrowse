---
title: The desktop is one more leg of a session, driven through System Events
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

Some chores need OS acts: a system setting, a native app, a root command (owner, 09-21: "a computer application with root access").

## Options

A second app was asked for and not built: a leg of the same session lets one journal compile to one workflow across browser, terminal and desktop.

## Choice

The desktop was a leg next to the browser and the terminal. Acts went through System Events, one `osascript` per act, by role and name, never pixels. Root commands ran through one root-owned helper that logs each command before it runs.

## When to switch

Replaced 11-16: agent-desktop took over the accessibility work, and the desktop got its own session with shared steering.
