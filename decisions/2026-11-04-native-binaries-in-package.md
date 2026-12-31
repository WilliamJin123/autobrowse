---
title: "Prebuilt native binaries for every platform in one npm package"
status: current
date: 2026-11-04
area: Live view
replaces: []
replaced_by: []
covers: [.github/workflows/overlay.yml, package.json]
verified: 259e14c7
sources: [designs/2026-11-04-overlay-out-of-page.md, WA-1042, 56e770d]
---
## Problem

The Rust overlay host must reach every install on every OS with no local build.

## Options

- Per-platform packages in `optionalDependencies`: several packages, each needs a manual first publish.
- Download on first use: network and trust at runtime.
- All binaries in one package: picked.

## Choice

CI builds the host per platform; the release bundles every binary in `assets/overlay/bin`. Cost: every install carries all platforms, ~0.5-2 MB each.

## When to switch

Not recorded. If install size starts to matter: per-platform packages.
