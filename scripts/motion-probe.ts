// Motion probe (Canon SV-25, granule/probe): plays every transition of the live viewer's and the hub's
// machines in Chromium on the harness, and flags a look that changed with no motion, a named motion
// that never played, or a page that left its machine's state. WA-1630.
// usage: pnpm probe:motion [viewer|hub]   (ONLY=<word>: specs whose name has it)
import { type ChildProcess, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ProbeSpec, probe } from "@william_jin/granule/probe";
import { type BrowserContext, chromium, type Page } from "playwright";
import type { AnyMachineSnapshot, EventObject } from "xstate";
import { hubMachine } from "../src/browser/hub-machine.js";
import { viewerMachine } from "../src/browser/viewer-machine.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4790 + Math.floor(Math.random() * 100);
const BASE = `http://127.0.0.1:${PORT}`;

/** tsx keeps function names with a `__name` helper; page-side functions need it too */
const prepPage = (ctx: BrowserContext) =>
  ctx.addInitScript({ content: "window.__name = (f) => f;" });
/** the hub: Date stops, so a "4m" label never ticks mid-step; timers and animations still run */
const prepHub = async (ctx: BrowserContext) => {
  await prepPage(ctx);
  await ctx.clock.setFixedTime(new Date());
};

// ---- the viewer: the harness plays the session (k=probe, POST /probe) ----

const hello = (readOnly: boolean) => ({
  t: "hello",
  site: "jobs.example.com",
  scale: 1,
  view: { w: 1280, h: 800 },
  fixed: false,
  needs: null,
  window: true,
  readOnly,
  signing: null,
  term: null,
  termLines: [],
});
const ACCOUNTS = {
  provider: "google",
  accounts: [
    { user: "jordan@example.com", key: "google:jordan", own: true },
    { user: "jordan.work@example.org", key: "google:work" },
  ],
};
const tabs = (accounts: typeof ACCOUNTS | null) => ({
  t: "tabs",
  tabs: [
    {
      id: 1,
      title: "Careers 1",
      url: "https://jobs.example.com/apply/1",
      main: true,
      loading: false,
      ic: 0,
      on: true,
    },
  ],
  icons: [],
  overlay: false,
  accounts,
});

/** the session's side: a message, a frame or the socket's end; retried until the page's socket is up */
const drive = async (page: Page, body: object) => {
  for (let i = 0; i < 40; i++) {
    const r = await page.request.post(`${BASE}/probe`, { data: body });
    if (r.ok()) return;
    await page.waitForTimeout(50);
  }
  throw new Error("the page's session socket never opened");
};
const send = (page: Page, m: object) => drive(page, { send: m });
const click = (page: Page, sel: string, now: boolean) =>
  now ? page.locator(sel).first().dispatchEvent("click") : page.locator(sel).first().click();

type V = EventObject & Record<string, unknown>;
const viewerAct: ProbeSpec["act"] = {
  hello: (p, e) => send(p, hello(!!(e as V).readOnly)),
  frame: (p) => drive(p, { frame: true }),
  moving: (p, e) => send(p, { t: "moving", ...((e as V).on ? {} : { off: true }) }),
  closed: (p) => drive(p, { close: true }),
  needs: (p, e) => send(p, { t: "needs", why: (e as V).why }),
  signing: (p, e) => send(p, { t: "signing", as: (e as V).as }),
  "accounts.data": (p, e) => send(p, tabs((e as V).on ? ACCOUNTS : null)),
  accounts: (p, _, { now }) => click(p, "#acctb", now),
  // ⌘/ opens the sheet from anywhere; over the sheet it is a dismiss, so the button closes it
  sheet: (p, e, { now }) =>
    (e as V).via === "button" ? click(p, "#keys", now) : p.keyboard.press("Meta+Slash"),
  suggest: async (p, e) => {
    if (!(e as V).on) return p.locator("#url").fill("");
    await p.locator("#url").focus();
    await p.keyboard.type("j");
  },
  dismiss: (p) => p.keyboard.press("Escape"),
  menu: (p) =>
    send(p, {
      t: "select",
      options: [{ label: "Canada" }, { label: "United States" }, { label: "Mexico" }],
      rect: [200, 200, 240, 32],
      at: 0,
    }),
  "menu.pick": (p) => p.keyboard.press("Enter"),
  dialog: (p, e) =>
    send(p, {
      t: "dialog",
      id: ((e as V).m as { id: number }).id,
      type: "confirm",
      message: "Leave this page?",
    }),
  "dialog.answer": (p, _, { now }) => click(p, "#dlg .btn.p", now),
  "dialog.gone": (p, e) => send(p, { t: "dialog-gone", id: (e as V).id }),
};

const E = {
  hello: [
    { type: "hello", readOnly: true },
    { type: "hello", readOnly: false },
  ],
  frame: [{ type: "frame" }],
  moving: [
    { type: "moving", on: true },
    { type: "moving", on: false },
  ],
  closed: [{ type: "closed" }],
  needs: [
    { type: "needs", why: "a one-time code" },
    { type: "needs", why: "a phone number" },
    { type: "needs", why: null },
  ],
  signing: [
    { type: "signing", as: "jordan@example.com" },
    { type: "signing", as: "jordan.work@example.org" },
    { type: "signing", as: null },
  ],
  data: [
    { type: "accounts.data", on: true },
    { type: "accounts.data", on: false },
  ],
};
const overlays = (s: AnyMachineSnapshot) => [
  { type: "accounts" },
  { type: "sheet", via: s.matches({ overlay: "sheet" }) ? "button" : "keys" },
  { type: "suggest", on: true },
  { type: "suggest", on: false },
  { type: "dismiss" },
  { type: "menu", m: {} },
  { type: "menu.pick", i: 0 },
  { type: "dialog", m: { id: (s.context.dialog ?? 0) + 1 } },
  { type: "dialog.answer", accept: true },
  { type: "dialog.gone", id: s.context.dialog },
];
/** the session's own events: after its socket closed none can come */
const FROM_SESSION = new Set([
  "hello",
  "frame",
  "moving",
  "closed",
  "needs",
  "signing",
  "accounts.data",
  "menu",
  "dialog",
  "dialog.gone",
]);
const alive = (s: AnyMachineSnapshot, list: object[]) =>
  s.matches({ session: "ended" })
    ? list.filter((e) => !FROM_SESSION.has((e as EventObject).type))
    : list;
/** a region's spec starts once the run said hello and sent its first frame */
const lead = (s: AnyMachineSnapshot, rest: object[]) =>
  s.matches({ access: "unknown" })
    ? [E.hello[1]]
    : s.matches({ session: "connecting" })
      ? E.frame
      : rest;
const viewerKey = (s: AnyMachineSnapshot) =>
  `${JSON.stringify(s.value)}${s.context.accounts ? " accounts" : ""}${s.context.as ? ` as ${s.context.as}` : ""}`;

/** what the page shows, against the machine: each region's own element */
const viewerCheck = async (p: Page, s: AnyMachineSnapshot) => {
  const got = await p.evaluate(() => {
    const $ = (id: string) => document.getElementById(id);
    const on = (sel: string) => !!document.querySelector(sel);
    return {
      cover: $("cover")?.classList.contains("hide") ? null : ($("cvt")?.textContent ?? ""),
      ro: document.documentElement.classList.contains("ro"),
      needs: on("#needs.on"),
      busy: on("#acct.busy"),
      overlay:
        [
          ["sheet", "#sheet.on"],
          ["accounts", "#acct.open"],
          ["suggest", "#sug.on"],
          ["menu", "#menu.on"],
          ["dialog", "#dlg.on"],
        ]
          .filter(([, sel]) => on(sel as string))
          .map(([n]) => n)
          .join("+") || "none",
    };
  });
  const v = s.value as Record<string, string>;
  const cover = {
    connecting: "Connecting",
    moving: "Opening a window",
    ended: "The session ended",
  }[v.session as string];
  if ((cover ?? null) !== got.cover)
    return `cover shows ${got.cover ?? "nothing"}, the machine ${v.session}`;
  if (got.ro !== (v.access === "viewOnly"))
    return `view-only is ${got.ro}, the machine ${v.access}`;
  if (got.needs !== (v.needs === "asking"))
    return `needs bar ${got.needs ? "open" : "shut"}, the machine ${v.needs}`;
  if (got.busy !== (v.signin === "signing"))
    return `account button ${got.busy ? "busy" : "idle"}, the machine ${v.signin}`;
  if (got.overlay !== v.overlay) return `overlay shows ${got.overlay}, the machine ${v.overlay}`;
  return null;
};

const viewerSpec = (name: string, events: (s: AnyMachineSnapshot) => object[]): ProbeSpec => ({
  name: `viewer ${name}`,
  machine: viewerMachine,
  events: ((s: AnyMachineSnapshot) => alive(s, events(s))) as ProbeSpec["events"],
  key: viewerKey,
  act: viewerAct,
  check: viewerCheck,
  prep: prepPage,
  label: (e) => {
    const x = e as V;
    const arg = x.on ?? x.why ?? x.as ?? x.readOnly ?? x.via;
    return arg === undefined ? e.type : `${e.type} ${arg}`;
  },
});
const VIEWER = [
  viewerSpec("session", () => [...E.hello, ...E.frame, ...E.moving, ...E.closed]),
  viewerSpec("needs", (s) => lead(s, [...E.needs, ...E.closed])),
  viewerSpec("signin", (s) => lead(s, [...E.signing, ...E.data, ...E.closed])),
  viewerSpec("overlay", (s) =>
    lead(s, [...overlays(s), E.data[0] as object, E.signing[0] as object, ...E.closed]),
  ),
];

// ---- the hub: the harness's stub panes (rows=mix), one spec per region group ----

/** a hover or a timer opens or shuts the flyout: wait for the page to say so */
const flyout = (p: Page, open: boolean) =>
  p.waitForFunction((o) => document.documentElement.classList.contains("peek") === o, open);
const center = async (p: Page, sel: string) => {
  const b = await p.locator(sel).first().boundingBox();
  if (!b) throw new Error(`${sel} has no box`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
/** press on a handle and move a little: a real drag, held until drag.end */
const press = async (p: Page, sel: string, dx: number, dy: number) => {
  const c = await center(p, sel);
  await p.mouse.move(c.x, c.y);
  await p.mouse.down();
  await p.mouse.move(c.x + dx, c.y + dy, { steps: 4 });
};
/** let go; `park`: then leave the rail, or its hover opens the flyout (a step the tour did not play) */
const release = async (p: Page, e: EventObject) => {
  await p.mouse.up();
  if ((e as V).park) await p.mouse.move(900, 420);
};
const POP_OPEN: Record<string, string> = {
  menu: "#more",
  xpmenu: "#xpc",
  filter: "#xpfb",
  display: "#xpdb",
};
const hubAct: ProbeSpec["act"] = {
  peek: async (p, e) => {
    // leave first: a pointer already on the rail fires no new enter
    if ((e as V).on) await p.mouse.move(900, 420).then(() => p.locator("#sidein").hover());
    else await p.mouse.move(900, 420);
    await flyout(p, !!(e as V).on);
  },
  // ⌘\ in a narrow window pins; elsewhere it flips the mode, so twice puts it back
  pin: (p) => p.keyboard.press("Meta+Backslash"),
  side: async (p) => {
    await p.keyboard.press("Meta+Backslash");
    await p.keyboard.press("Meta+Backslash");
  },
  pop: (p, e, { now }) =>
    (e as V).open
      ? click(p, POP_OPEN[(e as V).which as string] as string, now)
      : p.keyboard.press("Escape"),
  keys: (p) => p.keyboard.press("Meta+Slash"),
  "keys.groups": async (p) => {
    const f = p.frames().find((x) => x.url().includes("/stub"));
    if (!f) throw new Error("no pane frame");
    await f.evaluate(() =>
      parent.postMessage(
        { ab: { t: "keys", groups: [["This pane", [["Reload", ["⌘", "R"]]]]] } },
        "*",
      ),
    );
  },
  "keys.close": (p, _, { now }) => click(p, "#keysx", now),
  "xstate.after.150.hub.overlay.keys.waiting": (p) => p.locator("#keys.on").waitFor(),
  "grip.down": (p) => press(p, "#grip", -30, 0),
  "corner.down": (p) => press(p, '#sizers .sz[data-c="1,1"]', -40, -30),
  "drag.end": (p, e) => release(p, e),
  // the pointer stays down after a drag ends another way: let it go, as a person's hand would
  blur: async (p, e) => {
    await p.evaluate(() => dispatchEvent(new Event("blur")));
    await release(p, e);
  },
  esc: async (p, e) => {
    await p.keyboard.press("Escape");
    await release(p, e);
  },
  // the row toggles: a second click shuts it (Esc is its own event)
  xp: (p, _, { now }) => click(p, "li[data-f] .qfr", now),
};

const hubCheck = async (p: Page, s: AnyMachineSnapshot) => {
  const got = await p.evaluate(() => {
    const r = document.documentElement.classList;
    const pops = { menu: "menu", xpmenu: "xpmenu", filter: "xpfm", display: "xpdm" };
    return {
      flyout: r.contains("peek"),
      pop:
        Object.entries(pops)
          .filter(([, id]) => document.getElementById(id)?.matches(":popover-open"))
          .map(([n]) => n)
          .join("+") || null,
      keys: !!document.querySelector("#keys.on"),
      drag: r.contains("sizing") ? "grip" : r.contains("resizing") ? "corner" : "idle",
      xp: !!document.querySelector("#xp.on"),
    };
  });
  const v = s.value as Record<string, unknown>;
  if (got.flyout !== (v.flyout !== "closed"))
    return `flyout ${got.flyout ? "open" : "shut"}, the machine ${v.flyout}`;
  const o = v.overlay as string | Record<string, string>;
  const pop = typeof o === "object" && "popover" in o ? o.popover : null;
  if (got.pop !== pop) return `popover ${got.pop ?? "none"}, the machine ${JSON.stringify(o)}`;
  const keys = typeof o === "object" && o.keys === "shown";
  if (got.keys !== keys)
    return `keys sheet ${got.keys ? "shown" : "hidden"}, the machine ${JSON.stringify(o)}`;
  if (got.drag !== v.drag) return `drag ${got.drag}, the machine ${v.drag}`;
  if (got.xp !== (v.explorer === "open"))
    return `explorer ${got.xp ? "open" : "shut"}, the machine ${v.explorer}`;
  return null;
};

const hubSpec = (
  name: string,
  query: string,
  events: (s: AnyMachineSnapshot) => object[],
  width = 1280,
): ProbeSpec => ({
  name: `hub ${name}`,
  machine: hubMachine,
  events: events as ProbeSpec["events"],
  act: hubAct,
  check: hubCheck,
  prep: prepHub,
  start: async (p) => {
    if (width !== 1280) await p.setViewportSize({ width, height: 800 });
    // the spec's query wins over the default fixture
    const q = new URLSearchParams("f=typical&rows=mix");
    for (const [k, v] of new URLSearchParams(query)) q.set(k, v);
    await p.goto(`${BASE}/?${q}`);
    await p.waitForFunction(() => document.documentElement.dataset.harness === "ready");
    await p.waitForTimeout(600);
  },
  label: (e) => {
    const x = e as V;
    const arg = x.which ? `${x.which} ${x.open ? "open" : "shut"}` : (x.on ?? x.commit);
    return arg === undefined
      ? e.type.replace(/^xstate\.after\.(\w+)\..*/, "after $1")
      : `${e.type} ${arg}`;
  },
});
const pop = (which: string, open: boolean) => ({ type: "pop", which, open });
const H = {
  peek: [
    { type: "peek", on: true },
    { type: "peek", on: false },
  ],
  xp: [
    { type: "xp", on: true },
    { type: "xp", on: false },
  ],
  drag: [{ type: "drag.end", commit: true }, { type: "blur" }, { type: "esc" }],
};
/** the explorer's own popovers: their buttons exist only while it shows */
const xpPops = (s: AnyMachineSnapshot) =>
  s.matches({ explorer: "open" })
    ? (["xpmenu", "filter", "display"] as const).map((w) => pop(w, true))
    : [];
/** in the rail, ⋯ sits in the flyout: a click on it opens the flyout first (focus peeks) */
const menuIn = (s: AnyMachineSnapshot) =>
  s.matches({ flyout: "closed" }) ? [] : [pop("menu", true)];
const HUB = [
  hubSpec("rail", "&side=rail", (s) => [
    ...H.peek,
    { type: "side" },
    { type: "esc", park: true },
    ...menuIn(s),
    pop("menu", false),
    // the open flyout covers the grip
    ...(s.matches({ flyout: "closed" }) ? [{ type: "grip.down" }] : []),
    // a commit here leaves the rail (the drag spec plays commits)
    ...H.drag.filter((e) => !("commit" in e)).map((e) => ({ ...e, park: true })),
  ]),
  hubSpec(
    "narrow",
    "",
    (s) => [{ type: "pin" }, { type: "esc" }, ...menuIn(s), pop("menu", false)],
    700,
  ),
  hubSpec("overlay", "", (s) => [
    // the sheet's scrim covers every button; no click lands inside its 150 ms wait
    ...(s.matches({ overlay: "keys" }) ? [] : [pop("menu", true), ...xpPops(s)]),
    ...(["menu", "xpmenu", "filter", "display"] as const).map((w) => pop(w, false)),
    { type: "keys", wait: true },
    { type: "keys.groups", groups: [] },
    { type: "keys.close" },
    { type: "esc" },
    ...H.xp.filter(
      (x) => x.on !== s.matches({ explorer: "open" }) && !s.matches({ overlay: "keys" }),
    ),
  ]),
  // 700 jobs: the explorer builds its rows in steps; the hang check flags a long task
  hubSpec("big queue", "&f=many", () => H.xp),
  hubSpec("drag", "", () => [
    { type: "grip.down" },
    { type: "corner.down" },
    ...H.drag,
    { type: "keys", wait: true },
  ]),
];

// ---- run ----

const which = process.argv[2];
const only = <T extends { name: string }>(list: T[]) =>
  list.filter((x) => !process.env.ONLY || x.name.includes(process.env.ONLY));
const harness: ChildProcess = spawn("node", [join(root, "scripts/hub-harness.mjs"), String(PORT)], {
  stdio: ["ignore", "pipe", "inherit"],
});
await new Promise((ok) => harness.stdout?.once("data", ok));
const browser = await chromium.launch();
try {
  const runs = [
    which !== "hub" && {
      url: `${BASE}/viewer.html?k=probe`,
      ready: (p: Page) => p.waitForFunction(() => !!document.documentElement.dataset.session),
      specs: only(VIEWER),
    },
    // each hub spec opens its own page in start
    which !== "viewer" && { url: `${BASE}/stub`, specs: only(HUB) },
  ].filter((r) => r && r.specs.length > 0) as {
    url: string;
    ready?: (p: Page) => Promise<unknown>;
    specs: ProbeSpec[];
  }[];
  let played = 0;
  let found = 0;
  for (const r of runs) {
    const { specs: ran, findings } = await probe(
      {
        browser,
        url: r.url,
        root: "body",
        ready: r.ready,
        // long tasks only: frame gaps on this Mac are load noise (Granule's advice)
        hang: { taskMs: 50, frameMs: 1000 },
        log: console.log,
      },
      r.specs,
    );
    for (const f of findings)
      console.log(
        `${f.kind.toUpperCase().padEnd(6)} ${f.spec}: ${f.step} | ${f.what.replace(/\s+/g, " ").slice(0, 240)}${(f as { ms?: number }).ms ? ` ${Math.round((f as { ms?: number }).ms as number)} ms` : ""}\n       path: ${f.path}${f.said ? `\n       said: ${f.said}` : ""}`,
      );
    played += ran.reduce((n, x) => n + x.steps, 0);
    found += findings.length;
  }
  console.log(`${played} steps; ${found ? `${found} findings` : "no teleports"}`);
  process.exitCode = found ? 1 : 0;
} finally {
  await browser.close();
  harness.kill();
}
