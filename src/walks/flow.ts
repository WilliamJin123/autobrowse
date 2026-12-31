/**
 * One interpreter for every walk: a `WalkSpec` becomes a screens walk
 * (`browser/screens.walk`). A screen is on when the page has its URL shape
 * and landmarks and the screens it comes after are done; its ops run with
 * the runner's own `act`, so repair, gates and pacing are the same as any
 * flow's. A page no screen knows goes down the runner's ladder (learned
 * screens, then the reader), then to a person.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  LoginFailed,
  passwordOf,
  personStep,
  type SignInContext,
  throughProvider,
} from "../auth/login.js";
import {
  type CodeBox,
  enterCode,
  fillVars,
  pickAccount,
  retypePrevious,
  type SignInState,
  secondStep,
  signInVars,
  solveCaptcha,
  tryPasskey,
  typePassword,
} from "../auth/sign-in-kit.js";
import type { SecretValues } from "../auth/signup.js";
import { runCode } from "../browser/code.js";
import { type Fetched, fetchFile } from "../browser/download.js";
import { type BrowserFlow, defineFlow, type FlowPage } from "../browser/flow.js";
import { type Fell, ladder, type Rung, RungBroke, type Strategy } from "../browser/ladder.js";
import type { Hints } from "../browser/locate.js";
import { OPTIONS, optionsIn, ROWS, squash } from "../browser/pick.js";
import { checkRows, type RecordsOp, type Row, readRecords } from "../browser/records.js";
import { isOn, lookAt, type PageLook, type Screen, walk } from "../browser/screens.js";
import { readScript } from "../browser/script.js";
import { NeedsHuman } from "../browser/session.js";
import { heldOther, type SecretSink } from "../deps/sink.js";
import { samePage, shows } from "./build.js";
import {
  ineligible,
  listenCalls,
  nextCalls,
  offNow,
  runLegs,
  type SeenCall,
  strategyOf,
  traceLegs,
  usableCalls,
  type WalkCalls,
} from "./calls.js";
import {
  checksOf,
  FIELD_REF,
  LOGIN_WALK,
  MAX_DEPTH,
  MAX_EACH,
  type ProfileFieldName,
  RELATIVE_DAY,
  regexOf,
  type ScreenSpec,
  typesSecret,
  type WalkField,
  type WalkOp,
  type WalkSpec,
  type WalkValue,
} from "./spec.js";

export interface WalkDeps {
  /** Placed secrets by name (`google.password`, `code`); missing: a person types it. */
  secrets?: SecretValues;
  /** Where `keep` puts what it reads; missing: a person keeps it. */
  sink?: SecretSink;
  /** Another walk, for a `walk` op. */
  load?(site: string, name: string): WalkSpec | null;
  /** The runner's profile field (`--profile`); missing or null: a person types it. */
  profile?(field: ProfileFieldName): Promise<string | null>;
  /** A field with no value and no default (a terminal asks); missing or null: a person types it. */
  ask?(field: WalkField, goal: string): Promise<string | null>;
  now?(): Date;
  /** A records op whose rows fail the check, re-written on this page; missing or null: the run fails. */
  rewrite?(fp: FlowPage, op: RecordsOp): Promise<{ op: RecordsOp; rows: Row[] } | null>;
  /** The walk changed (a re-written records op): keep it. */
  save?(spec: WalkSpec): void;
  /** This walk's request legs on this profile (walks/calls.ts); missing: the walk never learns them. */
  calls?: { load(): WalkCalls | null; save(calls: WalkCalls | null): void };
  /** The page markup a records op read, kept beside its rows; never in the journal. */
  archive?(as: string, html: string): void;
  /** An `ai` op's model call: the prompt with its reads filled in, the answer back. */
  ai?(op: Extract<WalkOp, { kind: "ai" }>, prompt: string): Promise<string>;
  /** Where a `download` op's file goes; the answer (a path, a ref) is read under its `as`. Missing: a temp file. */
  download?(as: string, file: Fetched): Promise<string>;
  /** A login walk's sign-in: the credential, its codes, and the kit's state across screens. */
  signIn?: { ctx: SignInContext; state: SignInState };
  /** How the walk fails on a page it does not know, or stuck; default: to a person. */
  fail?(reason: string): never;
}

/** Ops that only look: every other op is an act (walks/calls.ts). */
const LOOKS = new Set<WalkOp["kind"]>([
  "see",
  "read",
  "records",
  "ai",
  "captcha",
  "walk",
  "each",
  "scroll",
]);

/** A run given `submit=false` stops here, before its first irreversible op: a dry run up to the send. */
class Held extends Error {}

const tempDownload = async (as: string, file: Fetched): Promise<string> => {
  const dir = join(tmpdir(), "autobrowse-downloads");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${Date.now()}-${as}-${file.name}`);
  writeFileSync(path, file.buffer);
  return path;
};

/** Model calls one run may make, nested walks included. */
export const AI_CALLS = 20;
/** Rows as JSON in an `ai` prompt, at most. */
const AI_ROWS_CHARS = 20_000;
/** How long a `see` waits for the page to show what it names. */
const SEE_MS = 15_000;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A plan value as rows: a JSON array (objects as they are, the rest as `{ item }`), else one `{ item }` per line. */
export function listed(text: string): Row[] {
  const t = text.trim();
  if (t.startsWith("[")) {
    try {
      const a = JSON.parse(t) as unknown[];
      return a.map((v) =>
        v && typeof v === "object"
          ? Object.fromEntries(
              Object.entries(v).map(([k, x]) => [
                k,
                x == null ? null : typeof x === "string" ? x : JSON.stringify(x),
              ]),
            )
          : { item: String(v) },
      );
    } catch {
      // Not JSON after all: lines.
    }
  }
  return t
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((item) => ({ item }));
}

/** A nested walk's rows, as JSON text in one field each. */
const jsonOf = (records: Record<string, Row[]>): Row =>
  Object.fromEntries(Object.entries(records).map(([k, v]) => [k, JSON.stringify(v)]));

/** `today+3d` → that day, as `YYYY-MM-DD` or `MM/DD/YYYY`; any other default is the text. */
export function resolveDefault(d: string, now: Date): string {
  const m = RELATIVE_DAY.exec(d);
  if (!m) return d;
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + Number(m[1]));
  const yyyy = String(day.getFullYear());
  const mm = String(day.getMonth() + 1).padStart(2, "0");
  const dd = String(day.getDate()).padStart(2, "0");
  return m[2] === "MM/DD/YYYY" ? `${mm}/${dd}/${yyyy}` : `${yyyy}-${mm}-${dd}`;
}

/** Plan values by field key; a field left out gets its default (v1: the example the run typed). */
export type WalkInput = Record<string, string | undefined>;

export interface WalkOutput {
  /** The goal screen reached. */
  goal: string;
  /** What `read` and `ai` ops took, by `as`. */
  read: Record<string, string>;
  /** What `records` ops took, by `as`. */
  records: Record<string, Row[]>;
  /** `ai` calls made. */
  aiCalls: number;
  /** Env names `keep` put in the sink; never the values. */
  kept: string[];
  /** Screens acted on, in order, nested walks included. */
  screens: string[];
  /** Given `submit=false`: the irreversible op it stopped before, not done. */
  held?: string;
  /** Which way answered: the site's own calls (`cookie`) or the screens (`ui`). */
  via?: Strategy;
  /** Each way that broke before it, and why. */
  fell?: Fell[];
  /** After a UI run: legs learned, or why none. */
  learned?: string;
}

/** A look is fresh this long: every screen's check in one pass shares it. */
const LOOK_MS = 250;
/** How long after its ops a screen's page gets to change before the walk looks anyway. */
const MOVE_MS = 5_000;

export const walkFlowName = (spec: Pick<WalkSpec, "name">): string => `walk-${spec.name}`;

/** Goal first, then the screens with the most to check: the most specific match wins. */
const ordered = (screens: readonly ScreenSpec[]): ScreenSpec[] =>
  [...screens].sort(
    (a, b) => Number(!!b.goal) - Number(!!a.goal) || b.landmarks.length - a.landmarks.length,
  );

/** A login walk: goal first, then file order (the site's screens, then the kit's). */
const fileOrder = (screens: readonly ScreenSpec[]): ScreenSpec[] =>
  [...screens].sort((a, b) => Number(!!b.goal) - Number(!!a.goal));

export const isLoginWalk = (spec: Pick<WalkSpec, "name">): boolean => spec.name === LOGIN_WALK;

/** Matches nothing: a shown hint whose credential value is absent. */
const NEVER: Hints = { css: ":not(*)" };

/**
 * A data screen's checks as a code screen's: `at`, `shows`, `hides`, `says`. A sign-in's
 * `vars` fill `{username}` and the rest; a hint naming an absent one never matches.
 */
const recognizer = (
  s: ScreenSpec,
  vars: Readonly<Record<string, string>> = {},
): Pick<Screen, "at" | "shows" | "hides" | "says"> => {
  const shown = (s.shows ?? []).map((h) => fillVars(h as Hints, vars) ?? NEVER);
  const hidden = (s.hides ?? []).flatMap((h) => fillVars(h as Hints, vars) ?? []);
  return {
    ...(s.at ? { at: regexOf(s.at) } : {}),
    ...(shown.length ? { shows: shown } : {}),
    ...(hidden.length ? { hides: hidden } : {}),
    ...(s.says ? { says: regexOf(s.says) } : {}),
  };
};

/** The page is this screen by every check it names; a screen that names none is no page. */
export async function onScreen(fp: FlowPage, s: ScreenSpec): Promise<boolean> {
  if (!checksOf(s)) return false;
  const bare = s.url === null && !s.landmarks.length;
  return isOn(
    {
      name: s.name,
      looks: s.looks,
      ...recognizer(s),
      is: async () => bare || shows(s.url, s.landmarks, await lookAt(fp.page)),
    },
    { fp },
  );
}

/** An `ai` op: its prompt with reads, rows and plan values filled in, sent to the model. */
async function askModel(
  op: Extract<WalkOp, { kind: "ai" }>,
  out: WalkOutput,
  deps: WalkDeps,
  plan: (key: string) => Promise<string>,
): Promise<string> {
  if (!deps.ai) throw new Error(`${op.goal}: no model here for an ai step`);
  if (++out.aiCalls > AI_CALLS)
    throw new Error(`${op.goal}: more than ${AI_CALLS} ai calls in one run`);
  let prompt = op.prompt;
  for (const m of [...op.prompt.matchAll(FIELD_REF)]) {
    const k = m[1] as string;
    const v =
      out.read[k] ??
      (out.records[k] ? JSON.stringify(out.records[k]).slice(0, AI_ROWS_CHARS) : await plan(k));
    prompt = prompt.split(m[0]).join(v);
  }
  return deps.ai(op, prompt);
}

async function walkSpec(
  fp: FlowPage,
  spec: WalkSpec,
  input: WalkInput,
  deps: WalkDeps,
  out: WalkOutput,
  depth: number,
  fresh = depth === 0,
  used?: Map<string, string>,
  /** Acts done so far, `open` among them: a call made before the first is the start page's own. */
  acts?: { n: number },
): Promise<string> {
  const fields = new Map(spec.fields.map((f) => [f.key, f]));
  const handled = new Set<string>();
  let seen: { at: number; url: string; look: PageLook } | null = null;
  const look = async (): Promise<PageLook> => {
    const url = fp.page.url();
    if (seen && seen.url === url && Date.now() - seen.at < LOOK_MS) return seen.look;
    const l = await lookAt(fp.page);
    seen = { at: Date.now(), url, look: l };
    return l;
  };

  const now = deps.now?.() ?? new Date();
  // a sign-in's `{username}`, `{address}`, `{phoneTail}`: for its hints and its clicks
  const vars = deps.signIn ? signInVars(deps.signIn.ctx) : {};
  /** Asked once per run: a field filled twice (a fill, then a click on it) is one answer. */
  const asked = new Map<string, string>();
  const fieldValue = async (key: string, goal: string): Promise<string> => {
    const f = fields.get(key);
    const given =
      input[key] ??
      vars[key] ??
      asked.get(key) ??
      (f?.default !== undefined ? resolveDefault(f.default, now) : undefined) ??
      // A v1 walk ran on the example; a v2 one asks.
      (spec.version === 1 ? f?.example : undefined) ??
      (f && deps.ask ? ((await deps.ask(f, goal)) ?? undefined) : undefined);
    if (given === undefined) return fp.human(`${goal}: no ${key} given (--plan ${key}=…)`);
    asked.set(key, given);
    used?.set(key, given);
    return given;
  };
  const textFor = async (v: WalkValue, goal: string): Promise<string> => {
    if (v.from === "literal") return v.text;
    if (v.from === "plan") return fieldValue(v.field, goal);
    if (v.from === "profile") {
      const p = await deps.profile?.(v.field);
      return p ?? fp.human(`${goal}: no profile ${v.field} here (--profile <id>)`);
    }
    const s = await deps.secrets?.(v.key);
    return s ?? fp.human(`${goal}: secret ${v.key} is not available here`);
  };
  /** `{key}` → that field's value; `url` encodes it as a path or query part. */
  const fill = async (t: string, goal: string, url = false): Promise<string> => {
    const raw = url ? t.replace(/%7B/gi, "{").replace(/%7D/gi, "}") : t;
    if (!raw.match(FIELD_REF)) return t;
    let out = raw;
    for (const m of [...raw.matchAll(FIELD_REF)]) {
      const v = await fieldValue(m[1] as string, goal);
      out = out.split(m[0]).join(url ? encodeURIComponent(v) : v);
    }
    return out;
  };
  // a sign-in's start is the login page: a wall there is the walk's job, not a person's
  if (fresh && spec.start)
    await fp.open(
      await fill(spec.start, "open the start", true),
      isLoginWalk(spec) ? { allowWall: true } : undefined,
    );
  const hintsFor = async (h: WalkOp & { kind: "click" }): Promise<Hints> => {
    const { nth, ...rest } = h.hints;
    const out = { ...rest } as Hints & { text?: string | null; name?: string | null };
    if (out.text) out.text = await fill(out.text, h.goal);
    if (out.name) out.name = await fill(out.name, h.goal);
    if (typeof nth === "string") {
      const n = Number(await fill(nth, h.goal));
      if (!Number.isInteger(n) || n < 0) throw new Error(`${h.goal}: ${nth} is not a match number`);
      out.nth = n;
    } else if (nth != null) out.nth = nth;
    return out;
  };
  /** Before an irreversible op: a run given `submit=false` stops here. */
  const gate = (op: { goal: string; irreversible: boolean }) => {
    if (op.irreversible && input.submit === "false") throw new Held(op.goal);
  };

  /** The walk a `walk` or `each` op names: `name` on this site, or `site/name`. */
  const walkAt = (ref: string, from = spec): [site: string, name: string] =>
    ref.includes("/") ? (ref.split("/") as [string, string]) : [from.site, ref];
  const nested = (op: { goal: string; walk: string }): WalkSpec => {
    const [site, name] = walkAt(op.walk);
    if (depth + 1 > MAX_DEPTH) fp.human(`${op.goal}: walks nest deeper than ${MAX_DEPTH}`);
    const sub = deps.load?.(site, name);
    if (!sub) fp.human(`${op.goal}: no walk ${site}/${name}`);
    return sub;
  };
  /** An op of the screen, or of a walk it runs, cannot be undone. */
  const sends = (s: ScreenSpec, from = spec, deep = depth): boolean =>
    s.ops.some((op) => {
      // its acts say so in the source: `fp.act(op, hints, { goal, irreversible: true })`
      if (op.kind === "code") return /\birreversible\b/.test(op.code);
      if (op.kind !== "walk" && op.kind !== "each") return "irreversible" in op && op.irreversible;
      const sub = deep < MAX_DEPTH ? deps.load?.(...walkAt(op.walk, from)) : null;
      return !!sub && (sub.irreversible || sub.screens.some((x) => sends(x, sub, deep + 1)));
    });

  /** A login op's sign-in; the schema keeps them to login walks, a caller may still run one bare. */
  const signIn = (op: WalkOp) => {
    if (!deps.signIn) throw new Error(`a ${op.kind} op runs only in a sign-in`);
    return deps.signIn;
  };

  const run = async (op: WalkOp): Promise<void> => {
    if (acts && !LOOKS.has(op.kind)) acts.n++;
    switch (op.kind) {
      case "username": {
        const { ctx, state } = signIn(op);
        const value = op.part ? regexOf(op.part).exec(ctx.cred.username)?.[1] : ctx.cred.username;
        if (!value) throw new LoginFailed(spec.site, `${op.goal}: the username has no ${op.part}`);
        await fp.act({ kind: "fill", value }, op.field as Hints, { goal: op.goal });
        state.typedUsername = true;
        return;
      }
      case "password": {
        const { ctx, state } = signIn(op);
        const form = {
          field: op.field as Hints,
          submit: op.submit as Hints,
          keepSignedIn: op.keepSignedIn as Hints | undefined,
        };
        return typePassword(state, fp, form, passwordOf(state.site, ctx.cred), op.goal);
      }
      case "one-time-code": {
        const { ctx, state } = signIn(op);
        return enterCode(state, ctx, {
          kinds: op.kinds,
          field: op.field as Hints,
          submit: op.submit as Hints,
          send: op.send as Hints | undefined,
          hint: op.hint,
          phone: op.phone as CodeBox["phone"],
        });
      }
      case "passkey": {
        const { ctx, state } = signIn(op);
        return tryPasskey(state, ctx, {
          start: op.start as Hints,
          leaves: op.leaves ? regexOf(op.leaves) : undefined,
          other: op.other as Hints | undefined,
        });
      }
      case "pick-account": {
        const { ctx, state } = signIn(op);
        return pickAccount(state, ctx, {
          goal: op.goal,
          tile: op.tile as Hints,
          shows: op.shows ? regexOf(op.shows) : undefined,
          other: op.other as Hints | undefined,
          ride: op.ride as { pick: Hints; stop: Hints; why: string } | undefined,
        });
      }
      case "second-step": {
        const { ctx, state } = signIn(op);
        return secondStep(state, ctx, op.ways);
      }
      case "provider": {
        const { ctx, state } = signIn(op);
        await throughProvider(ctx, spec.site, {
          provider: op.provider,
          ...(op.button ? { button: op.button as Hints } : {}),
          ...(op.account ? { account: op.account } : {}),
        });
        // the provider took the secret: from here the goal may count
        state.submitted = true;
        return;
      }
      case "click":
        gate(op);
        return fp.act({ kind: "click" }, await hintsFor(op), {
          goal: op.goal,
          irreversible: op.irreversible,
        });
      case "fill":
        await fp.act({ kind: "fill", value: await textFor(op.value, op.goal) }, op.hints as Hints, {
          goal: op.goal,
        });
        // an older sign-in walk types its secrets as fills: from here its goal may count
        if (deps.signIn && op.value.from === "secret") deps.signIn.state.submitted = true;
        return;
      case "select":
        return fp.act({ kind: "select", value: await fill(op.value, op.goal) }, op.hints as Hints, {
          goal: op.goal,
        });
      case "press":
        return fp.act({ kind: "press", key: op.key }, op.hints as Hints, { goal: op.goal });
      case "hover":
        return fp.act({ kind: "hover" }, op.hints as Hints, { goal: op.goal });
      case "scroll":
        return fp.scroll(op.dy, op.hints as Hints | undefined);
      case "upload":
        return fp.act(
          { kind: "upload", files: [await textFor(op.file, op.goal)] },
          op.hints as Hints,
          {
            goal: op.goal,
          },
        );
      case "code_eval":
        gate(op);
        // A value back (an API answer read in the signed-in page): kept under `as`, as text.
        if (op.as) {
          const v = await readScript(fp, {
            js: op.js,
            ...(op.hints ? { hints: op.hints as Hints } : {}),
          });
          out.read[op.as] = typeof v === "string" ? v : JSON.stringify(v ?? null);
          return;
        }
        return fp.act({ kind: "script", js: op.js }, (op.hints ?? {}) as Hints, {
          goal: op.goal,
          irreversible: op.irreversible,
        });
      case "download": {
        const got = await fetchFile(fp.page, {
          url: op.url ? await fill(op.url, op.goal, true) : null,
          hints: (op.hints ?? null) as Hints | null,
        });
        out.read[op.as] = await (deps.download ?? tempDownload)(op.as, got);
        return;
      }
      case "read": {
        const text = await fp.read(op.hints as Hints);
        if (!op.match) out.read[op.as] = text;
        else {
          const m = text.match(new RegExp(op.match, "i"));
          if (m) out.read[op.as] = m[1] ?? m[0];
        }
        return;
      }
      case "keep": {
        if (!deps.sink) fp.human(`${op.goal}: nowhere to keep ${op.env} here`);
        const value = await fp.read(op.hints as Hints);
        // No walk replaces a held value (WA-1124): a person moves it or renames this step.
        const held = await heldOther(deps.sink, op.env, value);
        if (held !== null)
          fp.human(
            `${op.goal}: ${op.env} holds another value (${held.length} chars); nothing was written. Give this step another env name, or look at the held value's versions: autobrowse env history ${op.env}`,
          );
        await deps.sink.put(op.env, value);
        out.kept.push(op.env);
        return;
      }
      case "human":
        fp.human(op.reason);
        return;
      case "see": {
        const h = op.file
          ? { text: `/${escapeRe(basename(await fill(op.file, op.goal)))}/` }
          : {
              ...op.hints,
              ...(op.hints?.text ? { text: await fill(op.hints.text, op.goal) } : {}),
              ...(op.hints?.name ? { name: await fill(op.hints.name, op.goal) } : {}),
            };
        // a sign-in's slow page fails the try (its hold retries); elsewhere a person looks
        if (!(await fp.has(h as Hints, op.ms ?? SEE_MS)))
          (deps.fail ?? fp.human)(`${op.goal}: not on ${fp.url()}`);
        return;
      }
      case "pick": {
        const goal = await fill(op.goal, op.goal);
        const raw = await fill(op.choices, goal);
        let list: unknown = raw;
        try {
          list = JSON.parse(raw);
        } catch {}
        const want = new Set((Array.isArray(list) ? list : [raw]).map((c) => squash(String(c))));
        want.delete("");
        if (!want.size) fp.human(`${goal}: no choices`);
        const selector = `${await fill(op.region.css, goal)} >> ${OPTIONS}`;
        const frame = op.region.frame ?? null;
        const read = () => optionsIn(fp.page, selector, frame, op.row ?? ROWS, op.label);
        const options = await read();
        const missing = [...want].filter((c) => !options.some((o) => o.text === c));
        if (missing.length)
          fp.human(
            `${goal}: no option ${JSON.stringify(missing)}; it offers ${JSON.stringify(options.map((o) => o.text))}`,
          );
        for (const [nth, o] of options.entries()) {
          const on = want.has(o.text);
          // A checkbox toggles: click only what differs. A radio only turns on.
          if (on === o.checked || (!on && o.type === "radio")) continue;
          await fp.act(
            { kind: "click" },
            { css: selector, nth, frame },
            { goal: `${on ? "pick" : "clear"} "${o.text}"` },
          );
        }
        const wrong = (await read()).filter((o) => o.checked !== want.has(o.text));
        if (wrong.length)
          fp.human(`${goal}: ${JSON.stringify(wrong.map((o) => o.text))} did not take`);
        return;
      }
      case "records": {
        let { rows, html } = await readRecords(fp, op);
        const problem = checkRows(rows, op);
        if (problem) {
          const fixed = await deps.rewrite?.(fp, op);
          if (!fixed) throw new Error(`${op.goal}: ${problem}`);
          Object.assign(op, fixed.op);
          deps.save?.(spec);
          rows = fixed.rows;
        }
        out.records[op.as] = rows;
        deps.archive?.(op.as, html);
        return;
      }
      case "code": {
        const plan: Record<string, string> = {};
        for (const f of op.plan) plan[f] = await fieldValue(f, op.goal);
        const { rows } = await runCode(fp, { code: op.code, plan });
        // Plain objects as rows: what an `each` walks over.
        out.records[op.as] = listed(JSON.stringify(rows));
        return;
      }
      case "ai":
        out.read[op.as] = await askModel(op, out, deps, (k) => fieldValue(k, op.goal));
        return;
      case "open": {
        const whole = /^\{([a-z][a-zA-Z0-9]*)\}$/.exec(op.url);
        // a sign-in may open another of its own login pages
        const wall = isLoginWalk(spec) ? { allowWall: true } : undefined;
        if (!whole) return fp.open(await fill(op.url, op.goal, true), wall);
        const url = await fieldValue(whole[1] as string, op.goal);
        if (!/^https?:\/\//.test(url)) throw new Error(`${op.goal}: ${whole[1]} is not a URL`);
        return fp.open(url, wall);
      }
      case "captcha": {
        // a sign-in pauses for a person; elsewhere a person's step ends the run
        if (deps.signIn)
          return solveCaptcha(deps.signIn.state, deps.signIn.ctx, op.box as Hints | undefined);
        const c = await fp.captcha();
        if (!c.solved) fp.human(`${op.goal}: ${c.reason ?? "not solved"}`);
        return;
      }
      case "walk":
        await walkSpec(fp, nested(op), input, deps, out, depth + 1);
        return;
      case "each": {
        const sub = nested(op);
        const rows = (out.records[op.over] ?? listed(await fieldValue(op.over, op.goal))).slice(
          0,
          op.max ?? MAX_EACH,
        );
        const done: Row[] = [];
        let failed = 0;
        for (const [i, row] of rows.entries()) {
          const plan: WalkInput = { ...input, i: String(i) };
          for (const [k, v] of Object.entries(row)) if (v !== null) plan[k] = v;
          for (const [k, t] of Object.entries(op.with ?? {}))
            plan[k] = t.replace(FIELD_REF, (_, key: string) => row[key] ?? "");
          const one: WalkOutput = { ...out, goal: "", read: {}, records: {} };
          try {
            // Each row starts where the walk starts, not on the page the last row left.
            await walkSpec(fp, sub, plan, deps, one, depth + 1, true);
            done.push({ ...row, ...one.read, ...jsonOf(one.records) });
          } catch (err) {
            // A person needed, or the model cap hit: every next row would stop there too.
            if (err instanceof NeedsHuman || err instanceof Held || one.aiCalls > AI_CALLS)
              throw err;
            failed++;
            done.push({ ...row, error: (err as Error).message });
          } finally {
            out.aiCalls = one.aiCalls;
          }
        }
        // Every row failing is a broken walk, not bad rows.
        if (rows.length && failed === rows.length)
          throw new Error(`${op.goal}: every row failed; first: ${done[0]?.error}`);
        out.records[op.as] = done;
        return;
      }
    }
  };

  /** Until the page is not the one the ops started on, or a while passed. */
  const moved = async (from: PageLook, url: string): Promise<void> => {
    for (let t = 0; t < MOVE_MS; t += LOOK_MS) {
      // a provider's popup that closed itself has moved on
      if (fp.page.isClosed?.()) return;
      seen = null;
      const now = await look();
      if (
        fp.url() !== url ||
        !samePage(from, now) ||
        now.landmarks.join("\n") !== from.landmarks.join("\n")
      )
        return;
      await fp.wait(LOOK_MS);
    }
  };

  const sign = deps.signIn;
  /** A refusal: the previous password once (case password), else the try fails with the case's hold. */
  const refuse = async (r: NonNullable<ScreenSpec["refused"]>): Promise<void> => {
    if (r.case === "password" && sign?.state.form)
      return retypePrevious(sign.state, sign.ctx, sign.state.form, r.says);
    throw new LoginFailed(spec.site, r.says, true, r.case);
  };
  const ask = async (why: string): Promise<void> => {
    const reason = `${spec.site}: ${why}`;
    if (sign) return personStep(sign.ctx, reason);
    fp.human(reason);
  };

  // in place (start null) the walk began on a sign-in page, which the goal's checks rule out
  const inPlace = spec.start === null;
  const screens: Screen[] = (isLoginWalk(spec) ? fileOrder : ordered)(spec.screens).map((s) => {
    const known = recognizer(s, vars);
    // a refusal or a person may come back: a second rejection fails, a second check asks again
    const ends = !!(s.refused || s.person);
    const bare = s.url === null && !s.landmarks.length;
    const usable = sign ? methodGate(s, sign.ctx) : () => true;
    return {
      name: s.name,
      looks: s.looks,
      ...known,
      is: async () =>
        (s.after ?? []).every((a) => handled.has(a)) &&
        (ends || !(s.once !== false && handled.has(s.name))) &&
        // a sign-in's goal counts only after a secret went in: a start page is never the goal
        !(s.goal && sign && !sign.state.submitted && !inPlace) &&
        usable() &&
        (bare || shows(s.url, s.landmarks, await look())),
      ...(s.once === false ? { repeats: true } : {}),
      ...(typesSecret(s) ? { secret: true } : {}),
      // asked only on a page no screen knows: a nested walk is a file to read
      get irreversible() {
        return sends(s);
      },
      ...(s.goal
        ? { goal: true }
        : {
            act: async () => {
              const from = await look();
              const url = fp.url();
              const name = depth ? `${spec.name}/${s.name}` : s.name;
              sign?.ctx.steps?.push(name);
              if (s.refused) await refuse(s.refused);
              else if (s.person) {
                // A code just accepted leaves its page up for a moment, and that page reads as a
                // person's step. Let it move, and page a person only when it stays (2026-12-21).
                await moved(from, url);
                if (await isOn({ name, looks: s.looks, ...known }, { fp })) await ask(s.person.why);
              } else for (const op of s.ops) await run(op);
              handled.add(s.name);
              out.screens.push(name);
              await moved(from, url);
            },
          }),
    };
  });
  // a sign-in in a provider's popup: the popup closing itself is the goal
  const closed: Screen = {
    name: "popup-closed",
    looks: "the provider's popup closed itself",
    is: async () => !!fp.page.isClosed?.(),
    goal: true,
  };
  return walk(
    { fp },
    {
      site: spec.site,
      name: walkFlowName(spec),
      goal: spec.goal,
      screens: sign ? [closed, ...screens] : screens,
      ...(deps.fail ? { fail: deps.fail } : {}),
      // A page that comes back (results, next page) may come back many times.
      maxSteps:
        spec.maxSteps ??
        Math.max(12, spec.screens.length + 4) *
          (spec.screens.some((s) => s.once === false) ? 10 : 1),
    },
  );
}

/**
 * Which of a sign-in's screens this credential can use: a provider's button only
 * when it signs in `via` that provider (or has no password and no `via`: an older
 * provider-only credential), a password form only with no `via`, a code way only
 * when the credential can get that code.
 */
function methodGate(s: ScreenSpec, ctx: SignInContext): () => boolean {
  const via = s.ops.find((op) => op.kind === "provider");
  const password = s.ops.some((op) => op.kind === "password");
  return () => {
    const c = ctx.cred;
    if (via?.kind === "provider" && (c.via ? c.via !== via.provider : !!c.password)) return false;
    if (password && c.via) return false;
    if (s.forUsername && !regexOf(s.forUsername).test(c.username)) return false;
    return !s.needs || ctx.offers(s.needs);
  };
}

/** A plan value with no person: given, else the default, else (v1) the example; null when none. */
const planValue = (spec: WalkSpec, input: WalkInput, now: Date) => (key: string) => {
  const f = spec.fields.find((x) => x.key === key);
  return (
    input[key] ??
    (f?.default !== undefined ? resolveDefault(f.default, now) : undefined) ??
    (spec.version === 1 ? f?.example : undefined) ??
    null
  );
};

/**
 * The request tier (walks/calls.ts): open the start page, take each leg's answer, then the `ai` ops in
 * op order. The UI-only ops (`see`, `captcha`, the acts) do not run.
 */
async function walkRequest(
  fp: FlowPage,
  spec: WalkSpec,
  calls: WalkCalls,
  input: WalkInput,
  deps: WalkDeps,
  out: WalkOutput,
): Promise<void> {
  const plan = planValue(spec, input, deps.now?.() ?? new Date());
  const start = (spec.start as string)
    .replace(/%7B/gi, "{")
    .replace(/%7D/gi, "}")
    .replace(FIELD_REF, (_, key: string) => {
      const v = plan(key);
      if (v === null) throw new RungBroke(`no value for ${key}`);
      return encodeURIComponent(v);
    });
  await runLegs(fp, spec, calls, start, {
    plan,
    read: out.read,
    records: out.records,
    wait: (ms) => fp.wait(ms),
  });
  for (const s of spec.screens)
    for (const op of s.ops)
      if (op.kind === "ai")
        out.read[op.as] = await askModel(op, out, deps, async (k) => {
          const v = plan(k);
          if (v === null) throw new RungBroke(`no value for ${k}`);
          return v;
        });
  out.goal = spec.screens.find((x) => x.goal)?.name ?? "";
}

/** The site's cookies by name, for the calls a run saw. */
async function cookiesFor(fp: FlowPage, calls: SeenCall[]): Promise<Record<string, string>> {
  const urls = [...new Set(calls.map((c) => new URL(c.url).origin))];
  if (!urls.length) return {};
  const jar = await fp.page.context().cookies(urls);
  return Object.fromEntries(jar.map((c) => [c.name, c.value]));
}

/** A walk as a flow the runner runs like any other: `<site>/walk-<name>` in the catalog. */
export function walkFlow(spec: WalkSpec, deps: WalkDeps = {}): BrowserFlow<WalkInput, WalkOutput> {
  return defineFlow({
    site: spec.site,
    name: walkFlowName(spec),
    async run(fp, input) {
      const plan = input ?? {};
      const now = deps.now?.() ?? new Date();
      const blank = (): WalkOutput => ({
        goal: "",
        read: {},
        records: {},
        aiCalls: 0,
        kept: [],
        screens: [],
      });
      const login = isLoginWalk(spec);
      const stored = login ? null : (deps.calls?.load() ?? null);
      // A sign-in types secrets on the page: never the request tier, never learned as legs.
      const calls = login || input?.submit === "false" ? null : usableCalls(spec, stored, now);
      let broke: string | null = null;
      const request: Rung<WalkOutput> = {
        strategy: calls ? strategyOf(calls) : "cookie",
        run: async () => {
          const out = blank();
          try {
            await walkRequest(fp, spec, calls as WalkCalls, plan, deps, out);
          } catch (e) {
            if (e instanceof RungBroke) broke = e.message;
            throw e;
          }
          return out;
        },
      };
      const ui: Rung<WalkOutput> = {
        strategy: "ui",
        run: async () => {
          const out = blank();
          const store = deps.calls;
          const acts = { n: 0 };
          // Off: the legs broke and came back the same; no new try till `until`.
          const learn =
            store && !login && !ineligible(spec) && !offNow(stored, now)
              ? listenCalls(fp.page, () => acts.n)
              : null;
          const used = new Map<string, string>();
          let seen: SeenCall[] = [];
          try {
            out.goal = await walkSpec(fp, spec, plan, deps, out, 0, true, used, acts);
          } catch (err) {
            if (!(err instanceof Held)) throw err;
            out.held = err.message;
          } finally {
            if (learn) seen = await learn.stop();
          }
          if (learn && store && !out.held) {
            const t = traceLegs({
              spec,
              read: out.read,
              records: out.records,
              calls: seen,
              used: Object.fromEntries(used),
              cookies: await cookiesFor(fp, seen),
            });
            if ("legs" in t) {
              const next = nextCalls(stored ?? undefined, t.legs, broke, now);
              store.save(next);
              out.learned = next.off
                ? `${t.legs.length} leg(s) came back the same; off until ${next.off.until}`
                : `${t.legs.length} leg(s)`;
            } else {
              out.learned = t.why;
              // Old legs that broke and could not be learned again: gone.
              if (broke && stored) store.save(null);
            }
          }
          return out;
        },
      };
      const c = await ladder(calls ? [request, ui] : [ui]);
      return { ...c.value, via: c.via, ...(c.fell.length ? { fell: c.fell } : {}) };
    },
  });
}
