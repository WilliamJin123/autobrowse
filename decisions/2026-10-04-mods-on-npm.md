---
title: Mods ship on npm; data kinds first, code only with --trust
status: current
date: 2026-10-04
area: Workflows
replaces: []
replaced_by: []
covers: [src/mods/install.ts, src/mods/pack.ts]
verified: b16131a
sources: [designs/2026-10-04-mods.md, designs/2026-10-05-teach-mode.md]
---
## Problem

Walks, screens, fixes and sign-ins one owner taught should reach other owners without leaking that owner's data or widening where a password may be typed.

## Options

npm is the registry: autobrowse already ships there, search is free and tarball integrity comes with it. Other registries not recorded.

## Choice

Data kinds first, because their interpreters exist and cannot run new code. `mods add` checks hashes and permissions and copies the mod under the owner's `mods/`; nothing merges into the owner's files. Code kinds need `--trust` and pass the compiled check. A mod cannot widen the hosts a secret may be typed on. `mods pack` scrubs before writing and refuses anything that matches a stored credential; publishing is a person's `npm publish`.

## When to switch

Not recorded.
