/**
 * What a page script (`code_eval`) did, and what a replay does with it. Every script a run ran is
 * journaled: one that clicks, sets or sends replays as an act; one that read the run's answer
 * replays as an output. Walk build and outline compile both ask here, so they agree.
 */
import { scriptActs } from "../gates/payment.js";
import { redactText } from "./redact.js";
import type { Action, LocatorHints, ScriptDoes } from "./types.js";

export type ScriptAction = Extract<Action, { kind: "code_eval" }>;

const SENDS = /\bmethod\s*:\s*["'`](POST|PUT|PATCH|DELETE)\b|\bsendBeacon\s*\(/i;
/**
 * Changes the page with no click: a field set, an event, an editor's own API, markup, storage, a
 * scroll, a load. Too wide is safe (a replay does it again); too narrow loses a step.
 */
const SETS =
  /\.(value|checked|selected|selectedIndex|innerHTML|innerText|textContent|scrollTop|scrollLeft|href|disabled|title|style\.\w+)\s*=(?![=>])|\blocation\s*=(?![=>])|\blocation\.(assign|replace|reload)\s*\(|\bset\w*\.call\s*\(|\.(dispatchEvent|setValue|executeEdits|pushEditOperations|setPosition|setSelection|updateOptions|execCommand|insertText|setItem|removeItem|setAttribute|removeAttribute|setProperty|remove|scrollTo|scrollBy|scrollIntoView|focus|blur|play|pause)\s*\(/;
/** Text it puts in the page itself: a replay puts in the same. */
const FIXED_TEXT = /\.value\s*=\s*["'`]|\.(setValue|executeEdits|insertText)\s*\(/;

/** `acts` clicks, submits or sends; `sets` changes the page some other way; `reads` only looks. */
export const scriptDoes = (js: string): ScriptDoes =>
  scriptActs(js) || SENDS.test(js) ? "acts" : SETS.test(js) ? "sets" : "reads";

/** A journaled script's kind: one from before 2026-12-26 was kept only when it acted. */
export const doesOf = (a: ScriptAction): ScriptDoes => a.does ?? "acts";

/** A script that only looked: kept for the build, no act of the run's. */
export const onlyLooked = (a: Action): boolean =>
  a.kind === "code_eval" && a.does === "reads" && !a.as;

const SUBMITS = /\.(submit|requestSubmit)\s*\(|Event\(\s*["'`]submit["'`]/;
const LITERAL = /(["'`])((?:\\.|(?!\1).)*)\1|\/((?:\\.|[^/\n\\])+)\/[a-z]*/g;
/** Says which kind of control, never which one. */
const NO_NAME =
  /^(\*|a|button|input|div|span|li|label|select|option|form|body|main|dialog|tr|td|click|input|change|mouse\w+|pointer\w+|bubbles|\\?[snrtwd][+*]?|\W*)$|^(button|a|input|div)?\[(role|type)=(?!["']?submit)[^\]]*\]$/i;

/**
 * Whether a script may create, send or pay, as a click's own words say it. `final`: the caller's
 * test of those words. A click that names nothing (`buttons[3].click()`) counts: nobody can tell.
 */
export function scriptSends(
  js: string,
  target: LocatorHints | null,
  final: (words: string) => boolean,
): boolean {
  if (scriptDoes(js) !== "acts") return false;
  if (SUBMITS.test(js)) return true;
  if (SENDS.test(js)) return !/graphql|\bquery\b/i.test(js) || /\bmutation\b/i.test(js);
  const words = [
    ...[...js.matchAll(LITERAL)].map((m) => m[2] ?? m[3] ?? ""),
    target?.name ?? "",
    target?.text ?? "",
    target?.id ?? "",
  ].filter((w) => !NO_NAME.test(w.trim()));
  return !words.length || words.some((w) => final(w.replace(/[_-]+/g, " ")));
}

/** No answer: null, "", [], {}, false-y text of them. */
export function isEmpty(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "string") return /^\s*(null|undefined|\[\]|\{\}|"")?\s*$/.test(v);
  return typeof v === "object" && Object.keys(v).length === 0;
}

/** The script as the run keeps it: one that holds a secret is masked, and never replays. */
export function keepScript(
  js: string,
  holdsSecret: (t: string) => boolean,
): { js: string; masked?: true } {
  // Long opaque strings are not secrets here: a script is full of class names and query hashes.
  const opaque = /\b[A-Za-z0-9_-]{40,}\b/g;
  const held: string[] = [];
  const safe = js.replace(opaque, (s) => {
    if (KEY_SHAPE.test(s)) return s;
    held.push(s);
    return `\u0000${held.length - 1}\u0000`;
  });
  const out = redactText(safe);
  if (holdsSecret(js)) return { js: "(it held a stored secret)", masked: true };
  if (out !== safe) return { js: redactText(js), masked: true };
  return { js };
}
const KEY_SHAPE = /^(sk-|gh[pousr]_|github_pat_|xox|eyJ|AKIA|GOCSPX)/;

export interface PickedReads {
  /** Scripts whose answer is an output, and the name it goes by. */
  outputs: Map<Action, string>;
  /** Scripts that only looked: no op. */
  dropped: Set<Action>;
  /** What the person should know: a guessed output, an answer or a step a replay lacks. */
  notes: string[];
}

const PASS = new Set<Action["kind"]>(["note", "submit", "scroll", "pause", "resume"]);
const NAMES = new Set<Action["kind"]>(["read", "records", "code"]);
const MAX_LEFT = 5;

/** `The order rows` → `theOrderRows`; null when nothing is left. */
const nameFrom = (goal: string | undefined): string | null => {
  const s = (goal ?? "")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 5)
    .map((x, i) => (i ? x.charAt(0).toUpperCase() + x.slice(1) : x.toLowerCase()))
    .join("");
  return /^[a-z][a-zA-Z0-9]*$/.test(s) ? s : null;
};

/** A script in a few words, for a note. */
const said = (a: ScriptAction): string => {
  const s = (a.goal ?? a.js).replace(/\s+/g, " ").trim();
  return s.length > 60 ? `${s.slice(0, 60)}…` : s;
};

const sameScript = (a: ScriptAction, b: ScriptAction) =>
  a.js === b.js && JSON.stringify(a.target) === JSON.stringify(b.target);

/** Nothing but looking comes between this script and the next page (or the run's end). */
function endsVisit(a: ScriptAction, after: readonly Action[]): boolean {
  for (const b of after) {
    if (PASS.has(b.kind)) continue;
    if (b.kind === "code_eval") {
      if (sameScript(a, b)) {
        // read again later on this page: that one counts
        if (b.got && !b.got.empty) return false;
        continue;
      }
      if (doesOf(b) === "reads") continue;
    }
    return b.kind === "navigate" || b.kind === "cut";
  }
  return true;
}

/**
 * Which scripts' answers a replay returns. One sent with `as` always is. When a run named no
 * output at all, its answer was read in passing: the scripts that ended a page's visit. A read
 * before a click was looking for the click. `guess: false`: only the named ones.
 */
export function pickReads(acts: readonly Action[], o: { guess?: boolean } = {}): PickedReads {
  const outputs: PickedReads["outputs"] = new Map();
  const dropped = new Set<Action>();
  const notes: string[] = [];
  const scripts = acts.filter((a): a is ScriptAction => a.kind === "code_eval");
  const used = new Set<string>();
  for (const a of acts) {
    if (a.kind === "read" || a.kind === "code") used.add(a.as);
    else if (a.kind === "records") used.add(a.op.as);
  }
  // The same name sent again (a poll, a second look): the last one is the output.
  const last = new Map<string, ScriptAction>();
  for (const a of scripts) if (a.as && !a.masked) last.set(a.as, a);
  for (const [as, a] of last) {
    outputs.set(a, as);
    used.add(as);
  }
  const free = (base: string): string => {
    let n = base;
    for (let i = 2; used.has(n); i++) n = `${base}${i}`;
    used.add(n);
    return n;
  };
  const guess =
    o.guess !== false && !scripts.some((a) => a.as) && !acts.some((a) => NAMES.has(a.kind));
  const answers = (a: ScriptAction) => !!a.got && !a.got.empty;
  acts.forEach((a, i) => {
    if (a.kind !== "code_eval" || outputs.has(a)) return;
    if (guess && answers(a) && !a.masked && endsVisit(a, acts.slice(i + 1))) {
      const as = free(nameFrom(a.goal) ?? "script");
      outputs.set(a, as);
      notes.push(`"${as}" is a guess, the last script read on its page: ${said(a)}`);
    } else if (doesOf(a) === "reads") dropped.add(a);
  });
  for (const a of scripts) {
    if (a.masked && (a.as || doesOf(a) !== "reads"))
      notes.push(
        `a script that held a secret does not replay${a.as ? ` ("${a.as}")` : ""}: ${said(a)}`,
      );
    else if (!dropped.has(a) && FIXED_TEXT.test(a.js))
      notes.push(`a script puts in the same text on each run: ${said(a)}`);
  }
  const left = guess && !outputs.size ? scripts.filter(answers) : [];
  for (const a of left.slice(0, MAX_LEFT))
    notes.push(`a script's answer is not returned (send it with "as" to keep it): ${said(a)}`);
  if (left.length > MAX_LEFT) notes.push(`… and ${left.length - MAX_LEFT} more script answers`);
  return { outputs, dropped, notes };
}
