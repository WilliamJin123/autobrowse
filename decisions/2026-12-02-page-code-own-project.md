---
title: "Page code as its own DOM-typed project, one snippet per call"
status: current
date: 2026-12-02
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/page-world.ts, scripts/gen-page-world.ts, scripts/page-world.grit]
verified: 73dd360
sources: [designs/2026-12-02-page-world.md, commit 588bea8, commit 75bad63, commit 73dd360]
---
## Problem

Page code sat inline in Node files: ~120 calls in 52 files. No DOM lib, so 15 files held hand-written DOM shims and casts. A closure or Node import compiled, then threw `ReferenceError` in the page. tsx `keepNames` added `__name(...)` the page lacks. DOM helpers were copied per file; a fix (82e5c4e, focus in a shadow root) reached one copy.

## Options

Where page code lives:
- A. `DOM` lib in the root tsconfig: Node code compiles against `document`; closures and `__name` still break.
- B. Own project `src/page/` (DOM lib, no Node types), bundled by esbuild into snippets; Node calls by name through a generated typed map: picked (owner).
- C. One shared shim file: hand-written DOM types stay.

How a snippet reaches the page:
- a. Self-contained snippet per call: no state, no global, survives navigation, works under strict CSP and Trusted Types: picked.
- b. Install once per execution context, call by name: a global the site can read; per-context lifecycle; first-call race.
- c. `exposeBinding` / init-script registry: same global; runs before the site.

## Choice

B + a. `pageCall`, `pageCallAll`, `pageWait`, `pageScript`, `pageInit` in `src/browser/page-world.ts` are the only door; `pageRunData` and `pageRunDataOn` run agent-written JS (a walk step, an explore `eval`). `pageInit` runs through [document scripts](2026-12-02-no-patchright-document-hooks.md), never `addInitScript`. A `@main` JSDoc tag puts a function in the main world; patchright gets its `isolatedContext` flag in the method's slot, plain Playwright gets no extra arg. Biome GritQL plugin bans `evaluate` and kin and DOM-global declarations in Node code; the allowlist is empty since 75bad63: every page function lives in `src/page/` (38 files, 164 functions). `page-script.ts`, `page-fn.ts` and `in-page.ts` are deleted. `gen-page-world.ts --check` fails a stale map.

## When to switch

A profile shows snippet parse time in a hot loop: install once per context (b). A page function needs a live DOM object back: a handle API beside the JSON map.
