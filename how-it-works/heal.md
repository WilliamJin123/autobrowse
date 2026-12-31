---
title: "Heal: kept fix, then repairer, then an agent on the one broken act, then a proof run"
covers: [src/agent/heal.ts, src/compiler/patch.ts, src/browser/repair.ts]
verified: 259e14c7
---
## In one line

A broken locator escalates in three rungs: a kept fix (no model), the repairer (model proposes hints, the flow acts), then an agent that does only the broken act. The agent's act replaces that one op; a proof run decides `healed`.

## The pattern

Self-healing test automation with a fallback chain, cheapest first. A failure classifier gates it: only a page that changed shape is the flow's fault. The patch is minimal (one op), then re-verified. Reference: [OpenCLI autofix](https://github.com/jackwener/opencli).

## How it works here

1. **Kept fix** (`fixes.ts`). A repair that worked is stored by flow, goal and the broken hints. The next run tries it first: no 15 s locator wait, no model. A fix that stops working is dropped.
2. **Repairer** (`repair.ts`). A model reads the page's interactive elements and proposes new hints, or a detour click (a new "Continue" screen). The proposal is data, never code. An irreversible op is never repaired (unless `GUARDS` drops `irreversible`); it goes to a person. In any other act, new hints or a kept fix may not press a control with a committing word (`COMMITTING`: buy, pay, send, submit, delete ...), a payment gate word (subscribe, top up ...) or a bare "Continue" beside a card number field, by its hints or its words on the page, unless the recorded control or the goal has a `COMMITTING` word: that counts as no proposal, and the kept fix is dropped. A detour click, proposed or kept, never presses such a control, whatever the goal says.
3. **Classify** (`classifyFailure`). Only `locator` heals. `empty` (no rows), `wall` (sign-in, ban, captcha, 429), `transient` (net::ERR, closed target) and `person` are skipped with the reason.
4. **Locate.** `locateFailure` finds the compiled workflow whose outline has the failed step; `brokenOp` finds the op.
5. **Agent.** One session with the goal "do only this one act", on the page where the flow stopped. It must settle within 30 min (`SETTLE_MS`). `needs-human` pauses for a person; nothing is rewritten.
6. **Mend.** The session is saved as a recording and `structure`d. `replaceOp` swaps that op in the outline and that statement in the source. If tsc + test pass: patched in place, no model. Else: `rerender` + `finish` again.
7. **Prove.** `expect.json` is put back if anything changed it. One proof run; `healed` needs a pass, else `proof-failed`.

## Edge cases

- **Two ops broke.** The proof fails at the next one, which heals on its own run: micro-patches, never a re-explore.
- **Off by default.** Runs only with `AUTO_HEAL` and a model; `autobrowse heal <failure>` runs one by hand.
- **Hand-written flow.** No outline: reported as `no-workflow`, edited by hand.
- **Op unknown.** Status `failed`; `autobrowse repair` it by hand.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Self-healing: an agent patches only the failing step, then re-proves](../decisions/2026-09-21-heal-at-the-break.md)
- [Compile: a recording becomes an outline, then a typed TS module a model may only finish](compile.md) (note)
<!-- /used-by -->
