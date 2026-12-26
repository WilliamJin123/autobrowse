/** A recorded script's answer on replay: a walk's `code_eval` with `as`, and compiled code. */
import { isEmpty, scriptDoes } from "../recorder/scripts.js";
import { type FlowPage, pageWide } from "./flow-api.js";
import { type Hints, locate } from "./locate.js";
import { pageRunData, pageRunDataOn } from "./page-world.js";

/** The run paused to think before it read; a replay does not, so the page gets this long to fill. */
const ANSWER_MS = 10_000;
const POLL_MS = 250;
/** Function source (`() => …`, `async function …`), not an expression or a call of one. */
const FUNCTION = /^\s*(async\s+)?(function\b|(\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>)/;
/** It waits for its own answer: asked once. */
const ASKS = /\bfetch\s*\(|\bXMLHttpRequest\b/;

/**
 * Run `js` and give its answer: a function of the element with `hints`, else an expression or a
 * function on the page. A script that only looks runs again until it has an answer; one that acts runs once.
 */
export async function readScript(
  fp: Pick<FlowPage, "page">,
  s: { js: string; hints?: Hints },
  waitMs = ANSWER_MS,
): Promise<unknown> {
  const js = s.js.replace(/;\s*$/, "");
  const once = (): Promise<unknown> =>
    s.hints && !pageWide(s.hints)
      ? pageRunDataOn(locate(fp.page, s.hints).first(), js, { timeout: waitMs })
      : pageRunData(fp.page, FUNCTION.test(js) ? `(${js})()` : js);
  if (scriptDoes(js) !== "reads" || ASKS.test(js)) return once();
  const until = Date.now() + waitMs;
  for (;;) {
    const late = Date.now() >= until;
    try {
      const v = await once();
      if (late || !isEmpty(v)) return v;
    } catch (err) {
      // `null.textContent`: the page is not there yet
      if (late) throw err;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
