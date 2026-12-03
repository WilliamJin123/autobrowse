/**
 * The one door to code that runs in a page (designs/2026-12-02-page-world.md). Page functions
 * live in src/page, a DOM-typed project; scripts/gen-page-world.ts bundles each into a
 * self-contained snippet. Each call sends its snippet: nothing installed, no global, safe
 * after a navigation and under Trusted Types.
 */
import type { BrowserContext, ElementHandle, Frame, Locator, Page } from "playwright";
import { runInEveryDocument } from "./doc-scripts.js";
import { PAGE_FNS, type PageFns } from "./page-world.gen.js";

type Key = keyof PageFns;
type On<O> = { [K in Key]: PageFns[K]["on"] extends O ? K : never }[Key];
type Arg<K extends Key> = PageFns[K]["arg"];
type Result<K extends Key> = Promise<PageFns[K]["result"]>;
/** What page function `K` returns, as Node sees it. */
export type PageResult<K extends Key> = PageFns[K]["result"];
/** Locator calls wait for the element; this caps the wait. */
export interface CallOptions {
  timeout?: number;
}
type Rest<K extends Key> =
  Arg<K> extends undefined ? [arg?: undefined, o?: CallOptions] : [arg: Arg<K>, o?: CallOptions];

/** Patchright's `evaluate` takes a world flag (`isolatedContext`); plain Playwright throws on it. */
const takesFlag = new WeakMap<object, boolean>();
function worldFlag(t: object, method: "evaluate" | "evaluateAll"): boolean {
  const proto = Object.getPrototypeOf(t) as Record<string, unknown>;
  let yes = takesFlag.get(proto);
  if (yes === undefined) {
    yes = /isolatedContext/.test(String(proto[method]));
    takesFlag.set(proto, yes);
  }
  return yes;
}

/** Playwright serializes a page function by `toString()`: the bundle is the function. */
function fnOf(key: Key): (...a: unknown[]) => unknown {
  const f = () => undefined;
  f.toString = () => PAGE_FNS[key].src;
  return f;
}

type Evaluate = (fn: unknown, arg: unknown, ...more: unknown[]) => Promise<unknown>;
type Target = Page | Frame | Locator | ElementHandle;

/**
 * The args after (fn, arg). Patchright: (options, isolated) on Page, Frame, Locator and handle;
 * a non-object in the options slot throws. Plain Playwright: (options) only; a 4th arg throws.
 * Only a Locator call sends options (its wait).
 */
function tailOf(key: Key, t: Target, o: CallOptions | undefined): unknown[] {
  const locator = "first" in t && "evaluateAll" in t;
  const handle = "asElement" in t;
  const opts = locator ? o : undefined;
  if (!PAGE_FNS[key].main || !worldFlag(t, "evaluate")) return opts ? [opts] : [];
  return handle ? [undefined, false] : [opts, false];
}

/** Run page function `key` on a page or frame. */
export function pageCall<K extends On<"page">>(
  target: Page | Frame,
  key: K,
  ...rest: Rest<K>
): Result<K>;
/** Run element function `key` on the element a locator or handle points at. */
export function pageCall<K extends On<"element">>(
  target: Locator | ElementHandle,
  key: K,
  ...rest: Rest<K>
): Result<K>;
export function pageCall(
  target: Target,
  key: Key,
  arg?: unknown,
  o?: CallOptions,
): Promise<unknown> {
  const evaluate = target.evaluate as unknown as Evaluate;
  return evaluate.call(target, fnOf(key), arg, ...tailOf(key, target, o));
}

/** Run elements function `key` on every element a locator finds. */
export function pageCallAll<K extends On<"elements">>(
  target: Locator,
  key: K,
  ...rest: Rest<K>
): Result<K> {
  const [arg] = rest;
  const all = target.evaluateAll as unknown as Evaluate;
  // evaluateAll takes no options; patchright's world flag is its 3rd arg
  const main = PAGE_FNS[key].main && worldFlag(target, "evaluateAll");
  return all.call(target, fnOf(key), arg, ...(main ? [false] : [])) as Result<K>;
}

/** Wait until page function `key` returns a truthy value; resolves with it. */
export async function pageWait<K extends On<"page">>(
  page: Page | Frame,
  key: K,
  arg: Arg<K>,
  o: { timeout?: number; polling?: number | "raf" } = {},
): Promise<Awaited<Result<K>>> {
  const h = await page.waitForFunction(fnOf(key) as never, arg as never, o);
  return (await h.jsonValue()) as Awaited<Result<K>>;
}

/** Page function `key` as a script string: for `addInitScript` and string-only callers. */
export function pageScript<K extends On<"page">>(key: K, ...rest: Rest<K>): string {
  const [arg] = rest;
  return `(${PAGE_FNS[key].src})(${arg === undefined ? "" : JSON.stringify(arg)})`;
}

/** Run page function `key` in the open document and every one the page or context loads after it. */
export function pageInit<K extends On<"page">>(
  target: Page | BrowserContext,
  key: K,
  ...rest: Rest<K>
): Promise<void> {
  // never addInitScript: patchright then rewrites every document (WA-1525, doc-scripts.ts)
  return runInEveryDocument(target, { isolated: `${pageScript(key, ...rest)};` });
}

/**
 * Run JavaScript that is data, not our code: a compiled walk's `js` step (agent-written).
 * Our own page code goes in src/page and through `pageCall`.
 */
export function pageRunData(target: Page | Frame, js: string): Promise<unknown> {
  // main world, as before (in-page.ts): a walk step may read the page's own globals
  const evaluate = target.evaluate as unknown as Evaluate;
  return evaluate.call(
    target,
    js,
    undefined,
    ...(worldFlag(target, "evaluate") ? [undefined, false] : []),
  );
}

/**
 * Run JavaScript that is data on the element a locator finds: an agent's `eval` with a target.
 * `js` is a function source taking the element. Isolated world, as `pageCall`.
 */
export function pageRunDataOn(target: Locator, js: string, o?: CallOptions): Promise<unknown> {
  const f = () => undefined;
  f.toString = () => `(el) => (${js})(el)`;
  const evaluate = target.evaluate as unknown as Evaluate;
  return evaluate.call(target, f, undefined, ...(o ? [o] : []));
}
