---
title: "Config in settings.json (zod-validated); env file for secrets only"
status: current
date: 2026-10-26
area: Run and change
replaces: []
replaced_by: []
covers: [src/app/settings-file.ts, src/app/config.ts]
verified: 259e14c7
sources: [designs/2026-10-26-settings-file.md]
---
## Problem

The env file mixed secrets and plain settings, so a settings change touched a file of secrets.

## Options

- Config library (c12, zod-config): rejected; layers, watchers and formats this doesn't need. The merge is one loop over one schema.

## Choice

`settings.json` holds non-secret settings. Secrets are detected by name suffix (`TOKEN`, `KEY`, `SECRET`, ...), not an allowlist that would rot. The file populates `process.env` before the env file loads, so code still reads one env. Precedence: process env > `settings.json` > env file > default. A secret-shaped or unknown name aborts boot; each value is zod-validated. Read at boot, except `notify` (per ask; the file wins) and the overlay's island corner; `limits.json` is hot-reloaded.

## When to switch

Not recorded.
