/** The explore command grammar: every command as a zod schema, which ones only look, which cannot batch, and the hints a command names turned into locator hints. */
import { z } from "zod";
import { desktopActSchema } from "../desktop/types.js";
import type { LocatorHints } from "../recorder/types.js";

/** An unknown key is refused, never dropped: a `label` hint once matched nothing, silently (12-03). */
const HINT_KEYS =
  "tag, role, name, text, placeholder, id, testId, href, inputType, css, nth, frame, mark, ref";
const hintsSchema = z.strictObject(
  {
    tag: z.string().nullable().optional(),
    role: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    text: z.string().nullable().optional(),
    placeholder: z.string().nullable().optional(),
    id: z.string().nullable().optional(),
    testId: z.string().nullable().optional(),
    href: z.string().nullable().optional(),
    inputType: z.string().nullable().optional(),
    css: z.string().nullable().optional(),
    nth: z.number().int().nonnegative().nullable().optional(),
    /** Inside an iframe: its selector chain from the page, as `aria` names it. */
    frame: z.string().nullable().optional(),
    /** A number from the last `marks` picture, in place of the rest: the act journals its hints. */
    mark: z.number().int().positive().optional(),
    /** A ref from the last `aria` (`e12`, `f1e3` in a frame), in place of the rest: the act journals its hints. */
    ref: z
      .string()
      .regex(/^(?:f\d+)?e\d+$/)
      .optional(),
  },
  { error: (i) => (i.code === "unrecognized_keys" ? `hints take ${HINT_KEYS}` : undefined) },
);

/** What an act points at: the same hints a flow uses (`css` and `nth` included). */
export const targetSchema = z.object({ hints: hintsSchema });

const point = z.object({ x: z.number(), y: z.number() });
/** Keys held through a click or a wheel (WA-1551). */
const modifiersSchema = z
  .array(z.enum(["Alt", "Control", "ControlOrMeta", "Meta", "Shift"]))
  .max(4);
/** A point's unit: CSS px (the page's), or device px (a screenshot at devicePixelRatio 2 has twice as many). */
const unitSchema = z.enum(["css", "device"]);

export const commandSchema = z.discriminatedUnion("cmd", [
  /** The start page again, nothing done since it loaded: no second load. `reload` loads it anyway. */
  z.object({ cmd: z.literal("open"), url: z.string().url(), reload: z.boolean().optional() }),
  /**
   * With hints, `at` is a point inside the element from its top-left (a canvas, a captcha
   * picture). With no hints, `at` is a page point in the viewport: the last fallback, after
   * hints, a ref and a mark. `count` 2: a double click; `modifiers`: a shift-click, a ⌘-click.
   */
  z
    .object({
      cmd: z.literal("click"),
      hints: hintsSchema.optional(),
      goal: z.string().optional(),
      at: point.optional(),
      unit: unitSchema.optional(),
      count: z.number().int().min(1).max(3).optional(),
      button: z.enum(["left", "right", "middle"]).optional(),
      modifiers: modifiersSchema.optional(),
    })
    .refine((c) => c.hints || c.at, "click takes hints, or at (a page point) as the last fallback"),
  targetSchema.extend({ cmd: z.literal("fill"), value: z.string(), goal: z.string().optional() }),
  /** Press at `from`, carry to `to` (points inside the element from its top-left): a slider, a captcha piece. */
  targetSchema.extend({
    cmd: z.literal("drag"),
    from: z.object({ x: z.number(), y: z.number() }),
    to: z.object({ x: z.number(), y: z.number() }),
  }),
  /** Fill a field with a named secret the caller holds (a minted password, a code from the inbox); the value never crosses the socket. */
  targetSchema.extend({
    cmd: z.literal("place"),
    secret: z.string().min(1),
    goal: z.string().optional(),
  }),
  targetSchema.extend({ cmd: z.literal("select"), value: z.string(), goal: z.string().optional() }),
  targetSchema.extend({ cmd: z.literal("press"), key: z.string(), goal: z.string().optional() }),
  /** The pointer onto the control, and it stays: a hover menu opens, a hidden control shows. */
  targetSchema.extend({ cmd: z.literal("hover"), goal: z.string().optional() }),
  targetSchema.extend({
    cmd: z.literal("upload"),
    files: z.array(z.string().min(1)).min(1),
    goal: z.string().optional(),
  }),
  /** The files this session has (`--files <set>`), or with `all` every stored one: name, kind, type, size, note. */
  z.object({ cmd: z.literal("files"), all: z.boolean().optional() }),
  /** Stored login names (never a secret), the page host's matches first; `q` filters. Sign in: flow page-login plan.site. */
  z.object({ cmd: z.literal("logins"), q: z.string().optional() }),
  /** A doc's text (a resume, a transcript), to fill form fields by hand; a paper has none. Audited. */
  z.object({
    cmd: z.literal("read_file"),
    name: z.string().min(1),
    limit: z.number().int().positive().optional(),
  }),
  /** Keyboard into whatever is focused; not journaled as a locator act. `speed`: keys this many times faster (a film). */
  z.object({
    cmd: z.literal("type"),
    text: z.string(),
    speed: z.number().min(0.5).max(3).optional(),
  }),
  z.object({ cmd: z.literal("key"), key: z.string() }),
  /**
   * Wheel the page by `dy` px (minus = up), human-paced; `hints`: the pane to scroll instead (a
   * dialog's list, a sidebar). Acts on a control scroll it into view themselves. `dx`, `at` and
   * `modifiers` (WA-1551): sideways, over a point, a zoom.
   */
  z
    .object({
      cmd: z.literal("scroll"),
      dy: z.number().int().min(-20_000).max(20_000).optional(),
      /** Sideways (minus = left). */
      dx: z.number().int().min(-20_000).max(20_000).optional(),
      hints: hintsSchema.optional(),
      /** A page point the pointer wheels over (a map, a canvas); `unit` as click's. */
      at: point.optional(),
      unit: unitSchema.optional(),
      /** ⌃ or ⌘ wheel: zoom on a canvas (Figma, Maps). */
      modifiers: modifiersSchema.optional(),
    })
    .refine((c) => c.dy || c.dx, "dy and dx are 0"),
  /** Play/pause for an agent driving this session: a person takes over, then hands back. */
  z.object({ cmd: z.literal("pause") }),
  z.object({ cmd: z.literal("resume") }),
  /** Accessibility tree of the page (or of one locator), capped. */
  z.object({
    cmd: z.literal("aria"),
    hints: hintsSchema.optional(),
    limit: z.number().int().positive().optional(),
    /** Secret-shaped strings are masked unless asked for raw. */
    raw: z.boolean().optional(),
    /** Also the controls the tree leaves out: closed shadow roots, script-only clicks. */
    extras: z.boolean().optional(),
    /** `[ref=e12]` on each line, to act with `hints:{ref:"e12"}`; on unless false. */
    refs: z.boolean().optional(),
    /** Only what changed since the last `aria` of this scope on this page; whole on a new URL. */
    since: z.boolean().optional(),
  }),
  /** Interactive elements as one line each, what the repairer sees. */
  z.object({
    cmd: z.literal("snapshot"),
    limit: z.number().int().positive().optional(),
    /** Only what changed since the last `snapshot` on this page. */
    since: z.boolean().optional(),
  }),
  /** The page's words as laid out (rows, tables, columns); `layout: false` = DOM order, `coords` = `@x,y` per line. */
  z.object({
    cmd: z.literal("text"),
    limit: z.number().int().positive().optional(),
    raw: z.boolean().optional(),
    /** The main article only (Readability), on a news or blog page; else layout text and `why`. */
    article: z.boolean().optional(),
    layout: z.boolean().optional(),
    coords: z.boolean().optional(),
  }),
  z.object({ cmd: z.literal("url") }),
  /** The page loaded again: a re-read, never journaled, so no compiled flow replays it. */
  z.object({ cmd: z.literal("reload") }),
  /** What the pages threw that nothing caught, every tab, newest last; `clear` empties the log. */
  z.object({
    cmd: z.literal("errors"),
    last: z.number().int().positive().optional(),
    clear: z.boolean().optional(),
  }),
  /** Every open page (an OAuth popup beside the main one); `page` switches to one by index, "main" returns. */
  z.object({ cmd: z.literal("pages") }),
  z.object({
    cmd: z.literal("page"),
    index: z.union([z.number().int().min(0), z.literal("main")]),
  }),
  z.object({
    cmd: z.literal("screenshot"),
    /** No new file when under `threshold` (default 0.01) of pixels changed since the last one. */
    ifChanged: z.boolean().optional(),
    threshold: z.number().min(0).max(1).optional(),
  }),
  /**
   * The page (or `url`) loaded at each width (390, 1280): sideways scroll, boxes past the edge,
   * cut text, page errors, broken assets, a full-page shot each. `against` = an earlier proof's
   * file: what changed, by identity (origin masked, HTTP failures only).
   */
  z.object({
    cmd: z.literal("proof"),
    url: z.string().url().optional(),
    widths: z.array(z.number().int().min(240).max(2560)).min(1).max(4).optional(),
    against: z.string().min(1).optional(),
  }),
  /** A screenshot with a numbered box on each control in view, and the list; act with `hints:{mark:n}`. */
  z.object({ cmd: z.literal("marks") }),
  /**
   * Chrome's own window: no field reads it; x, y, w, h (screen points) move and size it; `place`
   * takes `explore --window`'s presets and notation (`right`, `60%,0%,40%,100%`); `state` maximizes.
   */
  z.object({
    cmd: z.literal("window"),
    place: z.string().min(1).max(64).optional(),
    x: z.number().int().min(-20_000).max(20_000).optional(),
    y: z.number().int().min(-20_000).max(20_000).optional(),
    w: z.number().int().min(200).max(20_000).optional(),
    h: z.number().int().min(150).max(20_000).optional(),
    state: z.enum(["normal", "minimized", "maximized", "fullscreen"]).optional(),
  }),
  /**
   * The headed overlay: panel fields (goal, step, thought, doing) and boxes on `refs` with their
   * numbers; `clear` empties it first; `on` turns it on or off for the session. Headless it
   * draws nothing and says so, unless `on: true`. `name` and `color` (#rrggbb) label the cursor.
   */
  z.object({
    cmd: z.literal("overlay"),
    on: z.boolean().optional(),
    name: z.string().min(1).max(40).optional(),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
    goal: z.string().optional(),
    step: z.string().optional(),
    thought: z.string().optional(),
    doing: z.string().optional(),
    refs: z
      .array(z.object({ n: z.number().int().positive(), hints: hintsSchema }))
      .max(200)
      .optional(),
    clear: z.boolean().optional(),
    /** The island opens to its full card (true) or closes. */
    open: z.boolean().optional(),
    /** A scripted person on the panel (films): an arrow presses Pause or Resume, or types a note and sends it. No OS input. */
    person: z
      .union([
        z.object({ pause: z.boolean() }).strict(),
        z.object({ note: z.string().min(1).max(500) }).strict(),
      ])
      .optional(),
  }),
  /**
   * The page's JSON calls, redacted, grouped by URL shape and GraphQL query name: the newest
   * `last` (40) groups with ids, count, status, size and data keys; `all` adds pages and non-JSON.
   * `filter` on the URL or query name. `find` = the calls whose body holds that text, with key
   * paths. `id` = one call with its body; `pick` = one path of it. `diff` = call shapes against
   * this site's last session. `scripts` = API paths and GraphQL operations the page's scripts
   * name. On by default here; a personal profile's rows have no content.
   */
  z.object({
    cmd: z.literal("network"),
    id: z.number().int().positive().optional(),
    pick: z.string().min(1).optional(),
    find: z.string().min(2).optional(),
    filter: z.string().optional(),
    all: z.boolean().optional(),
    last: z.number().int().positive().optional(),
    diff: z.boolean().optional(),
    /** Scan the page's scripts for API paths and GraphQL operations, before any fires. */
    scripts: z.boolean().optional(),
    limit: z.number().int().positive().optional(),
  }),
  /**
   * This site's calls from all earlier sessions (`endpoints.json`, `field-map.json`): the newest
   * calls with their keys, or with `find` the calls and fields whose name holds it. Keys only.
   */
  z.object({ cmd: z.literal("memory"), find: z.string().min(2).optional() }),
  /** Save the page's HTML (scripts emptied, redacted); `diff` = lines added and removed since the last save of this URL shape. */
  z.object({ cmd: z.literal("html"), diff: z.boolean().optional() }),
  /** With `hints`, `js` is a function of that element, run in its frame (`el => el.className`). */
  z.object({
    cmd: z.literal("eval"),
    js: z.string(),
    raw: z.boolean().optional(),
    /** Answer chars before the cut (default 20,000); the whole goes to a file. */
    limit: z.number().int().positive().optional(),
    hints: hintsSchema.optional(),
  }),
  targetSchema.extend({ cmd: z.literal("count") }),
  /** Read an element's text and keep it under `as`; journaled, so the compiled flow reads it too. */
  targetSchema.extend({ cmd: z.literal("read"), as: z.string().regex(/^[a-z][a-zA-Z0-9]*$/) }),
  /**
   * The page as rows: `code` is a function body over `root` (the document) returning plain
   * objects, run in a sandbox and checked; without it the session's model writes one. Journaled
   * as a records op, so a walk built from this run replays it. `min` 0: the list may be empty.
   */
  z.object({
    cmd: z.literal("records"),
    as: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
    goal: z.string().min(1),
    fields: z
      .array(
        z.object({
          key: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
          says: z.string(),
          optional: z.boolean().optional(),
        }),
      )
      .min(1),
    key: z.string().optional(),
    code: z.string().min(10).optional(),
    max: z.number().int().positive().optional(),
    min: z.number().int().nonnegative().optional(),
    raw: z.boolean().optional(),
  }),
  /** Read a secret the site just minted straight into the secret sink under `env`; nothing shows it. */
  targetSchema.extend({
    cmd: z.literal("keep"),
    env: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
    /**
     * Keep it as an API key in the vault at `vendor@label`, with `env` the env name that key
     * fills. A vendor holds many keys, each under its own label. Absent: an env value only.
     */
    key: z
      .string()
      .regex(/^[a-z0-9-]+@[a-z0-9._-]+$/)
      .optional(),
    /** Yes to the question the server asked about this name. Sent first, it is asked anyway. */
    confirm: z.boolean().optional(),
  }),
  /**
   * Seal the authenticator seed the page shows (its otpauth link, or a key in view) into this
   * site's credential; the seed is never answered. Then `place{secret:"<site>.code"}` types codes.
   */
  z.object({ cmd: z.literal("seed"), confirm: z.boolean().optional() }),
  z.object({ cmd: z.literal("note"), text: z.string() }),
  /** A part of the run starts here, named: `walks cut` builds each part as its own walk. */
  z.object({ cmd: z.literal("cut"), name: z.string().regex(/^[a-z][a-z0-9-]*$/) }),
  /** Fetch a file with the page's sign-in: `url` (relative to the page) or the `href` at `hints`; kept beside the session as `as`. Journaled. */
  z.object({
    cmd: z.literal("download"),
    as: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
    url: z.string().min(1).optional(),
    hints: hintsSchema.optional(),
  }),
  /** What this run is for, in words: the history groups runs by it and walks are built from it. */
  z.object({ cmd: z.literal("goal"), text: z.string().min(1).max(500) }),
  /** Wait up to `timeoutS` (60; 600 at most) for the person's next note on the panel: `{notes}`, `[]` at the timeout. Not journaled. */
  z.object({
    cmd: z.literal("waitNote"),
    timeoutS: z.number().int().min(1).max(600).optional(),
  }),
  /** A step only the person can do (`autobrowse cmd human`): the toast and the hub's Needs you row, till the next command. Not journaled. */
  z.object({ cmd: z.literal("human"), why: z.string().min(1).max(300) }),
  /** The goal is met, or cannot be: ends this run in the history. The session stays open; the next command starts a new run. */
  z.object({
    cmd: z.literal("done"),
    outcome: z.enum(["achieved", "failed"]),
    summary: z.string().max(500).optional(),
  }),
  /** Solve the captcha on the page: the checkbox by hand, a picture by the runner's eyes. Journaled, so the compiled flow solves it too. */
  z.object({ cmd: z.literal("captcha") }),
  /**
   * Wait for one thing, up to `timeout` ms (15 s; 60 s at most): `text` shows, `gone` text leaves
   * the page, the URL holds `url`, the control at `hints` shows (or hides, with `hidden`), the
   * network goes quiet (`idle`), or the next download is saved (`download`). Not journaled.
   */
  z.object({
    cmd: z.literal("wait"),
    text: z.string().min(1).optional(),
    gone: z.string().min(1).optional(),
    url: z.string().min(1).optional(),
    hints: hintsSchema.optional(),
    hidden: z.boolean().optional(),
    idle: z.literal(true).optional(),
    download: z.literal(true).optional(),
    /** A plain pause in ms (10 s at most): an animation, a debounce, a site's rate. */
    ms: z.number().int().positive().max(10_000).optional(),
    timeout: z.number().int().positive().max(60_000).optional(),
  }),
  /**
   * Native dialogs (confirm, prompt, alert, leave page). No `accept`: the log. With it: the answer
   * to the next confirm or prompt only. Default: yes to alert and leave page, no to confirm and prompt.
   */
  z.object({
    cmd: z.literal("dialog"),
    accept: z.boolean().optional(),
    text: z.string().max(2_000).optional(),
  }),
  /**
   * Run a compiled workflow on this page (`autobrowse workflows`): its plan, then its steps, one row each.
   * A stopped run (a gate, a step that failed) is kept: the same command goes on from there; `fresh` starts over.
   */
  z.object({
    cmd: z.literal("flow"),
    name: z.string().regex(/^[a-z][a-z0-9-]*$/),
    plan: z.record(z.string(), z.unknown()).optional(),
    fresh: z.boolean().optional(),
    /** The option a `choose` gate it stopped on asked for. */
    choice: z.string().min(1).optional(),
  }),
  /**
   * The agent's code over the flow primitives, run here (src/browser/code.ts): `fp.open/act/read/has/wait`,
   * `records(spec)`, `log(values)`, `plan`, `rows`. A failed call answers `failed` with its log; the same
   * command after a fix takes the reads so far from the store and goes on. `fresh` starts over.
   * Journaled as one row: a workflow built from this run runs the code.
   */
  z.object({
    cmd: z.literal("code"),
    as: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
    code: z.string().min(1).max(20_000),
    /** Its inputs: plan fields in the workflow built from it. */
    plan: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]*$/), z.string()).optional(),
    fresh: z.boolean().optional(),
    /** An act an earlier run left `started` (it died mid act): count it done, or do it again. */
    started: z.enum(["ran", "redo"]).optional(),
  }),
  /**
   * The workflows `flow` can run (the toolkit). No field: the sites and their counts.
   * `site`: that site's workflows. `find`: a fuzzy search over all of them.
   */
  z.object({
    cmd: z.literal("tools"),
    site: z.string().min(1).optional(),
    find: z.string().min(1).max(200).optional(),
  }),
  /** Write the journal as a recording under `recordingsDir/<name>`. */
  z.object({ cmd: z.literal("save"), name: z.string().regex(/^[a-z][a-z0-9-]*$/) }),
  /** What is recorded so far; `last` = only the newest n. */
  z.object({ cmd: z.literal("journal"), last: z.number().int().positive().optional() }),
  /** An act on the desktop, outside the browser: apps, menus, keys, a root command. */
  z.object({ cmd: z.literal("os"), act: desktopActSchema }),
  /** End the session; `keep`: the journal stays, the next session on this port resumes it (`browsers stop`). */
  z.object({
    cmd: z.literal("close"),
    keep: z.boolean().optional(),
    /** Who closed it and why, for the run's history (a write took the idle session's profile). */
    why: z.string().max(300).optional(),
    /** A paused session stays open and answers `{ok:false, paused:true}` (`autobrowse stop --hook`). */
    unlessPaused: z.boolean().optional(),
  }),
  /**
   * Several commands in one call, in order, stopping at the first that fails.
   * All are validated before any runs. One page diff for the lot.
   */
  z.object({
    cmd: z.literal("batch"),
    cmds: z.array(z.record(z.string(), z.unknown())).min(1).max(30),
  }),
]);
export type Command = z.infer<typeof commandSchema>;

/** Acts whose answer says what changed on the page, so the caller need not look again. */
export const LOOKS = new Set<Command["cmd"]>([
  "open",
  "scroll",
  "flow",
  "code",
  "captcha",
  "click",
  "drag",
  "fill",
  "place",
  "select",
  "upload",
  "press",
  "hover",
  "type",
  "key",
]);
/**
 * What a look-only session may run (`explore --look-only`): read the page, go to a URL, end.
 * Nothing that types, clicks, runs page script or stores.
 */
export const LOOK_ONLY = new Set<Command["cmd"]>([
  "open",
  "reload",
  "scroll",
  "aria",
  "snapshot",
  "text",
  "html",
  "url",
  "screenshot",
  "marks",
  "proof",
  "network",
  "errors",
  "wait",
  "pages",
  "page",
  "count",
  "read",
  "records",
  "memory",
  "journal",
  "tools",
  "goal",
  "note",
  "done",
  "close",
  "overlay",
  "window",
  "waitNote",
  "human",
  "batch",
]);
/** Commands that neither change nor read the page: after only these, `open` to the start URL loads nothing (a look then a reopen is a re-read). */
export const KEEPS_LOAD = new Set<Command["cmd"]>([
  "goal",
  "note",
  "url",
  "tools",
  "memory",
  "journal",
]);
/** Session controls and nesting stay out of a batch. */
export const UNBATCHABLE = new Set<Command["cmd"]>([
  "batch",
  "waitNote",
  "flow",
  "code",
  "close",
  "pause",
  "resume",
  "save",
  "goal",
  "done",
]);
/** Acts a walk replays: the run keeps the page each was done on (`lookAt`, before the act). */
export const LOOKED_AT = new Set<Command["cmd"]>([
  "click",
  "drag",
  "fill",
  "place",
  "select",
  "upload",
  "press",
  "hover",
  "read",
  "keep",
  "captcha",
]);
/** Acts on one control: plain hints that match two or more on screen answer the matches instead. */
export const ONE_TARGET = new Set<Command["cmd"]>([
  "click",
  "drag",
  "fill",
  "place",
  "select",
  "upload",
  "press",
  "hover",
  "read",
  "keep",
]);
/** Acts that type into a control that may sit in a frame still loading (a bank's challenge opens a moment after the pay click). */
export const WAITS_FOR_CONTROL = new Set<Command["cmd"]>(["fill", "place"]);
/** Answers a caller that reads the whole page each time would get instead: measured for the token report. */
export const WHOLE_PAGE = new Set<Command["cmd"]>([...LOOKS, "aria", "snapshot", "text", "batch"]);
/** Which explore flag gives a `place` secret, for the error when it is missing. */
export function placeHint(secret: string): string {
  if (/^code@/i.test(secret))
    return `${secret}: the code mailed to that address, read by its mail sources (its Gmail token, its forward, its signed-in mailbox: autobrowse accounts list)`;
  const dot = secret.lastIndexOf(".");
  if (dot > 0)
    return `${secret} is a field of the stored login ${secret.slice(0, dot)} (autobrowse creds list; one stored mid-session works at once)`;
  switch (secret) {
    case "phone":
    case "phoneLocal":
    case "email":
      return `${secret} needs the session opened with --signup <address>`;
    case "publicPhone":
    case "publicPhoneLocal":
      return `${secret} needs --signup <address> and PUBLIC_PHONE (Wren's business number) set`;
    case "password":
      return "password needs --signup <address> or --new-password <address>";
    case "code":
      return 'code is the code mailed to the address this session last typed (or --codes <inbox>); name another with place{secret:"code@<address>"}';
    default:
      return `no flag gives "${secret}": names are phone, phoneLocal, publicPhone, publicPhoneLocal, email, password, code, code@<address>, <site>.username|password|code|phone|phoneLocal|<detail>, card.*, card.code (the bank's text)`;
  }
}

export const toLocatorHints = (h: z.infer<typeof hintsSchema>): LocatorHints => ({
  tag: h.tag ?? "",
  role: h.role ?? null,
  name: h.name ?? null,
  text: h.text ?? null,
  placeholder: h.placeholder ?? null,
  id: h.id ?? null,
  testId: h.testId ?? null,
  href: h.href ?? null,
  inputType: h.inputType ?? null,
  ...(h.css ? { css: h.css } : {}),
  ...(h.nth ? { nth: h.nth } : {}),
  ...(h.frame ? { frame: h.frame } : {}),
});

/** `autobrowse cmd help`: each command with its keys (`?` = optional), read off the schema so it never drifts; the one guide a session outside this repo gets. */
export function commandHelp(): string {
  const rows = commandSchema.options.map((o) => {
    const { cmd, ...rest } = (o as unknown as z.ZodObject).shape;
    const keys = Object.entries(rest).map(([k, v]) =>
      v.safeParse(undefined).success ? `${k}?` : k,
    );
    return [(cmd as z.ZodLiteral).value, ...keys].join(" ");
  });
  return [
    ...rows.sort(),
    "",
    `hints: ${HINT_KEYS}`,
    'iframes: snapshot lists a frame\'s controls under frame "<chain>"; plain hints reach them, `frame` pins one',
    "guide: the autobrowse skill, explore.md",
  ].join("\n");
}
