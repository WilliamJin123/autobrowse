/**
 * The explore command grammar: every command as a zod schema, which ones only look, which cannot
 * batch, and the hints a command names turned into locator hints. Each command's `.meta` and each
 * key's `.describe` are the reference (`autobrowse cmd help`): designs/2026-12-15-command-help.md.
 */
import { z } from "zod";
import { desktopActSchema } from "../desktop/types.js";
import type { LocatorHints } from "../recorder/types.js";

/** An unknown key is refused, never dropped: a `label` hint once matched nothing, silently (12-03). */
const HINT_KEYS =
  "tag, role, name, text, placeholder, id, testId, href, inputType, css, nth, frame, mark, ref";
const hint = (words: string) => z.string().nullable().optional().describe(words);
const hintsSchema = z
  .strictObject(
    {
      tag: hint("the element's tag (`button`, `input`)"),
      role: hint("its ARIA role (`button`, `textbox`, `link`); best with `name`"),
      name: hint("its accessible name, as `aria` and `snapshot` show it"),
      text: hint("its visible text"),
      placeholder: hint("an input's placeholder"),
      id: hint("its DOM id"),
      testId: hint("its `data-testid`"),
      href: hint("a link's href"),
      inputType: hint("an input's type (`email`, `password`)"),
      css: hint("a CSS selector; with `nth` when it matches more than one"),
      nth: z
        .number()
        .int()
        .nonnegative()
        .nullable()
        .optional()
        .describe("which of several matches, from 0"),
      frame: hint(
        "inside an iframe: its selector chain from the page, as `aria` names it. Plain hints reach frame controls without it; it pins one frame. Never on a 3-D Secure `place`",
      ),
      mark: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
          "a number from the last `marks` picture, in place of the rest; the act journals real hints",
        ),
      ref: z
        .string()
        .regex(/^(?:f\d+)?e\d+$/)
        .optional()
        .describe(
          "a ref from the last `aria` (`e12`; `f1e3` = in a frame), in place of the rest. Stale after the page changes: `aria` again",
        ),
    },
    {
      error: (i) =>
        i.code === "unrecognized_keys"
          ? `no hint ${(i.keys as string[]).map((k) => `"${k}"`).join(", ")}; hints take ${HINT_KEYS}`
          : undefined,
    },
  )
  .describe(
    "the control, by any subset of the hint keys (`autobrowse cmd help hints`). Hints that match 2+ visible controls answer `ambiguous` with `matches`: pick by `ref` or `nth`",
  );

/** What an act points at: the same hints a flow uses (`css` and `nth` included). */
export const targetSchema = z.object({ hints: hintsSchema });

const point = z
  .object({ x: z.number(), y: z.number() })
  .describe("a point {x, y}: in the control from its top-left with hints, else in the viewport");
/** Keys held through a click or a wheel (WA-1551). */
const modifiersSchema = z
  .array(z.enum(["Alt", "Control", "ControlOrMeta", "Meta", "Shift"]))
  .max(4)
  .optional()
  .describe("keys held through it (a shift-click, a ⌘-click, a ⌃-wheel zoom)");
const unitSchema = z
  .enum(["css", "device"])
  .optional()
  .describe(
    "the point's unit: `css` px (default) or `device` px (screenshot px; twice as many at DPR 2)",
  );
const goal = z
  .string()
  .optional()
  .describe("what the act is for, in words; the journal and a walk keep it");
const optHints = (words: string) => hintsSchema.optional().describe(words);
const keyName = (words: string) =>
  z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]*$/)
    .describe(words);
const kebab = (words: string) =>
  z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/)
    .describe(words);
const limit = z
  .number()
  .int()
  .positive()
  .optional()
  .describe(
    "answer chars before it is compacted; each gap says what it left out and `whole` holds all of it",
  );
const confirm = (words: string) => z.boolean().optional().describe(words);

/** A command's reference: its first sentence is its line in `cmd help`; one example each. */
const doc = <T extends z.ZodType>(s: T, description: string, example: Record<string, unknown>) =>
  s.meta({ description, examples: [example] });

/** `code_eval` was `eval` until 2026-12-16: the old name still parses, as the new one. */
const codeEval = z.literal(["code_eval", "eval"]).transform(() => "code_eval" as const);

export const commandSchema = z.discriminatedUnion("cmd", [
  doc(
    z.object({
      cmd: z.literal("open"),
      url: z.string().url().describe("the page to load"),
      reload: z.boolean().optional().describe("load it even when it is the start page, untouched"),
    }),
    "Load a URL. The answer adds `status` (400+) and `wall` (`kind`, `by`; a sign-in wall names `signIn` and `accounts`). A captcha gets one solve first. The start page with nothing done since answers `stayed:true` and loads nothing.",
    { cmd: "open", url: "https://example.com/pricing" },
  ),
  doc(
    z
      .object({
        cmd: z.literal("click"),
        hints: optHints("the control to click"),
        goal,
        at: point.optional(),
        unit: unitSchema,
        count: z.number().int().min(1).max(3).optional().describe("2: a double click"),
        button: z.enum(["left", "right", "middle"]).optional().describe("the mouse button"),
        modifiers: modifiersSchema,
      })
      .refine(
        (c) => c.hints || c.at,
        "click takes hints, or at (a page point) as the last fallback",
      ),
    "Click a control. The answer adds `tabs` (a new tab opened) or `invalid` (a form field the site flags). `at` alone is a viewport point: the last fallback after hints, a ref and a mark. A click that downloads answers `downloads`. Give a submit or pay click an `id`.",
    { cmd: "click", hints: { role: "button", name: "Continue" }, goal: "go to the payment step" },
  ),
  doc(
    targetSchema.extend({
      cmd: z.literal("fill"),
      value: z.string().describe("the text; a date as `YYYY-MM-DD`"),
      goal,
    }),
    "Set a field's value (it clears what was there).",
    { cmd: "fill", hints: { role: "textbox", name: "Company" }, value: "Wren" },
  ),
  doc(
    targetSchema.extend({
      cmd: z.literal("drag"),
      from: point.describe("where to press, in the control from its top-left"),
      to: point.describe("where to let go, in the control from its top-left"),
    }),
    "Press at `from` and carry to `to`: a slider, a captcha piece.",
    { cmd: "drag", hints: { role: "slider" }, from: { x: 5, y: 10 }, to: { x: 180, y: 10 } },
  ),
  doc(
    targetSchema.extend({
      cmd: z.literal("place"),
      secret: z
        .string()
        .min(1)
        .describe(
          "the secret's name: `password`, `code` (the code mailed to the address this session typed), `code@<address>`, `<site>.password|username|code|<detail>`, `profile.phone` (`.birthday#month` = one date part), `card.*`, `card.code` (the bank's text). signup.md",
        ),
      goal,
    }),
    "Type a secret the caller holds into a field; the value never crosses the socket or the answer. A 3-D Secure `card.code` works only after `place card.*` in this session, inside the yes or a `spend --grant`, within 10 min; it waits 90 s for the newest text.",
    { cmd: "place", hints: { inputType: "password" }, secret: "github.password" },
  ),
  doc(
    targetSchema.extend({
      cmd: z.literal("select"),
      value: z.string().describe("the option's label or value"),
      goal,
    }),
    "Pick an option in a native `<select>`.",
    { cmd: "select", hints: { name: "Country" }, value: "Canada" },
  ),
  doc(
    targetSchema.extend({
      cmd: z.literal("press"),
      key: z.string().describe("a key (`Enter`, `Tab`, `ArrowDown`)"),
      goal,
    }),
    "Press a key on a control.",
    { cmd: "press", hints: { role: "combobox", name: "Search" }, key: "Enter" },
  ),
  doc(
    targetSchema.extend({ cmd: z.literal("hover"), goal }),
    "Move the pointer onto a control and leave it there: a hover menu opens, a hidden control shows.",
    { cmd: "hover", hints: { role: "button", name: "More" } },
  ),
  doc(
    targetSchema.extend({
      cmd: z.literal("upload"),
      files: z
        .array(z.string().min(1))
        .min(1)
        .describe("stored files by name (`file:resume`) or paths; never a temp copy"),
      goal,
    }),
    "Put files in a file input. A stored `doc` goes at once; a `paper` (an ID) asks William once per file and host.",
    { cmd: "upload", hints: { inputType: "file" }, files: ["file:resume"] },
  ),
  doc(
    z.object({
      cmd: z.literal("files"),
      all: z.boolean().optional().describe("every stored file, not only this session's set"),
    }),
    "The files this session has (`--files <set>` on start): name, kind, type, size, note.",
    { cmd: "files" },
  ),
  doc(
    z.object({ cmd: z.literal("logins"), q: z.string().optional().describe("filter by words") }),
    "Stored login names (never a secret), the page host's first. Sign in with any of them: `flow` `page-login` with `plan.site`.",
    { cmd: "logins", q: "github" },
  ),
  doc(
    z.object({
      cmd: z.literal("read_file"),
      name: z.string().min(1).describe("the stored file's name"),
      limit: z.number().int().positive().optional().describe("chars at most"),
    }),
    "A stored doc's text (a resume, a transcript), to fill fields by hand. A paper has none. Audited.",
    { cmd: "read_file", name: "resume" },
  ),
  doc(
    z.object({
      cmd: z.literal("type"),
      text: z.string().describe("the keys to type"),
      hints: optHints("the control to click first; absent = whatever has focus"),
      speed: z.number().min(0.5).max(3).optional().describe("keys this many times faster (a film)"),
    }),
    "Type keys like a person, into the control at `hints` (clicked first) or the focused one. Journaled as that control's input; with no clicked control it is not, so a flow lacks it: use `fill` for a plain field. For an editor that ignores `fill` (a code editor, a rich text box).",
    { cmd: "type", hints: { role: "textbox", name: "Message" }, text: "Hello" },
  ),
  doc(
    z.object({
      cmd: z.literal("paste"),
      text: z.string().min(1).max(100_000).describe("the text to paste"),
      hints: optHints("the control to click first; absent = whatever has focus"),
    }),
    "Paste text in one act, as a person's Cmd+V: a paste event, then one insert. The clipboard is not touched. Only for routine long text where `type` is slow: a mail body, a doc, a long form answer. Never on a test, a sign-in or sign-up page, or a page with a captcha: they flag pasted text as a bot, and paste refuses there. A plain field: `fill`.",
    {
      cmd: "paste",
      hints: { role: "textbox", name: "Message body" },
      text: "Hi Blake,\n\nThank you.",
    },
  ),
  doc(
    z.object({
      cmd: z.literal("key"),
      key: z.string().describe("a key or a combo (`Escape`, `Meta+a`)"),
    }),
    "Press a key into whatever has focus.",
    { cmd: "key", key: "Escape" },
  ),
  doc(
    z
      .object({
        cmd: z.literal("scroll"),
        dy: z.number().int().min(-20_000).max(20_000).optional().describe("px down; minus = up"),
        dx: z.number().int().min(-20_000).max(20_000).optional().describe("px right; minus = left"),
        hints: optHints("the pane to scroll instead of the page (a dialog's list, a sidebar)"),
        at: point.optional().describe("a viewport point the pointer wheels over (a map, a canvas)"),
        unit: unitSchema,
        modifiers: modifiersSchema.describe('`["ControlOrMeta"]` zooms a canvas (Figma, Maps)'),
      })
      .refine((c) => c.dy || c.dx || c.hints, "scroll takes dy or dx, or hints to bring into view"),
    "Wheel the page, human-paced; `hints` with no `dy` or `dx` brings that control into view. Answers `moved`, `loaded`, `changed`. Acts scroll to their control themselves: scroll only to read or to load more rows.",
    { cmd: "scroll", dy: 1200 },
  ),
  doc(
    z.object({ cmd: z.literal("pause") }),
    "Hand the browser to a person; their acts are journaled. End a turn at a person's step with it and report the port: it waits 40 min.",
    { cmd: "pause" },
  ),
  doc(
    z.object({ cmd: z.literal("resume") }),
    "Take the browser back after `pause`. It cannot end a Pause the person pressed on the panel.",
    { cmd: "resume" },
  ),
  doc(
    z.object({
      cmd: z.literal("aria"),
      hints: optHints("scope the tree to this element"),
      limit: limit.describe("chars before it is compacted (12,000)"),
      raw: z
        .boolean()
        .optional()
        .describe("secret-shaped strings unmasked. Never on a page that shows a key"),
      extras: z
        .boolean()
        .optional()
        .describe("also the controls the tree leaves out: closed shadow roots, script-only cards"),
      refs: z
        .boolean()
        .optional()
        .describe("`[ref=e12]` on each line, to act with `hints:{ref}`; on unless false"),
      since: z
        .boolean()
        .optional()
        .describe("only what changed since the last `aria` of this scope on this page"),
    }),
    "The page's accessibility tree, masked, with a ref per line and iframes inline. Use it when `snapshot` is not enough.",
    { cmd: "aria", hints: { role: "dialog" } },
  ),
  doc(
    z.object({
      cmd: z.literal("snapshot"),
      limit,
      since: z
        .boolean()
        .optional()
        .describe("only what changed since the last `snapshot` on this page"),
    }),
    'One line per control, state last (`[checked]`, `[disabled]`, `[expanded]`, `[filled]`/`[empty]`, `[value=…]`), with `label=`, `options=`, `in=<row>`. A frame\'s controls sit under `frame "<chain>":`; hints reach them with no chain. Start here.',
    { cmd: "snapshot" },
  ),
  doc(
    z.object({
      cmd: z.literal("text"),
      limit,
      raw: z.boolean().optional().describe("secret-shaped strings unmasked"),
      article: z
        .boolean()
        .optional()
        .describe("the main article only (Readability), on a news or blog page"),
      layout: z.boolean().optional().describe("false = DOM order"),
      coords: z.boolean().optional().describe("`@x,y` on each line"),
    }),
    "The page's words as laid out (`Price | $40`, `[col 1/2]`), frame words too.",
    { cmd: "text", article: true },
  ),
  doc(z.object({ cmd: z.literal("url") }), "The page's URL.", { cmd: "url" }),
  doc(
    z.object({ cmd: z.literal("reload") }),
    "Load the page again: a re-read, never journaled, so no flow replays it.",
    { cmd: "reload" },
  ),
  doc(
    z.object({
      cmd: z.literal("errors"),
      last: z.number().int().positive().optional().describe("only the newest n"),
      clear: z.boolean().optional().describe("empty the log"),
    }),
    "What the pages threw that nothing caught, every tab, newest last. A click that does nothing: read its `pageErrors`.",
    { cmd: "errors", last: 5 },
  ),
  doc(
    z.object({ cmd: z.literal("pages") }),
    "Every open page (an OAuth popup beside the main one). A tab your command opened closes on `open` or `page main`: read it first.",
    { cmd: "pages" },
  ),
  doc(
    z.object({
      cmd: z.literal("page"),
      index: z
        .union([z.number().int().min(0), z.literal("main")])
        .describe('a `pages` index, or "main"'),
    }),
    "Switch to another open page.",
    { cmd: "page", index: 1 },
  ),
  doc(
    z.object({
      cmd: z.literal("screenshot"),
      ifChanged: z
        .boolean()
        .optional()
        .describe("no new file, `unchanged:true`, when under `threshold` of pixels changed"),
      threshold: z.number().min(0).max(1).optional().describe("the share of pixels (0.01)"),
    }),
    "A picture of the page. Card fields are masked. Never shoot a captcha or a revealed key.",
    { cmd: "screenshot", ifChanged: true },
  ),
  doc(
    z.object({
      cmd: z.literal("proof"),
      url: z.string().url().optional().describe("this page when absent"),
      widths: z
        .array(z.number().int().min(240).max(2560))
        .min(1)
        .max(4)
        .optional()
        .describe("px (390, 1280)"),
      against: z
        .string()
        .min(1)
        .optional()
        .describe("an earlier proof's file: its `drift`, by identity"),
      force: z.boolean().optional().describe("run it on a page with typed values; they are lost"),
    }),
    "Load the page at each width: sideways scroll, boxes past the edge, cut text, page errors, broken assets, a full-page shot each (`flags`). It reloads, so it refuses after a fill on this page unless `force`.",
    { cmd: "proof", widths: [390, 1280] },
  ),
  doc(
    z.object({ cmd: z.literal("marks") }),
    "A screenshot with a numbered box on each control in view, and the list `{n, tag, role, name}`: for controls `aria` does not name. Act with `hints:{mark:n}`. A missed act answers it too.",
    { cmd: "marks" },
  ),
  doc(
    z.object({
      cmd: z.literal("window"),
      place: z
        .string()
        .min(1)
        .max(64)
        .optional()
        .describe("`explore --window` presets (`right`, `left-third`) or `x,y,w,h` (points or %)"),
      x: z.number().int().min(-20_000).max(20_000).optional().describe("screen points"),
      y: z.number().int().min(-20_000).max(20_000).optional().describe("screen points"),
      w: z.number().int().min(200).max(20_000).optional().describe("screen points"),
      h: z.number().int().min(150).max(20_000).optional().describe("screen points"),
      state: z
        .enum(["normal", "minimized", "maximized", "fullscreen"])
        .optional()
        .describe("the window state"),
    }),
    "Move or size Chrome's own window (headed only; not `os place`). No field: where it is.",
    { cmd: "window", place: "right" },
  ),
  doc(
    z.object({
      cmd: z.literal("overlay"),
      on: z
        .boolean()
        .optional()
        .describe("turn it on or off for the session; headless draws only with `on:true`"),
      name: z.string().min(1).max(40).optional().describe("the cursor's label"),
      color: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .optional()
        .describe("the cursor's color, #rrggbb"),
      goal: z.string().optional().describe("the panel's goal line"),
      step: z.string().optional().describe("the panel's step line"),
      thought: z.string().optional().describe("the panel's thought line"),
      doing: z.string().optional().describe("the panel's doing line"),
      refs: z
        .array(z.object({ n: z.number().int().positive(), hints: hintsSchema }))
        .max(200)
        .optional()
        .describe("boxes to draw, each `{n, hints}`"),
      clear: z.boolean().optional().describe("empty it first"),
      open: z.boolean().optional().describe("open the island to its full card, or close it"),
      person: z
        .union([
          z.object({ pause: z.boolean() }).strict(),
          z.object({ note: z.string().min(1).max(500) }).strict(),
        ])
        .optional()
        .describe(
          "a scripted person (films): `{pause}` presses Pause or Resume, `{note}` sends a note. No OS input",
        ),
    }),
    "The headed panel a watcher reads, and boxes on controls (overlay.md). Optional.",
    { cmd: "overlay", step: "2/5 fill the form", doing: "typing the company" },
  ),
  doc(
    z.object({
      cmd: z.literal("network"),
      id: z.number().int().positive().optional().describe("one call, with its body"),
      pick: z.string().min(1).optional().describe("one path of that body (`data.items[0]`)"),
      find: z
        .string()
        .min(2)
        .optional()
        .describe("the calls whose body holds this page text, with key paths"),
      filter: z.string().optional().describe("on the URL or GraphQL query name"),
      all: z.boolean().optional().describe("also pages and non-JSON"),
      last: z.number().int().positive().optional().describe("the newest n groups (40)"),
      diff: z.boolean().optional().describe("call shapes against this site's last session"),
      scripts: z
        .boolean()
        .optional()
        .describe("API paths and GraphQL operations the page's scripts name, before any fires"),
      limit,
    }),
    "The page's JSON calls, redacted, grouped by URL shape and GraphQL name: ids, count, status, size, data keys. Before you scrape a list, find its JSON here; a flow reads it with `pageJson`/`pagedJson`/`captureJson` (src/browser/ladder.ts).",
    { cmd: "network", find: "Acme Corp" },
  ),
  doc(
    z.object({
      cmd: z.literal("memory"),
      find: z.string().min(2).optional().describe("the calls and fields whose name holds it"),
    }),
    "This site's calls from all earlier sessions, keys only. Look here before `network`.",
    { cmd: "memory", find: "followers" },
  ),
  doc(
    z.object({
      cmd: z.literal("html"),
      diff: z
        .boolean()
        .optional()
        .describe("lines added and removed since the last save of this URL shape"),
    }),
    "Save the page's HTML to a file, scripts emptied, redacted.",
    { cmd: "html" },
  ),
  doc(
    z.object({
      cmd: codeEval,
      js: z
        .string()
        .describe("an expression; with `hints`, a function of that element (`el => el.className`)"),
      raw: z.boolean().optional().describe("secret-shaped strings unmasked"),
      limit: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("answer chars (20,000); the whole goes to a file"),
      hints: optHints("the element `js` gets, run in its frame"),
      as: z
        .string()
        .regex(/^[a-z][a-zA-Z0-9]*$/)
        .optional()
        .describe("keep the answer as an output of the run under this name: a replay returns it"),
      goal: z
        .string()
        .optional()
        .describe(
          "what the script is for, in a few words; the panel shows it in place of the code",
        ),
    }),
    "Run script in the page. Last resort: the payment gate forbids it near a pay act. The run keeps it: a script that clicks, sets or sends runs again in a replay. Reading what the goal asked for: name it with `as`.",
    { cmd: "code_eval", goal: "read the page title", js: "document.title", as: "title" },
  ),
  doc(targetSchema.extend({ cmd: z.literal("count") }), "How many controls match the hints.", {
    cmd: "count",
    hints: { css: "li.result" },
  }),
  doc(
    targetSchema.extend({
      cmd: z.literal("read"),
      as: keyName("the output name it is kept under; none sent = `read1`, `read2`…"),
    }),
    "Read a control's text into the output under `as`. Journaled, so the flow reads it too.",
    { cmd: "read", hints: { testId: "order-number" }, as: "orderNumber" },
  ),
  doc(
    z.object({
      cmd: z.literal("records"),
      as: keyName("the output name"),
      goal: z.string().min(1).describe("what the rows are, in words"),
      fields: z
        .array(
          z.object({
            key: keyName("the field's name"),
            says: z.string().describe("what the field holds, in words"),
            optional: z.boolean().optional().describe("a row may lack it"),
          }),
        )
        .min(1)
        .describe("the row's fields, `{key, says, optional?}`"),
      key: z.string().optional().describe("the field that dedupes rows (the first one)"),
      code: z
        .string()
        .min(10)
        .optional()
        .describe(
          "a function body over `root` (the document) returning plain objects, run sandboxed; absent = the model writes one",
        ),
      max: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("rows to reach; it scrolls a feed for more"),
      min: z.number().int().nonnegative().optional().describe("0: the list may be empty"),
      raw: z.boolean().optional().describe("secret-shaped strings unmasked"),
    }),
    "A list page as checked rows. Journaled as a records op, so a walk replays it with no model.",
    {
      cmd: "records",
      as: "jobs",
      goal: "open roles",
      fields: [
        { key: "title", says: "the role's title" },
        { key: "url", says: "its link" },
      ],
    },
  ),
  doc(
    targetSchema.extend({
      cmd: z.literal("keep"),
      env: z
        .string()
        .regex(/^[A-Z][A-Z0-9_]*$/)
        .describe("the env name it fills"),
      key: z
        .string()
        .regex(/^[a-z0-9-]+@[a-z0-9._-]+$/)
        .optional()
        .describe(
          "keep it as a vault API key at `vendor@label` (a vendor's second key); absent: an env value only",
        ),
      confirm: confirm(
        "yes to the question the server asked about this name: only after William's yes, or when this session made that value",
      ),
    }),
    "Store a key the site shows (`.env` here, SSM in prod); no value is answered or journaled. A name that holds another value answers `{kept:false, held, question}` and writes nothing: keep both, the new one named by its use. A vault label that holds another key is refused: `creds key rotate`, William's call.",
    { cmd: "keep", hints: { testId: "api-key" }, env: "ACME_API_KEY" },
  ),
  doc(
    z.object({
      cmd: z.literal("seed"),
      confirm: confirm("replace a login's other seed: only after William's yes"),
    }),
    "Seal the authenticator seed the page shows (a QR's link or a setup key) into this site's login; it is never answered. Then `place{secret:\"<site>.code\"}` types codes.",
    { cmd: "seed" },
  ),
  doc(
    z.object({ cmd: z.literal("note"), text: z.string().describe("the note") }),
    "A note in the journal for whoever reads the run.",
    { cmd: "note", text: "the form has a second page after Submit" },
  ),
  doc(
    z.object({ cmd: z.literal("cut"), name: kebab("the part's name") }),
    "A named part of the run starts here: `walks cut` builds each part as its own walk.",
    { cmd: "cut", name: "checkout" },
  ),
  doc(
    z.object({
      cmd: z.literal("download"),
      as: keyName("the name it is kept under, beside the session"),
      url: z.string().min(1).optional().describe("relative to the page"),
      hints: optHints("a link whose href it fetches"),
    }),
    "Fetch a file with the page's sign-in. Journaled.",
    { cmd: "download", as: "invoice", hints: { role: "link", name: "Download PDF" } },
  ),
  doc(
    z.object({
      cmd: z.literal("goal"),
      text: z.string().min(1).max(500).describe("the goal, in words"),
    }),
    "What this run is for. Send it first: the history groups runs by it, walks are built from it, and a new `goal` starts the next run.",
    { cmd: "goal", text: "export last month's invoices" },
  ),
  doc(
    z.object({
      cmd: z.literal("waitNote"),
      timeoutS: z.number().int().min(1).max(600).optional().describe("seconds (60)"),
    }),
    "Wait for the person's next panel note: `{notes}`, `[]` at the timeout. From a chat use `autobrowse cmd wait` in the background instead.",
    { cmd: "waitNote", timeoutS: 120 },
  ),
  doc(
    z.object({
      cmd: z.literal("human"),
      why: z.string().min(1).max(300).describe("the step, in words"),
    }),
    "A step only the person can do: the toast and the hub's Needs you row, till your next command.",
    { cmd: "human", why: "tap Approve on the phone" },
  ),
  doc(
    z.object({
      cmd: z.literal("done"),
      outcome: z.enum(["achieved", "failed"]).describe("the verdict"),
      summary: z.string().max(500).optional().describe("what happened, in a line"),
    }),
    "End this run in the history; the session stays open. Send it before `save`.",
    { cmd: "done", outcome: "achieved", summary: "3 invoices saved" },
  ),
  doc(
    z.object({ cmd: z.literal("captcha") }),
    "Solve the captcha on the page: `{solved, triesLeft, code?, next?}`. Journaled, so the flow solves it too. A reply that sees one adds `captcha:{seen, next}`: do `next` (a `widget`: just before submit).",
    { cmd: "captcha" },
  ),
  doc(
    z.object({
      cmd: z.literal("wait"),
      text: z.string().min(1).optional().describe("until this text shows"),
      gone: z.string().min(1).optional().describe("until this text leaves"),
      url: z.string().min(1).optional().describe("until the URL holds it"),
      hints: optHints("until this control shows"),
      hidden: z.boolean().optional().describe("with `hints`: until it hides"),
      idle: z.literal(true).optional().describe("until the network goes quiet"),
      download: z.literal(true).optional().describe("until the next download is saved"),
      ms: z
        .number()
        .int()
        .positive()
        .max(10_000)
        .optional()
        .describe("a plain pause (10 s at most): an animation, a site's rate"),
      timeout: z
        .number()
        .int()
        .positive()
        .max(60_000)
        .optional()
        .describe("ms (15 s; 60 s at most)"),
    }),
    "Wait for one thing. Not journaled.",
    { cmd: "wait", text: "Saved" },
  ),
  doc(
    z.object({
      cmd: z.literal("dialog"),
      accept: z.boolean().optional().describe("the answer to the next confirm or prompt"),
      text: z.string().max(2_000).optional().describe("a prompt's reply"),
    }),
    "Native dialogs (confirm, prompt, alert, leave page). No `accept`: the log. With it: the answer to the next one only; send it before the act. Default: yes to alert and leave page, no to confirm and prompt.",
    { cmd: "dialog", accept: true },
  ),
  doc(
    z.object({
      cmd: z.literal("flow"),
      name: kebab(
        "a workflow (`autobrowse workflows`), a leg (`linkedin-create-post`), `<site>-login` or `page-login`",
      ),
      plan: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(
          "its inputs; `account` (`google@wren`, a role or an address) picks the account, else the profile's own",
        ),
      fresh: z.boolean().optional().describe("start over, not from where it stopped"),
      choice: z.string().min(1).optional().describe("the option a `choose` gate asked for"),
    }),
    "Run a compiled workflow on this page, any site's (`otherSite` names it). Answers `{status, steps, gate?, account?, otherSite?, wall?, url}`; the page stays where it ended. `<site>-login` types the stored login, never you. `human`: say what the step is and wait. `waiting`: the person fixes it, you resend; the step reruns from its first `open`. `choose`: resend with `choice`. `failed`: a resend goes on. A secret flow journals only its start and end. workflows.md",
    { cmd: "flow", name: "github-login", plan: { account: "wren" } },
  ),
  doc(
    z.object({
      cmd: z.literal("code"),
      as: keyName("the output name"),
      code: z
        .string()
        .min(1)
        .max(20_000)
        .describe(
          "an async body over `fp.open`, `fp.act(op, hints, {goal, view?})`, `fp.read`, `fp.has(hints, ms?)`, `fp.json(url, {method?, headers?, body?})` (page cookies), `fp.wait`, `fp.human`, `fp.each(items, async (tab, item) => …)` (3 tabs), `records({…})`, `log`, `plan`, `rows`. No `Date.now()`, `Math.random()` or secrets",
        ),
      plan: z
        .record(z.string().regex(/^[a-z][a-zA-Z0-9]*$/), z.string())
        .optional()
        .describe('its inputs, strings (a list is one string, `"a b c"`); every input goes here'),
      fresh: z.boolean().optional().describe("start over"),
      started: z
        .enum(["ran", "redo"])
        .optional()
        .describe("an act a run left `started`: count it done, or do it again"),
    }),
    "Your loop over the flow primitives, for more than a few same acts. Answers `{rows, first, calls, stored, log?, url}`; `failed:{call, i, url, log, error}`: fix it and resend, saved reads return at once. A rerun skips a done click, press or script; mark a click that only changes the view `{view:true}`. Journaled as one row: `save` compiles it. workflows.md",
    {
      cmd: "code",
      as: "titles",
      plan: { base: "https://example.com/jobs", pages: "3" },
      code: "for (let p = 1; p <= Number(plan.pages); p++) { await fp.open(plan.base + '?page=' + p); rows.push(...await records({fields:[{key:'title',says:'job title'}], code:\"return [...root.querySelectorAll('h2')].map(h => ({title: h.textContent}))\"})); }",
    },
  ),
  doc(
    z.object({
      cmd: z.literal("tools"),
      site: z.string().min(1).optional().describe("that site's workflows"),
      find: z.string().min(1).max(200).optional().describe("a fuzzy search over all of them"),
    }),
    "The workflows `flow` can run. No field: the sites and their counts. The first answer on a known site lists them by itself.",
    { cmd: "tools", site: "github" },
  ),
  doc(
    z.object({
      cmd: z.literal("siteNotes"),
      site: z.string().min(1).optional().describe("another site's; absent = this page's"),
    }),
    "The quirks known for a site: rules the code cannot fix. The first answer on a known host carries them by itself as `siteNotes`.",
    { cmd: "siteNotes", site: "google" },
  ),
  doc(
    z.object({ cmd: z.literal("save"), name: kebab("the recording's name") }),
    "Write the journal as a recording under `recordingsDir/<name>`; `autobrowse compile <name>` makes it a workflow.",
    { cmd: "save", name: "export-invoices" },
  ),
  doc(
    z.object({
      cmd: z.literal("journal"),
      last: z.number().int().positive().optional().describe("only the newest n"),
    }),
    "What is recorded so far.",
    { cmd: "journal", last: 5 },
  ),
  doc(
    z.object({
      cmd: z.literal("os"),
      act: desktopActSchema.describe("the desktop act, by `op` (desktop.md)"),
    }),
    "An act on the desktop, outside the browser: apps, windows, menus, keys, a shell. desktop.md",
    { cmd: "os", act: { op: "windows", app: "Ghostty" } },
  ),
  doc(
    z.object({
      cmd: z.literal("close"),
      keep: z
        .boolean()
        .optional()
        .describe("the journal stays; the next session on this port resumes it"),
      why: z.string().max(300).optional().describe("who closed it and why, for the history"),
      outcome: z
        .enum(["achieved", "failed"])
        .optional()
        .describe("the verdict, as `done` takes it"),
      summary: z.string().max(500).optional().describe("with `outcome`: what happened, in a line"),
      unlessPaused: z
        .boolean()
        .optional()
        .describe("a paused session stays open and answers `{paused:true}`"),
    }),
    'End the session with no verdict. Use `autobrowse stop achieved|failed "…"` instead.',
    { cmd: "close" },
  ),
  doc(
    z.object({
      cmd: z.literal("batch"),
      cmds: z
        .array(z.record(z.string(), z.unknown()))
        .min(1)
        .max(30)
        .describe("the commands, in order (30 at most)"),
    }),
    "Several commands in one call, in order, stopping at the first that fails; all are checked before any runs. One page diff for the lot. Put sure acts (a form and its submit) here; a pay click goes alone.",
    {
      cmd: "batch",
      cmds: [
        { cmd: "fill", hints: { name: "Email" }, value: "a@b.co" },
        { cmd: "click", hints: { role: "button", name: "Next" } },
      ],
    },
  ),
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
  "paste",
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
  "siteNotes",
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
  "siteNotes",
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
  "type",
  "paste",
  "keep",
  "captcha",
  "code_eval",
  "records",
  "code",
  "download",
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
  "type",
  "paste",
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

/** Words on a key, through its optional and nullable wrappers. */
const wordsOf = (s: z.ZodType): string => {
  let x: z.ZodType = s;
  while (!x.description && "unwrap" in x && typeof x.unwrap === "function") x = x.unwrap();
  return x.description ?? "";
};
type JsonSchema = {
  type?: string;
  enum?: unknown[];
  const?: unknown;
  anyOf?: JsonSchema[];
  items?: JsonSchema;
};
const shortType = (j: JsonSchema): string =>
  j.enum
    ? j.enum.join("|")
    : j.const !== undefined
      ? JSON.stringify(j.const)
      : j.anyOf
        ? j.anyOf
            .map(shortType)
            .filter((t) => t !== "null")
            .join("|")
        : j.type === "integer"
          ? "int"
          : j.type === "array"
            ? `${shortType(j.items ?? {})}[]`
            : (j.type ?? "any");
const typeOf = (s: z.ZodType): string => {
  let x: z.ZodType = s;
  const hints = hintsSchema as z.ZodType;
  while ("unwrap" in x && typeof x.unwrap === "function" && x !== hints) x = x.unwrap();
  if (x === hints) return "hints";
  try {
    return shortType(z.toJSONSchema(x, { unrepresentable: "any" }) as JsonSchema);
  } catch {
    return "any";
  }
};
const optional = (s: z.ZodType) => s.safeParse(undefined).success;

/** A command's name off its schema; one renamed reads as the name it has now. */
const cmdName = (s: z.ZodType) => s.parse([...(s._zod.values ?? [])][0]) as Command["cmd"];

/** One command as `cmd help` and `list` read it. */
export interface CommandDoc {
  cmd: Command["cmd"];
  description: string;
  example: Record<string, unknown> | null;
  keys: { name: string; type: string; optional: boolean; words: string }[];
}
export function commandDocs(): CommandDoc[] {
  return commandSchema.options.map((o) => {
    const { cmd, ...rest } = (o as unknown as z.ZodObject).shape;
    const meta = (o as z.ZodType).meta() as
      | { description?: string; examples?: unknown[] }
      | undefined;
    return {
      cmd: cmdName(cmd as z.ZodType),
      description: meta?.description ?? "",
      example: (meta?.examples?.[0] as Record<string, unknown> | undefined) ?? null,
      keys: Object.entries(rest).map(([name, v]) => ({
        name,
        type: typeOf(v as z.ZodType),
        optional: optional(v as z.ZodType),
        words: wordsOf(v as z.ZodType),
      })),
    };
  });
}
const firstSentence = (s: string) => s.split(/(?<=\.)\s/)[0] ?? s;
const keyRow = (k: { name: string; type: string; optional: boolean; words: string }) =>
  `  ${`${k.name}${k.optional ? "?" : ""}`.padEnd(14)} ${k.type.padEnd(14)} ${k.words}`;

/**
 * `autobrowse cmd help [name]`: read off the schema so it never drifts; the one guide a session
 * outside this repo gets. No name: a line per command. A name: that command in full; `hints`: the hint keys.
 */
export function commandHelp(name?: string): string {
  const docs = commandDocs();
  if (name === "hints")
    return [
      wordsOf(hintsSchema),
      ...Object.entries(hintsSchema.shape).map(([k, v]) =>
        keyRow({
          name: k,
          type: typeOf(v as z.ZodType),
          optional: true,
          words: wordsOf(v as z.ZodType),
        }),
      ),
    ].join("\n");
  if (name) {
    const d = docs.find((x) => x.cmd === (name === "eval" ? "code_eval" : name));
    if (!d) throw new Error(`no command "${name}": autobrowse cmd help lists them`);
    const c = d.cmd;
    return [
      `${c}: ${d.description}`,
      ...d.keys.map(keyRow),
      ...(d.example ? [`example: ${JSON.stringify(d.example)}`] : []),
      [
        `in a batch: ${UNBATCHABLE.has(c) ? "no" : "yes"}`,
        `in a --look-only session: ${LOOK_ONLY.has(c) ? "yes" : "no"}`,
        `answers what changed: ${LOOKS.has(c) ? "yes" : "no"}`,
      ].join(". "),
    ].join("\n");
  }
  const rows = docs.map(
    (d) =>
      `${[d.cmd, ...d.keys.map((k) => (k.optional ? `${k.name}?` : k.name))].join(" ")}: ${firstSentence(d.description)}`,
  );
  return [
    ...rows.sort(),
    "",
    `hints: ${HINT_KEYS} (cmd help hints)`,
    'iframes: snapshot lists a frame\'s controls under frame "<chain>"; plain hints reach them, `frame` pins one',
    "id: on any command (1–80 of A-Za-z0-9.:_-), a resend gets the first answer (`repeat:true`), never a second act",
    "cmd help <name>: one command in full, with an example. Guide: the autobrowse skill, explore.md",
  ].join("\n");
}
