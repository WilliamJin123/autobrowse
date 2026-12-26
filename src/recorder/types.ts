/**
 * What a recording is: the chore a person did once, as data. Actions carry
 * locator hints (role, name, text, label) rather than CSS paths, because
 * hints survive a redesign and CSS does not. Values are redacted at
 * capture time when the field or the value looks like a secret.
 */
import type { RecordsOp } from "../browser/records.js";
import type { DesktopOp } from "../desktop/types.js";

export interface LocatorHints {
  tag: string;
  role: string | null;
  /** Accessible name: aria-label, label text, button text, alt, title, placeholder. */
  name: string | null;
  text: string | null;
  placeholder: string | null;
  id: string | null;
  testId: string | null;
  href: string | null;
  inputType: string | null;
  /**
   * Last resorts, never captured by the recorder: a CSS selector when a
   * widget hides its control (React Select), and which match when a form
   * repeats a row of controls. Explore mode writes them; the compiler
   * keeps them.
   */
  css?: string | null;
  nth?: number | null;
  /**
   * The element is inside an iframe, named by this CSS selector. A
   * "Sign in with Google" button is one: Google renders it cross-origin, so
   * the page's own locators never reach it.
   */
  frame?: string | null;
}

interface Base {
  /** ms since the recording started. */
  t: number;
  url: string;
  screenshot?: string;
  /** Why the person did this, in a clause (autotrack's offline labels); teach reads it as the note. */
  intent?: string;
}

/** An act, a run's row or a recording off disk: `code_eval` was `eval` until 2026-12-16. */
export const parseSaved = (text: string): unknown =>
  // a reviver is slow: only for text that holds the old name
  text.includes('"eval"')
    ? JSON.parse(text, (k, v) => ((k === "kind" || k === "cmd") && v === "eval" ? "code_eval" : v))
    : JSON.parse(text);

/** What a script did (`scripts.ts`): `acts` clicks or sends, `sets` changes the page another way, `reads` looks. */
export type ScriptDoes = "acts" | "sets" | "reads";

export type Action =
  | (Base & { kind: "navigate" })
  /** An act outside the browser (an app, a menu, a root command); typed text is redacted like input. */
  | (Base & { kind: "desktop"; op: DesktopOp; redacted: boolean })
  | (Base & {
      kind: "click";
      target: LocatorHints;
      /** The same control again after its last press changed the page (a stepper, a next arrow): kept, never a retry. */
      again?: boolean;
      /** A point inside the control from its top-left, CSS px (a canvas, a captcha picture). */
      at?: { x: number; y: number };
      /** Asked as a page point (viewport CSS px); `target` is the element under it then. */
      point?: { x: number; y: number };
      count?: number;
      button?: "left" | "right" | "middle";
      modifiers?: string[];
    })
  | (Base & {
      kind: "input";
      target: LocatorHints;
      value: string;
      redacted: boolean;
      /** The secret placed by name (`email`, `password`, `code`), when the value was one. */
      secret?: string;
    })
  /** `options`: the values the list offered (teach makes them a field's choices). */
  | (Base & { kind: "select"; target: LocatorHints; value: string; options?: string[] })
  | (Base & { kind: "press"; target: LocatorHints; key: string })
  | (Base & { kind: "hover"; target: LocatorHints })
  /**
   * The page (or the pane at `target`) wheeled by `dy` px; `moved`: what it did move, `loaded`:
   * rows came in on the way. Compile keeps it where a replay needs it (`src/compiler/scrolls.ts`).
   */
  | (Base & {
      kind: "scroll";
      dy: number;
      /** Sideways px; `at` the page point wheeled over; `modifiers` held (a zoom). WA-1551. */
      dx?: number;
      at?: { x: number; y: number };
      modifiers?: string[];
      moved?: number;
      loaded?: boolean;
      target?: LocatorHints;
    })
  | (Base & { kind: "upload"; target: LocatorHints; files: string[] })
  | (Base & { kind: "submit"; target: LocatorHints })
  /** Text read off an element and kept under a name: the scraping half of a workflow. */
  | (Base & { kind: "read"; target: LocatorHints; as: string; value: string })
  /** A list page read as rows by checked extractor code: a walk replays the op whole. */
  | (Base & { kind: "records"; op: RecordsOp })
  /** The agent's code over the flow primitives (src/browser/code.ts); `plan`: its inputs as this run gave them. */
  | (Base & { kind: "code"; code: string; as: string; plan: Record<string, string> })
  /** A secret read off the page (a minted API key) and put in the secret sink as `env`; the value is never here. */
  | (Base & { kind: "keep"; target: LocatorHints; env: string })
  /**
   * A script the run ran; `target`: the element it ran on. `does` is absent on a row from before
   * 2026-12-26: then only one that clicked was kept.
   */
  | (Base & {
      kind: "code_eval";
      target: LocatorHints | null;
      js: string;
      does?: ScriptDoes;
      /** Its answer is an output, under this name. */
      as?: string;
      goal?: string;
      /** The answer's size, never the answer. */
      got?: { chars: number; empty: boolean };
      /** It held a secret, so `js` is masked and cannot run again. */
      masked?: true;
    })
  /** A file the page links to, fetched with its sign-in and kept as `as`. */
  | (Base & { kind: "download"; target: LocatorHints | null; href: string | null; as: string })
  /** Where a part of the run starts (`cut <name>` in explore): `walks cut` makes it its own walk. */
  | (Base & { kind: "cut"; name: string })
  | (Base & { kind: "note"; text: string })
  | (Base & { kind: "pause" })
  | (Base & { kind: "resume" });

export interface Recording {
  name: string;
  site: string;
  startedAt: string;
  finishedAt: string;
  actions: Action[];
  /** Relative to the recording dir. */
  trace: string | null;
  terminal: string | null;
  /** Shell commands typed during the terminal leg, redacted. */
  commands: string[];
}

/** A list row: what a table shows, without the actions themselves. */
export interface RecordingSummary {
  name: string;
  site: string;
  startedAt: string;
  finishedAt: string;
  actionCount: number;
  commandCount: number;
}

export const summarizeRecording = (r: Recording): RecordingSummary => ({
  name: r.name,
  site: r.site,
  startedAt: r.startedAt,
  finishedAt: r.finishedAt,
  actionCount: r.actions.length,
  commandCount: r.commands.length,
});

export const MANIFEST = "manifest.json";
/** The summary beside it: what a list reads, so listing never opens every action. */
export const SUMMARY = "summary.json";
