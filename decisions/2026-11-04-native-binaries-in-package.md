---
title: Native host binaries ship inside the npm package
status: current
date: 2026-11-04
area: Live view
replaces: []
replaced_by: []
covers: [.github/workflows/overlay.yml, package.json]
verified: b16131a
sources: [designs/2026-11-04-overlay-out-of-page.md, WA-1042, 56e770d]
---
## Problem

The Rust overlay host must reach every machine that installs the library, on every OS, with no build step there.

## Options

- One npm package per platform in `optionalDependencies`: several packages, each needs a first manual publish.
- Download on first use: network and trust at run time.
- All platform binaries inside the one package (picked).

## Choice

CI builds the host per platform and the release puts every binary in `assets/overlay/bin` of the one package. Cost: every install carries all platforms, about 0.5 to 2 MB each.

## When to switch

Not recorded. If the binaries grow large enough that install size matters, the per-platform packages are the next option.
