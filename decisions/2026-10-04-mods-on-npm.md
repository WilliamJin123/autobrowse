---
title: "Plugin distribution on npm: data mods by default, code mods need --trust"
status: current
date: 2026-10-04
area: Workflows
replaces: []
replaced_by: []
covers: [src/mods/install.ts, src/mods/pack.ts]
verified: 259e14c7
sources: [designs/2026-10-04-mods.md, designs/2026-10-05-teach-mode.md]
---
## Problem

Walks, screens, fixes and sign-ins one owner taught should reach others without leaking data or widening where a password can be typed.

## Options

- npm: picked; autobrowse already ships there, free search, tarball integrity. Others not recorded.

## Choice

Data kinds first: their interpreters exist and can't run new code. `mods add` verifies hashes and permissions and installs into the owner's `mods/`, never merging into owner files. Code kinds need `--trust` and pass the compile check. A mod can't widen a secret's host binding. `mods pack` scrubs and refuses anything matching a stored credential; publishing is a manual `npm publish`.

## When to switch

Not recorded.
