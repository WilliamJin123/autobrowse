/**
 * What an agent sends, read as the command it meant: the near misses agents send most (`label` for
 * `name`, a ref beside `hints`, `text` for a fill's `value`) become the grammar's own keys, and the
 * rest is refused in one plain sentence with the command's example. Pure; the grammar is commands.ts.
 */
import { Script } from "node:vm";
import type { z } from "zod";
import { type Command, commandDocs, commandSchema } from "./commands.js";

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);

/** Other words for a hint key. */
const HINT_ALIAS: Record<string, string> = {
  label: "name",
  aria: "name",
  ariaLabel: "name",
  "aria-label": "name",
  selector: "css",
  testid: "testId",
  "data-testid": "testId",
  type: "inputType",
};
/** Hints a command may carry at its top level. Never `id` (the caller's own) and never `type` or `href`. */
const TOP_HINTS = [
  "ref",
  "mark",
  "css",
  "selector",
  "nth",
  "role",
  "name",
  "label",
  "aria",
  "ariaLabel",
  "aria-label",
  "text",
  "placeholder",
  "testId",
  "testid",
  "data-testid",
  "inputType",
  "tag",
  "frame",
];
/** Other words for a command's own key, used only when the key itself is absent. */
const KEY_ALIAS: Record<string, Record<string, string[]>> = {
  fill: { value: ["text"] },
  select: { value: ["option", "text"] },
  type: { text: ["value"] },
  upload: { files: ["file", "path"] },
  code_eval: { js: ["code", "expr", "expression", "script"] },
  eval: { js: ["code", "expr", "expression", "script"] },
  scroll: { dy: ["y", "deltaY"], dx: ["x", "deltaX"] },
};
/** Keys that hold text: a number or a yes/no is sent as it reads. */
const TEXT_KEYS: Record<string, string> = { fill: "value", select: "value", type: "text" };

const shapes = new Map<string, Raw>();
for (const o of commandSchema.options) {
  const shape = (o as unknown as z.ZodObject).shape as Raw;
  for (const name of (shape.cmd as z.ZodType)._zod.values ?? []) shapes.set(String(name), shape);
}

/** `e12`, `[ref=e12]`, `ref=e12`, `@e12` → `e12`; anything else null. */
const refOf = (v: unknown): string | null =>
  typeof v === "string" ? (/^\s*\[?(?:ref=|@)?((?:f\d+)?e\d+)\]?\s*$/.exec(v)?.[1] ?? null) : null;

function readHints(v: unknown): unknown {
  const alone = refOf(v);
  if (alone) return { ref: alone };
  if (!isObject(v)) return v;
  const out: Raw = {};
  // the real keys first: an alias never wins over one
  for (const [k, x] of Object.entries(v)) if (!(k in HINT_ALIAS) && k !== "exact") out[k] = x;
  for (const [k, x] of Object.entries(v)) {
    const to = HINT_ALIAS[k];
    if (to && out[to] == null) out[to] = x;
  }
  if (out.ref != null) out.ref = refOf(out.ref) ?? out.ref;
  if (typeof out.nth === "string" && /^\d+$/.test(out.nth)) out.nth = Number(out.nth);
  return out;
}

const SCROLL_STEP = 800;
function readScroll(c: Raw): void {
  for (const k of ["dy", "dx"])
    if (typeof c[k] === "string" && /^-?\d+$/.test(c[k])) c[k] = Number(c[k]);
  const way = c.direction;
  if (c.dy !== undefined || c.dx !== undefined || typeof way !== "string") return;
  const size = Math.abs(Number(c.amount ?? c.by ?? c.px ?? SCROLL_STEP)) || SCROLL_STEP;
  if (way === "down" || way === "up") c.dy = way === "down" ? size : -size;
  if (way === "right" || way === "left") c.dx = way === "right" ? size : -size;
}

const parses = (js: string): boolean => {
  try {
    new Script(js);
    return true;
  } catch {
    return false;
  }
};
/** A script as the page can run it: a body with `return` or `await` gets the function it needs. */
export function runnable(js: string): string {
  if (parses(js)) return js;
  const tries = [
    `(() => {\n${js}\n})()`,
    `(async () => (\n${js}\n))()`,
    `(async () => {\n${js}\n})()`,
  ];
  return tries.find(parses) ?? js;
}

/** `order-number`, `Order number` → `orderNumber`. */
const camel = (s: string): string =>
  s
    .trim()
    .replace(/[^a-zA-Z0-9]+([a-zA-Z0-9])/g, (_, c: string) => c.toUpperCase())
    .replace(/[^a-zA-Z0-9]+$/, "")
    .replace(/^[A-Z]/, (c) => c.toLowerCase());

/** The raw command in the grammar's own words. Never changes `raw`. */
export function normalizeCommand(raw: Raw, readName?: () => string): Raw {
  const c: Raw = { ...raw };
  const cmd = String(c.cmd);
  const shape = shapes.get(cmd);
  if (!shape) return c;
  for (const [key, others] of Object.entries(KEY_ALIAS[cmd] ?? {}))
    for (const other of others)
      if (c[key] === undefined && c[other] !== undefined) {
        c[key] = c[other];
        delete c[other];
      }
  const textKey = TEXT_KEYS[cmd];
  if (textKey && ["number", "boolean"].includes(typeof c[textKey])) c[textKey] = String(c[textKey]);

  if ("hints" in shape) {
    if (c.hints === undefined && c.target !== undefined) {
      c.hints = c.target;
      delete c.target;
    }
    if (c.hints === undefined) {
      const found = TOP_HINTS.filter((k) => !(k in shape) && c[k] != null);
      if (found.length) {
        c.hints = Object.fromEntries(found.map((k) => [k, c[k]]));
        for (const k of found) delete c[k];
      }
    }
    if (c.hints === null) delete c.hints;
    else if (c.hints !== undefined) c.hints = readHints(c.hints);
  }

  // no control named: the same command on the page or the focus
  if (cmd === "press" && c.hints === undefined && c.key !== undefined)
    return { cmd: "key", key: c.key };
  if (cmd === "read") {
    if (c.hints === undefined) return { cmd: "text", ...(c.limit ? { limit: c.limit } : {}) };
    if (c.as === undefined && readName) c.as = readName();
  }
  if (typeof c.as === "string") c.as = camel(c.as);
  if (cmd === "upload" && typeof c.files === "string") c.files = [c.files];
  if (cmd === "scroll") readScroll(c);
  if ((cmd === "code_eval" || cmd === "eval") && c.hints === undefined && typeof c.js === "string")
    c.js = runnable(c.js);
  return c;
}

/** Letters to change between two words: for a "did you mean". */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        (row[j] as number) + 1,
        (next[j - 1] as number) + 1,
        (row[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length] as number;
}
const nearest = (word: string, all: readonly string[]): string | null => {
  const [best] = all
    .map((name) => ({ name, d: distance(word.toLowerCase(), name.toLowerCase()) }))
    .sort((a, b) => a.d - b.d);
  return best && best.d <= Math.max(1, Math.floor(word.length / 3)) ? best.name : null;
};

/** Keys read into others, so never a slip of the pen. */
const READ_KEYS = new Set([...TOP_HINTS, "target", "direction", "amount", "by", "px"]);
/** A key one letter off one the command takes, and that one absent: it would be dropped unread. */
function misspelled(raw: Raw): string | null {
  const cmd = String(raw.cmd);
  const shape = shapes.get(cmd);
  if (!shape) return null;
  const aliases = Object.values(KEY_ALIAS[cmd] ?? {}).flat();
  for (const key of Object.keys(raw)) {
    if (key.length < 3 || key in shape || READ_KEYS.has(key) || aliases.includes(key)) continue;
    const meant = Object.keys(shape).find(
      (k) => raw[k] === undefined && distance(key.toLowerCase(), k.toLowerCase()) <= 1,
    );
    if (meant) return `${cmd}: no key "${key}": did you mean "${meant}"?`;
  }
  return null;
}

const example = (cmd: Raw) => `autobrowse cmd '${JSON.stringify(cmd)}'`;

/** Why a command was refused, in one line: what is wrong with which key, then one that works. */
function whyRefused(c: Raw, error: z.ZodError): string {
  if (typeof c.cmd !== "string")
    return `a command is an object with "cmd": ${example({ cmd: "snapshot" })}`;
  const docs = commandDocs();
  const doc = docs.find((d) => d.cmd === (c.cmd === "eval" ? "code_eval" : c.cmd));
  if (!doc) {
    const near = nearest(
      c.cmd,
      docs.map((d) => d.cmd),
    );
    return `no command "${c.cmd}"${near ? `: did you mean "${near}"?` : ""} (autobrowse cmd help lists them)`;
  }
  const said = error.issues.map((i) => {
    const key = i.path.join(".");
    const missing = i.path.reduce<unknown>((v, k) => (v as Raw | undefined)?.[k as string], c);
    if (key && missing === undefined) return `${key} is missing`;
    return key ? `${key}: ${i.message}` : i.message;
  });
  return `${doc.cmd}: ${[...new Set(said)].join("; ")}.${doc.example ? ` Example: ${example(doc.example)}` : ""}`;
}

/** What was typed after `cmd`: JSON, or a bare name for a command with no keys. Same as `parseCmd` in bin/explore-cmd.mjs. */
export function parseCmd(text: string): unknown {
  if (/^\s*[a-zA-Z_]+\s*$/.test(text)) return { cmd: text.trim() };
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(
      `not JSON (${err instanceof Error ? err.message : err}). One object in single quotes: ${example({ cmd: "snapshot" })}`,
    );
  }
}

/** The command `raw` means; throws one plain line when it means none. */
export function readCommand(raw: unknown, readName?: () => string): Command {
  const slip = isObject(raw) ? misspelled(raw) : null;
  if (slip) throw new Error(slip);
  const c = isObject(raw) ? normalizeCommand(raw, readName) : {};
  const got = commandSchema.safeParse(c);
  if (got.success) return got.data;
  throw new Error(whyRefused(c, got.error));
}
