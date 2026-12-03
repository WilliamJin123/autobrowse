# Page world: page code as its own typed project

2026-12-02. WA-1522. Status: done (all 5 slices, 12-03). From peer wren v2; William, quoted by the peer: "Sure b makes sense idrc just fix it make sure alle xisting flows work etc".

## Problem

Code that runs in the page lives inside Node files.
- The Node project has no DOM lib. About 15 files declare their own `document`, `window`, `location` or `navigator`, plus about 13 hand-written `El` types. Each is a guess at the DOM, held by casts.
- A page function can read a Node closure or import by mistake. It compiles, then throws `ReferenceError` in the page.
- tsx (esbuild `keepNames`) wraps inner named functions in `__name(...)`. The page has no `__name`. `page-script.ts` patches this per call site.
- One DOM helper is copied per file. 82e5c4e fixed focus in a shadow root in one copy (`hasFocus`, Hands). Copies elsewhere stay wrong.
- Three part-fixes exist side by side: `page-script.ts` (`__name`), `page-fn.ts` (`new Function` from a string; 3 importers) and `in-page.ts` (main world; 5 importers).
- `in-page.ts` passes 4 args to `evaluate`. Plain Playwright 1.63 throws "Too many arguments" on a 4th arg (`assertMaxArguments(arguments.length, 3)` in playwright-core). The `in-page.ts` header says it "ignores" the arg; that is wrong.

Size (rough greps; they size the work only): ~120 page calls in ~52 files, ~20 string scripts. 99 of 177 browser routes run page code.

One smaller fault rides along, in its own commit:
- A guard refusal (`FieldSwapped`, `SecretLeak`, `WrongSecretBox`) reports `flow_broken`. Its hint says "repair the flow"; the cause is our guard.

## Target state

- `src/page/` is its own TS project: lib `ES2023` + `DOM` + `DOM.Iterable`, no `@types/node`. All our code that runs in a page lives there.
- One file per area (`hands.ts`, `x.ts`, `reddit.ts`, …). Shared helpers once in `src/page/dom.ts`: deep active element (shadow roots), field print, field value, visible text.
- `scripts/gen-page-world.ts` bundles each exported function with esbuild (`keepNames: false`, so no `__name`) into one self-contained snippet. It writes `src/browser/page-world.gen.ts`: the snippets plus a typed map.
- Node code reaches the page only through `src/browser/page-world.ts`:

| Door | Runs | On |
|---|---|---|
| `pageCall(target, name, arg?, {timeout}?)` | one page or element function | Page, Frame, Locator, ElementHandle |
| `pageCallAll(locator, name, arg?)` | an elements function on every match | Locator |
| `pageWait(page, name, arg, {timeout, polling})` | a page function until it is truthy | Page, Frame |
| `pageScript(name, arg?)` | a string, for `addInitScript` and CDP `Runtime.evaluate` | — |
| `pageInit(target, name, arg?)` | a page function in each new document | Page, BrowserContext |
| `pageRunData(target, js)` | agent-written walk JS (`op.js`): data, not our code; main world | Page, Frame |

- The gate fails when the map is stale, and when Node code reaches the page any other way (Decision 5).
- `page-script.ts`, `page-fn.ts`, `in-page.ts`, the document shims, the `El` types and the per-file DOM copies are gone after the last slice.

## Decision 1: where page code lives and how it is typed

| Option | Fixes | Leaves | Cost |
|---|---|---|---|
| A. Add `DOM` to the root tsconfig | the shims and casts | Node code can touch `document` and compile; closures and `__name` still break | one line |
| **B. Page world (picked)** | shims, casts, closures, Node imports in page code, `__name`, one helper copy | a generator and a gate guard to keep | one new project, all call sites move |
| C. One shared shim file | per-file `El` copies | hand-written DOM types, casts, closures, `__name` | small |

Priorities, ranked: 1) a page bug fails the gate, not a live run; 2) no global a site can see; 3) cost per call. Only B meets 1. William chose B (quoted above).

Why custom code: no library types and bundles page functions for Playwright. The vetted parts carry the work: esbuild bundles, the TS checker reads the types.

## Decision 2: how a snippet reaches the page

| Option | For | Against |
|---|---|---|
| **a. Self-contained snippet per call (picked)** | no state; works after a navigation; nothing on `window`; works under strict CSP + Trusted Types | sends 1–5 KB per call over local CDP; V8 parses it each time (estimate: under 1 ms) |
| b. Install once per execution context, call by name | smaller calls | a name on `window` the site can read (main world); must track each new context (navigation, frame, isolated world); a race on the first call |
| c. `exposeBinding` / init script registry | survives navigation | the same visible global; init scripts run before the site and change its timing |

The task text said "installs once per execution context". I took (a): it has no lifecycle to get wrong and no global. Switch to (b) only if a profile shows parse time in a hot loop.

How (a) works:
- The generator emits each function as an IIFE that returns the function.
- `pageCall` passes Playwright a function object whose `toString()` returns that IIFE. Both libraries serialize a function by `toString()`, so the bundle runs as the page function.
- The page function gets one argument: an object or a value. A second parameter gets `undefined`.
- An element function gets the element first, as `locator.evaluate` does; the arg is second.
- Proof: `test/page-world.test.ts`, on both libraries, on a strict-CSP + Trusted Types page: page, element and handle calls, no new global, the world flag, shadow focus, walk JS in the main world.

## Decision 3: types across the line

- The Node project never imports `src/page/*.ts`; it would need the DOM lib.
- The generator reads each export with the TS checker (precedent: `scripts/gen-flow-inputs.ts`). It expands each arg and result type to a JSON shape and writes it into the map.
- An element function's first parameter is `Element` or a subtype. The map drops it and marks the entry `on: "element"`.
- Args and results cross as JSON. One exception: an `Element` arg crosses as a Playwright `ElementHandle` (Hands compares the element it holds with the one under a locator).
- Any other DOM type in an arg or a result fails the generator.

One map entry and one call:

```ts
"hands.scrollsPage": { on: "page"; arg: { x: number; y: number }; result: boolean };
const free = await pageCall(page, "hands.scrollsPage", { x: 40, y: 300 }); // boolean
```

## Decision 4: main world vs isolated world

- Patchright runs code in an isolated world by default; the page cannot see it. A JSDoc tag `@main` on an export puts that function in the page's own world (code the page must see or call: a clipboard catch, the recorder's observer).
- Init scripts (`pageInit`) always run in the main world. `hands.pointerDot` keeps `window.__handsDot` there, as before.
- `pageCall` sends the world flag only where the library takes it. Checked in each library's `coreBundle.js` (1.63):

| Method | Patchright args | Plain Playwright args |
|---|---|---|
| Page / Frame `evaluate` | (fn, arg, options, isolated) | (fn, arg, options); a 4th throws |
| Locator `evaluate` | (fn, arg, options, isolated) | (fn, arg, options) |
| JSHandle / ElementHandle `evaluate` | (fn, arg, options, isolated) | (fn, arg, options) |
| Locator `evaluateAll` | (fn, arg, isolated) | (fn, arg) |
| Frame `$$eval` | (selector, fn, arg, isolated) | (selector, fn, arg) |
| Page `$eval` / `$$eval` | (selector, fn, arg); no flag | (selector, fn, arg) |

- A non-object in the options slot throws "Too many arguments" in patchright. A handle call with `@main` sends `(undefined, false)`.
- `pageCall` finds the flag by reading the method's source for `isolatedContext`, once per prototype.

## Decision 5: the guard

- `pnpm gen:page` writes the map. `pnpm lint` runs `gen-page-world.ts --check`: a stale map fails.
- `typecheck` adds `tsc -p src/page --noEmit`.
- A Biome GritQL plugin (`scripts/page-world.grit`), at error level, fails Node code that:
  - calls `evaluate`, `evaluateAll`, `evaluateHandle`, `waitForFunction`, `addInitScript`, `$eval` or `$$eval`;
  - sends CDP `Runtime.evaluate` or `Runtime.callFunctionOn` (page code goes as `pageScript(...)`);
  - builds code with `new Function`;
  - declares `document`, `window`, `location` or `navigator` (`const`, `var`, `let`), or any `declare global`.
- Scope: `src/**`. Out: `src/page/**`, `page-world.ts`, `src/**/*.test.ts`. `test/` and `ui/` (a DOM project) are not linted by it.
- Files not yet moved sit in an allowlist in `biome.json`. Each family commit removes its files. The list is empty after the last slice.

## Hold rule (changed 12-02 after review)

Agreed first with wren v2: a newer build voids a hold that our own code caused. Review showed the key cannot see its own case:
- reddit@wren: three `ours` failures 17:58–18:03Z, held at 18:04Z, signed in at 18:08Z. 82e5c4e was committed at 18:11Z. The fix ran from the working tree; HEAD had not moved, so no build key would have changed.
- On the desk the build only moves with an npm release.
- An `ours` hold (nothing typed) climbs 1 → 60 min and is never strict. The real cost was minutes.

| Option | For | Against |
|---|---|---|
| A. Void by build, once per cause | automatic after a release | blind to an uncommitted fix; needs a build field, a once-per-cause record and a "reaches a person" flag per account |
| **B. `login --past-hold` (picked)** | one explicit, logged try; works for a working-tree fix | a person or agent runs it |
| C. No hold for `ours` | nothing to wait for | a broken flow loads the sign-in page on every run |

- `autobrowse login <name> --past-hold` tries once past any hold. The tries log keeps `override: "past-hold"`.
- A success clears the hold, as today. A failure sets the next rung, as today.
- It never runs by itself. An account whose sign-in sends a push to a phone (google@wren) gets a push for each such try.

## Error code

- `FieldSwapped`, `SecretLeak` and `WrongSecretBox` map to `guard_stopped`: status 500 (our code stopped, not the site), exit code 70 (internal software error), not retryable.
- The name keeps clear of `gate_refused` (a person said no).
- `FlowFailed` and `LoginFailed` take `{ cause }`. `codeOf` walks the cause chain, as `failureOf` does.
- New code in `ErrorCode` (`src/ui/http.ts`), `HINTS`, `STATUS` and `exitCodeOf`.
- Hint: "a guard stopped the act before a secret could go to the wrong place: read the failure record; the flow or Hands needs a fix, not a repair of the site steps".

## Proof

- Gates: lint (with the guard and `--check`), both typechecks, unit tests.
- Live, serial, before (fa6001a) and after each slice: one read per page-code family (`scratchpad/pw/smoke.mjs`, session scratchpad).
- Before: 17 of 19 routes work. "x people" and "youtube transcript" fail before; the rule below cannot prove them.
- Hands types into a live field (field print, deep focus). Planned: a fresh reddit@wren sign-in. A new profile meets Reddit's reCAPTCHA on every page, so the proof types into Wikipedia's search box through explore `fill` instead.
- Slice 1 after run: 17 of 19, the same two fail, every output shape unchanged. Explore `fill` typed "Page world isolation test" into Wikipedia search; the field held it exactly.
- Found on the way: reddit's signed-in screen matched the reCAPTCHA page (no Log In link there), so `login` said "signed in" on a signed-out profile. The screen now also hides the challenge heading.
- LinkedIn stays paused (11-28, all LinkedIn held). LinkedIn page code is proven by unit tests and fixture pages only.
- Write routes: a dry act where the flow has one; else fixture pages. No post goes live for this proof.
- A route that worked before and fails after blocks the push.

## Slices

1. The page project, generator, the doors, the guard at error level with the full allowlist, `dom.ts` helpers. Hands moves first.
2. One family per commit: x, reddit, instagram + threads, tiktok, fb, pinterest, youtube, loom, linkedin, explore, film + recorder + session + the rest. Each removes its files from the allowlist, with a live after run.
3. Last: delete `in-page.ts`, `page-script.ts` and `page-fn.ts`; the allowlist is empty.
4. `login --past-hold` (own commit). 5. `guard_stopped` (own commit).

Status (12-03):
- 1: 388fd4a. 2: x 04147a7; reddit, instagram + threads, tiktok, fb, pinterest/youtube/loom, linkedin d3aa280, explore, the rest 8ad119a; batch B 2c56a61, 8bda5c8; batch C 75bad63 (sign-in, terminal, payment, probe, walk eval). The allowlist is empty.
- 3: fa45c5d. `page-fn.ts` went in 8bda5c8.
- 4: `autobrowse login <name> --past-hold`; skill `accounts.md` says when.
- 5: `guard_stopped`, status 500, exit 70.
- Each batch: live smoke, same results as before. Known fails on the old code too: x people (cap), threads following, tiktok following, google reviews ("newest" menu), linkedin posts `state`.

## Risks

- A string script that moves into a page function changes world (main → isolated) unless tagged `@main`. Each family commit checks every moved call for page globals.
- Snippet size: each call sends its whole bundle. A helper that pulls in a large import grows every call that uses it.
- LinkedIn changes ship without a live run.
- The two routes that fail before stay unproven by the before/after rule.

## Not done

- No change to what any flow reads or does. Same selectors, same outputs.
- No new page features.

## Decision log

- 2026-12-02: B, snippet per call, types expanded by the generator, `@main` tag.
- 2026-12-02: goldfish review: 43 findings across 3 reviewers (some overlap), 34 applied, 9 rejected. Applied: the world-flag table (handle bug fixed in code, test added), walk JS kept in the main world, the doors and the handle-arg exception, guard scope widened to CDP and `new Function`, error mode with an allowlist, `page-fn.ts` and `in-page.ts` in scope, Risks, the two routes that fail before. Hold rule changed from void-by-build to `--past-hold` (the key could not see an uncommitted fix). Rejected: count disputes, `types.ts` rule (dropped), a second pointer dot (init scripts never run on the current document), the hold-field asks (moot). Open: none.
- 2026-12-03: done. Batch C found `explore --port --headed`: commander took `--headed` as the port; the session failed after its live view opened and stayed up as a blank pane. `--port` now takes a whole port only; a failed start closes its browser and live view.
