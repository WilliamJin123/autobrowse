---
title: Overlay drawn in the page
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

A person who watches a headed run must see what the agent sees: the numbered refs, the act's target, the agent's goal and trace.

## Options

- CDP `Overlay.highlightNode`: one node at a time, no text.
- A DOM layer in the page: 80 numbered boxes and a panel.

## Choice

A DOM layer on `<html>`, under a random attribute name, headed only. A page script can see the node; the layer exists only where a person watches. Boxes come from the refs' hints, so the numbers match the prompt.

The layer then had to keep the agent's presses and a person's clicks apart (10-28 to 10-30): both are trusted events, so each act looked up its target and made the panel inert when the target was under it.

## When to switch

Not recorded. It was replaced when the panel's click rules grew past what a page layer can hold.
