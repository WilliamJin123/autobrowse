---
title: Settings live in settings.json; the env file keeps secrets only
status: current
date: 2026-10-26
area: Run and change
replaces: []
replaced_by: []
covers: [src/app/settings-file.ts, src/app/config.ts]
verified: b16131a
sources: [designs/2026-10-26-settings-file.md]
---
## Problem

The env file held secrets and plain settings together, so a settings change touched a file of secrets.

## Options

A config library (c12, zod-config) was rejected: it brings layers, watchers and formats this does not use; the merge is one loop over one schema.

## Choice

`settings.json` holds the settings that are not secrets. A secret is known by its name's ending (`TOKEN`, `KEY`, `SECRET` and so on), not by a list that would rot. The file fills `process.env` before the env file loads, so the rest of the code still reads one env. Order: the process env, then this file, then the env file, then the default. A secret-shaped or unknown name stops the boot. Each value is checked by its field's zod check. The file is read once at boot; `limits.json` is the exception and is read again on change.

## When to switch

Not recorded.
