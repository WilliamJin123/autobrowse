---
title: "Compile: a recording becomes an outline, then a typed TS module a model may only finish"
covers: [src/compiler/index.ts, src/compiler/finish.ts, src/compiler/structure.ts]
verified: 259e14c7
---
## In one line

`compile` = structure (rules, no model) → polish (model: names, proofs, extra flags) → render (templates, no model). `finish` lets a model close the last mile under tsc + vitest, 3 rounds, or puts the files back.

## The pattern

Ahead-of-time compilation of a trace into source code: record once, replay with no model. An intermediate representation (the outline) is the editable truth; the code is rendered from it. The model is a proposer; the type checker and the test are the judge (generate-and-verify loop). Reference: [Playwright codegen](https://playwright.dev/docs/codegen).

## How it works here

1. **Structure** (`structure.ts`, deterministic). Steps split at the person's notes and at navigations. Typed text becomes a plan field; redacted text becomes a secret fetched by key; a pause becomes a `human` op. A click matching `IRREVERSIBLE_CLICK` (buy, send, delete, publish ...) marks its step irreversible.
2. **Polish** (`polish.ts`, optional model). Proposes names, descriptions, proof reads and extra irreversible flags. The merge keeps every op, field and secret; it can never clear a flag or change what runs.
3. **Render** (`render.ts`, templates). Outline → `index.ts` and `index.test.ts`. Secrets are read outside `fx.run`, so they never enter the journal. `outline.json` is saved beside it: edit it, `rerender`, no model.
4. **Lint** (`lint.ts`). Personal data in the files (address, phone, home folder, the recording's own values) is a hit by place and kind, never by value.
5. **Finish** (`finish.ts`). The model adds plan inputs, splits fill and submit with a `send` gate, adds a proof read and a gate test. It may touch only the module and its test. Each round: write, biome, `dropped()` (a lost dependency fails the round), then `checkCompiled` (tsc + the workflow's test). 3 rounds; a failure or a thrown error restores the originals.

## Edge cases

- **Model reshapes the code.** A later [heal](heal.md) can no longer patch one line; it re-renders and runs `finish` again.
- **No model.** Structure + render still produce a working module; polish and finish are skipped.
- **Hand-written workflow.** No outline: compile, heal and `--apply` never touch it.
- **Round 1 says unchanged.** Status `unchanged`; nothing is written.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Compiler: recording to editable outline to typed TS module, proven by test](../decisions/2026-09-22-compile-to-typed-module.md)
<!-- /used-by -->
