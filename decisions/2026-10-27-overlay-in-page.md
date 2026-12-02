---
title: "Agent overlay as an in-page DOM layer"
status: replaced
date: 2026-10-27
area: Live view
replaces: []
replaced_by: [2026-11-04-overlay-native-window]
covers: []
verified: e1da91b
sources: [designs/2026-10-27-explore-gaps.md, WA-911, e1da91b]
---
## Problem

A person watching a headed run must see what the agent sees: numbered refs, the act's target, the agent's goal and trace.

## Options

- CDP `Overlay.highlightNode`: one node at a time, no text.
- DOM layer in the page: 80 numbered boxes and a panel.

## Choice

A DOM layer on `<html>` under a random attribute name, headed runs only (page scripts can see it). Boxes come from the refs' hints, so numbers match the prompt. 10-28 to 10-30: agent presses and human clicks are both trusted events, so each act looked up its target and made the panel inert when the target was under it.

## When to switch

Not recorded. Replaced when the panel's click rules outgrew what a page layer can hold.
