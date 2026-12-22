// hub.html Queues (wren designs/2026-12-02-queue-feed.md §4; WA-1520, WA-1548): feeds by push as a topic tree, each feed in the explorer over the panes, stale by the page's own clock
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const HUB = `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`;
const T0 = Date.parse("2026-12-02T15:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

const host = (over: Record<string, unknown> = {}) => ({
  v: 1,
  source: "host",
  label: "Host",
  updatedAt: iso(T0 - 5_000),
  everySec: 30,
  status: { state: "paused", why: "Mac busy: load 38 (limit 20)" },
  runs: { CareersApply: 3 },
  ...over,
});
const items = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `gh:${i}`,
    title: `Co ${i}`,
    sub: "Intern · Greenhouse",
    state: "queued",
    hold: null,
  }));
const careers = (over: Record<string, unknown> = {}) => ({
  v: 1,
  source: "careers",
  label: "Careers queue",
  updatedAt: iso(T0 - 5_000),
  everySec: 60,
  status: { gated: 12, held: 4, sent: 0 },
  unit: ["job", "jobs"],
  vias: { headed: "Sent by hand" },
  items: items(8),
  ...over,
});

let browser: Browser;
// CI runs these on a Mac (ci.yml, job webkit): on Linux, WebKit needs 150 more system packages
const inWebKit = process.env.WEBKIT === "off" ? it.skip : it;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

async function open(
  feeds: Record<string, unknown>,
  rows: unknown[] = [],
  tz?: string,
): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 860 },
    ...(tz ? { timezoneId: tz, locale: "en-US" } : {}),
  });
  await page.clock.install({ time: T0 });
  await page.addInitScript(() => {
    const w = window as unknown as { webkit: unknown; sent: unknown[] };
    w.sent = [];
    w.webkit = {
      messageHandlers: { ipc: { postMessage: (s: string) => w.sent.push(JSON.parse(s)) } },
    };
  });
  await page.goto(HUB);
  await send(page, { t: "all", visible: true, prefs: { hubMotion: false }, rows, feeds });
  return page;
}
const send = (page: Page, m: unknown) =>
  page.evaluate((x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x), m);
const text = (page: Page, sel: string) =>
  page.$$eval(sel, (els) =>
    els.filter((e) => !(e as HTMLElement).closest("[hidden]")).map((e) => e.textContent?.trim()),
  );
const sent = (page: Page) =>
  page.evaluate(() => (window as unknown as { sent: { t: string }[] }).sent);
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  site: `${id}.example`,
  kind: "flow",
  since: T0 - 60_000,
  state: { title: `${id} apply`, agent: true },
  lazy: false,
  pausable: true,
  url: `about:blank#${id}`,
  ...over,
});

// WA-1530: a count opens to the items filed under it (careers mail); a topic filter hides runs and feeds
const mail = (over: Record<string, unknown> = {}) => ({
  v: 1,
  source: "careers-mail",
  label: "Careers mail",
  topic: "careers",
  updatedAt: iso(T0 - 5_000),
  everySec: 1800,
  status: { state: "attention", why: "2 need you", needYou: 2, rejection: 1, assessment: 4 },
  labels: { needYou: "need you", rejection: "rejections held" },
  items: [
    {
      id: "m1",
      group: "needYou",
      title: "Stripe",
      sub: "Online assessment invite",
      detail: "Take the OA by Dec 9\nCodeSignal link in the mail",
      url: "https://mail.google.com/mail/u/0/#all/1",
    },
    { id: "m2", group: "needYou", title: "Ramp", sub: "Interview: pick a time" },
    { id: "m3", group: "rejection", title: "Jump Trading" },
  ],
  ...over,
});

const feedRow = (k: string) => `.qfl li[data-f="${k}"] .qfr`;
const folders = (page: Page) =>
  page.$$eval(".qd", (els) => els.map((e) => (e as HTMLElement).dataset.t));
const feedKeys = (page: Page) =>
  page.$$eval(".qfl li", (els) => els.map((e) => (e as HTMLElement).dataset.f));
const xpOn = (page: Page) => page.$eval("#xp", (e) => e.classList.contains("on"));
/** opens a feed in the explorer from its sidebar row */
const explore = (page: Page, k: string) => page.click(feedRow(k));
const menuOpen = (page: Page) => page.$eval("#xpmenu", (e) => e.matches(":popover-open"));
/** the crumb's menu: open it, pick a feed */
async function pick(page: Page, k: string) {
  await page.click("#xpc");
  await page.click(`#xpmenu button[data-f="${k}"]`);
}
/** ⌘K, the words, ↩: a Text filter */
async function filterText(page: Page, q: string) {
  await page.keyboard.press("Meta+k");
  await page.clock.runFor(50);
  await page.fill("#xpfm .fmi", q);
  await page.keyboard.press("Enter");
}
/** ⌘K, a facet, its values, Esc */
async function facet(page: Page, k: string, ...vs: string[]) {
  await page.keyboard.press("Meta+k");
  await page.clock.runFor(50);
  await page.click(`#xpfm .fml .mi[data-k="${k}"]`);
  for (const v of vs) await page.click(`#xpfm .fmv .mi[data-v="${v}"]`);
  await page.keyboard.press("Escape");
}
/** the facets ⌘K offers; Esc shuts the menu */
async function facetKeys(page: Page) {
  await page.keyboard.press("Meta+k");
  await page.clock.runFor(50);
  const ks = await page.$$eval("#xpfm .fml .mi[data-k]", (els) =>
    els.map((e) => (e as HTMLElement).dataset.k),
  );
  await page.keyboard.press("Escape");
  return ks;
}
const allView = (page: Page) => page.click('#xp .views [data-view=""]');
const chips = (page: Page) => text(page, "#xp .fbar .fc .ff");
const keysIn = (page: Page, sel: string) =>
  page.$$eval(sel, (els) =>
    els
      .filter((e) => !(e as HTMLElement).closest("[hidden]"))
      .map((e) => (e as HTMLElement).dataset.k),
  );

describe("hub page: Queues tree (WA-1548)", () => {
  it("shows no section with no feed", async () => {
    const page = await open({});
    expect(await page.$("#list .q")).toBeNull();
    // no runs: no Live runs row (a "0" there read as broken)
    expect(await page.$("#list .lr")).toBeNull();
    await page.close();
  });

  it("a status feed with no topic is a line at the sidebar top; the rest file by topic, Other last", async () => {
    const page = await open({ careers: careers(), host: host() });
    // the host leaves Queues; a feed with no topic files under Other; its capsule is its size
    expect(await folders(page)).toEqual([""]);
    expect(await text(page, ".qd .qfh .qn")).toEqual(["Other"]);
    expect(await feedKeys(page)).toEqual(["careers"]);
    expect(await text(page, `${feedRow("careers")} .qn`)).toEqual(["Careers queue"]);
    expect(await text(page, `${feedRow("careers")} .cap`)).toEqual(["8"]);
    expect(await page.getAttribute(`${feedRow("careers")} .cap`, "class")).toBe("cap");
    // the host is the This Mac card, not a line
    expect(await page.$eval("#macw", (e) => (e as HTMLElement).inert)).toBe(false);
    expect(await page.$$(".hl")).toHaveLength(0);
    expect(await text(page, "#mac .st")).toEqual(["Paused"]);
    expect(await text(page, "#mac .why")).toEqual(["Mac busy: load 38 (limit 20)"]);
    expect(await page.getAttribute("#mac .st", "class")).toBe("st");
    expect(await page.getAttribute("#mac .hh", "title")).toBe("Running: CareersApply 3");
    // a change: only the changed feed comes; the other stays
    await send(page, {
      t: "feeds",
      feeds: { host: host({ status: { state: "running", why: null } }) },
    });
    expect(await page.getAttribute("#mac .st", "class")).toBe("st run");
    // the word crossfades
    await page.clock.runFor(400);
    expect(await text(page, "#mac .st")).toEqual(["Running"]);
    expect(await feedKeys(page)).toEqual(["careers"]);
    // null: the file went
    await send(page, { t: "feeds", feeds: { careers: null } });
    expect(await page.$("#list .q")).toBeNull();
    await send(page, { t: "feeds", feeds: { host: null } });
    expect(await page.$eval("#macw", (e) => (e as HTMLElement).inert)).toBe(true);
    // a status feed with a topic is a row in its folder: its state word, gray (purple marks only a feed of questions)
    await send(page, {
      t: "feeds",
      feeds: { host: host({ topic: "careers" }), careers: careers(), mail: mail() },
    });
    expect(await folders(page)).toEqual(["careers", ""]);
    expect(await feedKeys(page)).toEqual(["mail", "host", "careers"]);
    expect(await text(page, `${feedRow("host")} .cap`)).toEqual(["Paused"]);
    expect(await page.getAttribute(`${feedRow("host")} .cap`, "class")).toBe("cap");
    // a feed that needs you, not by questions: its size, gray
    expect(await text(page, `${feedRow("mail")} .cap`)).toEqual(["3"]);
    expect(await page.getAttribute(`${feedRow("mail")} .cap`, "class")).toBe("cap");
    expect(await page.getAttribute(`${feedRow("mail")} .qfi`, "data-i")).toBe("tray");
    expect(await page.getAttribute(`${feedRow("careers")} .qfi`, "data-i")).toBe("list");
    expect(await page.getAttribute(`${feedRow("host")} .qfi`, "data-i")).toBe("pulse");
    await page.close();
  });

  it("This Mac: Run, Pause, Stop on the dock; its name opens the full view, where the tags set the cap; the sidebar menu has none", async () => {
    const page = await open({
      host: host({ pause: "soft", memMb: 2048, usedMb: 1200, load: 23, loadLimit: 20 }),
    });
    await page.evaluate(() => document.getElementById("menu")?.showPopover());
    expect(await page.$$('#menu [data-a^="q:"], #menu .hpn')).toHaveLength(0);
    expect(await text(page, "#menu .mh")).toContain("Appearance");
    await page.evaluate(() => document.getElementById("menu")?.hidePopover());
    const checked = (sel: string) =>
      page.$$eval(`${sel} .seg3 [aria-checked="true"]`, (els) =>
        els.map((e) => (e as HTMLElement).dataset.a),
      );
    expect(await checked("#mac")).toEqual(["q:soft"]);
    expect(await text(page, "#mac .st")).toEqual(["Paused"]);
    expect(await page.getAttribute("#mac .st", "class")).toBe("st pause");
    expect(await text(page, "#mac .ld .v")).toEqual(["23 / 20"]);
    expect(await page.$eval("#mac .ld", (e) => e.classList.contains("over"))).toBe(true);
    // paused: the word and the thumb say it; no caption
    expect(await text(page, "#mac .ld .cp")).toEqual([""]);
    expect(await text(page, "#mac .mc .v")).toEqual(["1.2 / 2 GB"]);
    // a pick moves the thumb at once; the word says it until the feed echoes it
    await page.click('#mac button[data-a="q:hard"]');
    expect(await checked("#mac")).toEqual(["q:hard"]);
    await page.clock.runFor(400);
    expect(await text(page, "#mac .st")).toEqual(["Stopping"]);
    expect(await page.getAttribute("#mac .st", "class")).toBe("st stop");
    // the name opens This Mac in the stage: the same word and pick, wide
    await page.click("#mac .mo");
    await page.clock.runFor(400);
    expect(
      await page.$eval("#xp", (e) => ["on", "mac"].every((c) => e.classList.contains(c))),
    ).toBe(true);
    expect(await page.getAttribute("#mac .mo", "aria-expanded")).toBe("true");
    expect(await text(page, "#xp .mx h2 .st")).toEqual(["Stopping"]);
    expect(await text(page, "#xp .mx .why")).toEqual([
      "Runs end. Their jobs go back to the queue.",
    ]);
    expect(await checked("#xp .mx")).toEqual(["q:hard"]);
    expect(await text(page, "#xp .mcx .v")).toEqual(["1.2 GB used · cap 2 GB"]);
    // the cap's tag: a drag names the 0.5 GB step, the release sends it; the scale holds under a drag, then refits (8 GB, 16 past 6.5)
    const slide = async (v: string) => {
      await page.$eval(
        "#xp .mcx .drg",
        (el, v) => {
          const i = el as HTMLInputElement;
          i.value = v;
          i.dispatchEvent(new Event("input", { bubbles: true }));
          i.dispatchEvent(new Event("change", { bubbles: true }));
        },
        v,
      );
      await page.clock.runFor(300);
    };
    expect(await page.$eval("#xp .mcx .drg", (e) => (e as HTMLInputElement).max)).toBe("8192");
    await slide("4608");
    expect(await text(page, "#xp .mcx .v")).toEqual(["1.2 GB used · cap 4.5 GB"]);
    expect(await text(page, "#xp .mcx .tag")).toEqual(["4.5 GB"]);
    await slide("8192");
    expect(await page.$eval("#xp .mcx .drg", (e) => (e as HTMLInputElement).max)).toBe("16384");
    // past 12 GB: no cap
    await slide("16384");
    expect(await text(page, "#xp .mcx .v")).toEqual(["1.2 GB used · no cap"]);
    expect(await text(page, "#xp .mcx .tag")).toEqual(["No cap"]);
    await page.click('#xp .mx button[data-a="q:run"]');
    expect(await checked("#xp .mx")).toEqual(["q:run"]);
    expect(await checked("#mac")).toEqual(["q:run"]);
    expect(await text(page, "#mac .ld .cp")).toEqual(["Load 23 is over 20. New runs wait."]);
    const ctl = (await sent(page)).filter((m) => m.t === "host-ctl");
    expect(ctl).toEqual([
      { t: "host-ctl", pause: "hard", memMb: 2048, load: null },
      { t: "host-ctl", pause: "hard", memMb: 4608, load: null },
      { t: "host-ctl", pause: "hard", memMb: 8192, load: null },
      { t: "host-ctl", pause: "hard", memMb: null, load: null },
      { t: "host-ctl", pause: null, memMb: null, load: null },
    ]);
    // no loadAuto (an agent with no auto load): the chip reads Fixed and does nothing; the limit takes no drag
    expect(await text(page, "#mac .ld .chip")).toEqual(["Fixed"]);
    expect(await page.$eval("#mac .ld .chip", (e) => (e as HTMLButtonElement).disabled)).toBe(true);
    expect(await page.$eval("#xp .ldx .drg", (e) => (e as HTMLInputElement).disabled)).toBe(true);
    // Esc: back to the stage, the focus on the name
    await page.keyboard.press("Escape");
    expect(await page.$eval("#xp", (e) => e.classList.contains("mac"))).toBe(false);
    expect(await page.evaluate(() => document.activeElement?.className)).toBe("mo");
    await page.close();
  });

  it("This Mac full view: a drag on the limit's tag fixes it there; Auto draws its band; the dock's name closes it", async () => {
    const page = await open({
      host: host({
        status: { state: "running", why: null },
        load: 22,
        loadLimit: 30,
        loadAuto: true,
        loadBand: [25, 30],
      }),
    });
    await page.click("#mac .mo");
    expect(await text(page, "#xp .ldx .chip")).toEqual(["Auto"]);
    expect(await page.$eval("#xp .ldx .band", (e) => e.classList.contains("off"))).toBe(false);
    expect(await text(page, "#xp .ldx .kb")).toEqual(["Auto band 25 to 30"]);
    expect(await text(page, "#xp .ldx .cap2")).toEqual(["Auto: the limit floats 25 to 30."]);
    // the tag follows a drag at once; the scale holds; the release sends the number
    await page.$eval("#xp .ldx .drg", (el) => {
      const i = el as HTMLInputElement;
      i.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      i.value = "18";
      i.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(await text(page, "#xp .ldx .tag")).toEqual(["18"]);
    expect(await text(page, "#xp .ldx .v")).toEqual(["22 / 18"]);
    expect((await sent(page)).filter((m) => m.t === "host-ctl")).toEqual([]);
    await page.$eval("#xp .ldx .drg", (el) =>
      el.dispatchEvent(new Event("change", { bubbles: true })),
    );
    expect((await sent(page)).filter((m) => m.t === "host-ctl")).toEqual([
      { t: "host-ctl", pause: null, memMb: null, load: 18 },
    ]);
    // fixed: no band, the caption says it
    expect(await text(page, "#xp .ldx .chip")).toEqual(["Fixed"]);
    expect(await page.$eval("#xp .ldx .band", (e) => e.classList.contains("off"))).toBe(true);
    expect(await text(page, "#xp .ldx .cap2")).toEqual(["Fixed at 18. New runs wait above it."]);
    expect(await text(page, "#xp .ldx .tag")).toEqual(["18"]);
    // the dashed line is the limit now, flat at the tag; the feed's old limit (30) draws no step
    const limY = () =>
      page.$eval("#xp .ldx", (lx) => [
        lx.querySelector(".lim")?.getAttribute("d"),
        (lx.querySelector(".tag") as HTMLElement).style.getPropertyValue("--y"),
      ]);
    await expect
      .poll(async () => {
        const [d, y] = await limY();
        const n = (d ?? "").match(/-?[\d.]+/g)?.map(Number) ?? [];
        return (
          n.length === 3 &&
          n[0] === 0 &&
          n[2] === 480 &&
          Math.abs(n[1] - Number.parseFloat(y ?? "")) < 0.1
        );
      })
      .toBe(true);
    await page.click("#mac .mo");
    expect(await page.$eval("#xp", (e) => e.classList.contains("on"))).toBe(false);
    await page.close();
  });

  it("This Mac load: the chip fixes the auto limit and back; auto's reason is the caption", async () => {
    const why = "Load passed 30 twice. Limit 25 until it stays under 30 for 30 min.";
    const page = await open({
      host: host({ load: 22, loadLimit: 25, loadAuto: true, loadWhy: why }),
    });
    expect(await text(page, "#mac .ld .chip")).toEqual(["Auto"]);
    expect(await page.getAttribute("#mac .ld .chip", "aria-pressed")).toBe("true");
    expect(await text(page, "#mac .ld .cp")).toEqual([why]);
    await page.click("#mac .ld .chip");
    expect(await text(page, "#mac .ld .chip")).toEqual(["Fixed"]);
    await page.click("#mac .ld .chip");
    expect(await text(page, "#mac .ld .chip")).toEqual(["Auto"]);
    expect((await sent(page)).filter((m) => m.t === "host-ctl")).toEqual([
      { t: "host-ctl", pause: null, memMb: null, load: 25 },
      { t: "host-ctl", pause: null, memMb: null, load: null },
    ]);
    await page.close();
  });

  it("Appearance: Light sets the look, keeps it, and sends it to the panes", async () => {
    const page = await open({});
    expect(await page.getAttribute("html", "data-theme")).toBe("dark");
    await page.evaluate(() => document.getElementById("menu")?.showPopover());
    await page.click('#menu button[data-a="theme:light"]');
    await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
    expect(await page.evaluate(() => localStorage.getItem("hub.theme"))).toBe("light");
    // the top bar's look button flips it back, and names the next look
    expect(await page.getAttribute("#lookbtn", "aria-label")).toBe("Switch to dark");
    await page.click("#lookbtn");
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    expect(await page.evaluate(() => localStorage.getItem("hub.theme"))).toBe("dark");
    expect(await page.getAttribute("#lookbtn", "aria-label")).toBe("Switch to light");
    await page.close();
  });

  it("Show empty queues (menu or ⌘⇧.): a feed with no items leaves the sidebar; off by default", async () => {
    const page = await open({
      careers: careers({ topic: "careers" }),
      spare: careers({ topic: "careers", label: "Careers spare", items: [], status: {} }),
    });
    expect(await feedKeys(page)).toEqual(["careers"]);
    await page.keyboard.press("Meta+Shift+Period");
    expect(await feedKeys(page)).toEqual(["careers", "spare"]);
    await page.evaluate(() => document.getElementById("menu")?.showPopover());
    expect(await page.getAttribute('#menu button[data-a="empty"]', "aria-checked")).toBe("true");
    await page.click('#menu button[data-a="empty"]');
    expect(await feedKeys(page)).toEqual(["careers"]);
    expect(await page.evaluate(() => localStorage.getItem("hub.empty"))).toBe("0");
    await page.close();
  });

  it("a feed change comes as a patch: a list by id takes only its new items; a patch with no feed held asks for all", async () => {
    const it1 = { id: "j1", title: "Stripe", sub: "Intern" };
    const page = await open({
      spare: careers({ topic: "careers", label: "Careers spare", items: [], status: {} }),
    });
    expect(await feedKeys(page)).toEqual([]);
    await send(page, {
      t: "feeds",
      feeds: { spare: { $patch: { items: { $ids: ["j1"], $set: [it1] } } } },
    });
    expect(await feedKeys(page)).toEqual(["spare"]);
    // an id it holds is kept from its copy; a null field goes
    await send(page, {
      t: "feeds",
      feeds: {
        spare: {
          $patch: { items: { $ids: ["j2", "j1"], $set: [{ ...it1, id: "j2" }] }, status: null },
        },
      },
    });
    await page.clock.runFor(400);
    expect(await text(page, `${feedRow("spare")} .cap`)).toEqual(["2"]);
    await send(page, {
      t: "feeds",
      feeds: { spare: { $patch: { items: { $ids: [], $set: [] } } } },
    });
    expect(await feedKeys(page)).toEqual([]);
    const asks = async () => (await sent(page)).filter((m) => m.t === "ready").length;
    const before = await asks(); // the page's own, at load
    await send(page, { t: "feeds", feeds: { other: { $patch: { label: "x" } } } });
    expect(await asks()).toBe(before + 1);
    await page.close();
  });

  it("a paused host with no reason shows its state word and no reason line", async () => {
    const page = await open({ host: host({ status: { state: "paused", why: null } }) });
    expect(await text(page, "#mac .st")).toEqual(["Paused"]);
    expect(await page.$eval("#mac .whyw", (e) => e.classList.contains("shut"))).toBe(true);
    expect(await page.getAttribute("#mac .hh", "title")).toBe("Running: CareersApply 3");
    expect(await page.$("#list .q")).toBeNull();
    await page.close();
  });

  it("the dock: no chart until two host writes, then load and memory by time; Topics label; ⌘K filters the queue", async () => {
    const page = await open({
      host: host({
        status: { state: "running", why: null },
        load: 12,
        loadLimit: 30,
        usedMb: 1200,
        memMb: 4096,
      }),
      careers: careers(),
    });
    // one sample: the frame only
    expect(await page.getAttribute("#mac .ld .ln", "d")).toBe("");
    expect(await page.getAttribute("#mac .mc .ln", "d")).toBe("");
    expect(await page.$eval("#mac .ax", (e) => (e as HTMLElement).hidden)).toBe(true);
    await send(page, {
      t: "feeds",
      feeds: {
        host: host({
          status: { state: "running", why: null },
          updatedAt: iso(T0 + 25_000),
          load: 20,
          loadLimit: 30,
          usedMb: 2400,
          memMb: 4096,
        }),
      },
    });
    // x by time: the first sample at 0, the last at 232; the cap is a line
    expect(await page.getAttribute("#mac .ld .ln", "d")).toMatch(/^M0\.0 [\d.]+L232\.0 [\d.]+$/);
    expect(await page.getAttribute("#mac .mc .ln", "d")).toMatch(/^M0\.0 [\d.]+L232\.0 [\d.]+$/);
    expect(await page.getAttribute("#mac .mc .lim", "d")).toMatch(/^M0\.0 /);
    expect(await text(page, "#mac .ax span")).toEqual(["under 1 min ago", "now"]);
    expect(
      await page.evaluate(() => JSON.parse(sessionStorage.getItem("hub.memHist") ?? "[]").length),
    ).toBe(2);
    // hover scrubber: the nearest sample's value and time in a pill; gone on leave
    const pill = () =>
      page.$$eval(".scr.on .sp", (els) =>
        els.map((e) => e.textContent?.replace(/\d+:\d+\s*[AP]M/, "t")),
      );
    const lb = await page.locator("#mac .ld .ch").boundingBox();
    const mb = await page.locator("#mac .mc .ch").boundingBox();
    if (!lb || !mb) throw new Error("no dock chart");
    await page.mouse.move(lb.x + 4, lb.y + 20);
    expect(await pill()).toEqual(["Load 12 · t"]);
    await page.mouse.move(lb.x + lb.width - 4, lb.y + 20);
    expect(await pill()).toEqual(["Load 20 · t"]);
    await page.mouse.move(mb.x + mb.width - 4, mb.y + 20);
    expect(await pill()).toEqual(["Memory 2.3 GB · t"]);
    await page.mouse.move(2, 2);
    expect(await pill()).toEqual([]);
    expect(await text(page, "#mac .st")).toEqual(["Running"]);
    expect(await text(page, "#list .q .tph")).toEqual(["Topics"]);
    await page.keyboard.press("Meta+k");
    await page.clock.runFor(100);
    expect(await page.$eval("#xp", (e) => e.classList.contains("on"))).toBe(true);
    // ⌘K: the facet menu, its search focused
    expect(await page.$eval("#xpfm", (e) => e.matches(":popover-open"))).toBe(true);
    expect(await page.evaluate(() => document.activeElement?.className)).toBe("fmi");
    await page.close();
  });

  it("an unknown v or an unreadable file: a muted row; the explorer shows one line, no data", async () => {
    const page = await open({ careers: careers({ v: 2 }), bad: { error: "not JSON" } });
    expect(await text(page, `${feedRow("bad")} .qn`)).toEqual(["bad.json"]);
    expect(await page.$eval(feedRow("bad"), (e) => e.classList.contains("bad"))).toBe(true);
    expect(await text(page, `${feedRow("bad")} .cap`)).toEqual([""]);
    await explore(page, "careers");
    expect(await text(page, "#xp .qy")).toEqual(["feed v2: update autobrowse"]);
    expect(await page.$$("#xp .qr")).toHaveLength(0);
    await pick(page, "bad");
    expect(await text(page, "#xp .qy")).toEqual(["Unreadable feed file (not JSON)"]);
    await page.close();
  });

  it("goes stale past 3 × everySec on its own clock, with no new message", async () => {
    const page = await open({ host: host(), careers: careers() });
    expect(await page.$$(".qfr.old")).toHaveLength(0);
    // host: 90 s; careers: 180 s. The page checks once a minute.
    await page.clock.runFor(120_000);
    expect(await page.$$(".qfr.old")).toHaveLength(0);
    await page.clock.runFor(400);
    expect((await text(page, "#mac .st"))[0]).toMatch(/^Stale since \d\d:\d\d$/);
    expect(await page.getAttribute("#mac .st", "class")).toBe("st");
    await page.clock.runFor(60_000);
    expect(await page.$$(".qfr.old")).toHaveLength(1);
    expect(await page.getAttribute(feedRow("careers"), "title")).toMatch(
      /^Careers queue \(\d+\)\nStale since \d\d:\d\d$/,
    );
    // a fresh write clears it
    await send(page, { t: "feeds", feeds: { host: host({ updatedAt: iso(T0 + 180_000) }) } });
    await page.clock.runFor(400);
    expect(await text(page, "#mac .st")).toEqual(["Paused"]);
    expect(await text(page, "#mac .why")).toEqual(["Mac busy: load 38 (limit 20)"]);
    await page.close();
  });

  it("a folder folds on its own and stays folded; folded, a dot says a feed inside needs you", async () => {
    const page = await open({ careers: careers({ topic: "careers" }), mail: mail() });
    const hd = ".qd[data-t=careers] .qfh";
    await page.click(hd);
    expect(await page.getAttribute(hd, "aria-expanded")).toBe("false");
    expect(await page.$eval(".qd[data-t=careers] .qbw", (e) => e.classList.contains("shut"))).toBe(
      true,
    );
    expect(await page.$eval(".qd[data-t=careers] .qbw", (e) => (e as HTMLElement).inert)).toBe(
      true,
    );
    expect(await page.evaluate(() => localStorage.getItem("hub.qtree"))).toBe('{"careers":true}');
    const dot = () => page.$eval(`${hd} .qdot`, (e) => e.classList.contains("on"));
    expect(await dot()).toBe(true);
    await page.click(hd);
    expect(await page.$eval(".qd[data-t=careers] .qbw", (e) => e.classList.contains("shut"))).toBe(
      false,
    );
    expect(await dot()).toBe(false);
    await page.close();
  });

  it("feed rows are not session rows: no .row class, out of the arrow-key order", async () => {
    const page = await open({ host: host(), careers: careers() });
    expect(await page.$$(".q .row")).toHaveLength(0);
    expect(await page.$$("#list .row")).toHaveLength(0);
    await page.close();
  });

  it("sessions that join and leave after the feeds keep the section last, open and out of the keys", async () => {
    const page = await open({ host: host(), careers: careers({ items: items(40) }) });
    const q = await page.$("#list > .q");
    const lastIsQ = () =>
      page.$eval("#list", (l) => {
        const kids = [...l.children].filter((e) => !e.classList.contains("gone"));
        return kids[kids.length - 1]?.classList.contains("q");
      });
    await send(page, { t: "row", row: row("s1") });
    await send(page, { t: "row", row: row("s2") });
    await page.clock.runFor(500);
    expect(await page.$$("#list > .row")).toHaveLength(2);
    expect(await lastIsQ()).toBe(true);
    expect(await q?.evaluate((e) => e.isConnected)).toBe(true);
    // arrows walk the session rows only
    await page.focus("#list > .row");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    expect(await page.evaluate(() => document.activeElement?.classList.contains("row"))).toBe(true);
    // a row update and a leave: still last, the same node
    await send(page, { t: "row", row: { ...row("s1"), state: { title: "step 2", agent: true } } });
    await send(page, { t: "gone", id: "s2" });
    await page.clock.runFor(2_000);
    expect(await lastIsQ()).toBe(true);
    expect(await q?.evaluate((e) => e.isConnected)).toBe(true);
    expect(await feedKeys(page)).toEqual(["careers"]);
    await page.close();
  });

  it("a run that took a job names it: the company, then role and board in the tooltip", async () => {
    const page = await open({}, [
      row("s1", { job: { name: "CareersApply", ref: "gh:3" } }),
      row("s2", { job: { name: "CareersApply", ref: "gone:1" } }),
    ]);
    const name = (id: string) => text(page, `#list .row[data-k="${id}"] .site`);
    const tip = (id: string) => page.getAttribute(`#list .row[data-k="${id}"]`, "title");
    // no feed yet: the site
    expect(await name("s1")).toEqual(["s1.example"]);
    // the feed comes: the company; an id no feed lists keeps the site
    await send(page, { t: "feeds", feeds: { careers: careers() } });
    expect(await name("s1")).toEqual(["Co 3"]);
    expect((await tip("s1"))?.split("\n")[0]).toBe("Co 3 · Intern · Greenhouse");
    expect(await name("s2")).toEqual(["s2.example"]);
    await page.close();
  });
});

describe("hub page: explorer (WA-1548)", () => {
  it("a queue: Running, Held (no number), In line (numbered); a run that ends gives its job back", async () => {
    const list = items(9);
    list[1] = {
      ...list[1],
      state: "held",
      hold: { why: "Waiting for approval", until: null },
    } as never;
    const page = await open({ careers: careers({ items: list }) }, [
      row("s1", { job: { name: "CareersApply", ref: "gh:0" } }),
    ]);
    expect(await xpOn(page)).toBe(false);
    await explore(page, "careers");
    expect(await xpOn(page)).toBe(true);
    expect(await page.getAttribute(feedRow("careers"), "aria-current")).toBe("page");
    // the keys go to the explorer, so Esc reaches the hub
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("xp");
    expect(await text(page, "#xp .pf")).toEqual(["Other"]);
    expect(await text(page, "#xpn")).toEqual(["Careers queue"]);
    // Held above In line (v3: it may need you)
    expect(await text(page, "#xp .qsec .qgn")).toEqual(["Running", "Held", "In line"]);
    expect(await keysIn(page, "#xp .qsec[data-g=run] .qr")).toEqual(["gh:0"]);
    // the run's row: its step, then its time, on one line
    expect(await text(page, "#xp .qsec[data-g=run] .qx .el")).toEqual(["1m"]);
    expect(await text(page, "#xp .qsec[data-g=run] .ql")).toEqual(["Running"]);
    expect(await keysIn(page, "#xp .qsec[data-g=line] .qr")).toEqual([
      "gh:2",
      "gh:3",
      "gh:4",
      "gh:5",
      "gh:6",
      "gh:7",
      "gh:8",
    ]);
    expect(
      await page.$$eval("#xp .qsec[data-g=line] .qr", (els) =>
        els.map((e) => e.querySelector(".qn")?.textContent),
      ),
    ).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(await keysIn(page, "#xp .qsec[data-g=held] .qr")).toEqual(["gh:1"]);
    expect(await page.$$("#xp .qsec[data-g=held] .qr[data-n]")).toHaveLength(0);
    // the All view counts every job; the State facet lists each section with rows
    expect(await text(page, '#xp .views [data-view=""]')).toEqual(["All 9"]);
    await page.keyboard.press("Meta+k");
    await page.clock.runFor(50);
    await page.click('#xpfm .fml .mi[data-k="state"]');
    expect(await text(page, "#xpfm .fmv .mi")).toEqual(["Running1", "Held1", "In line7"]);
    await page.click('#xpfm .fmv .mi[data-v="held"]');
    await page.keyboard.press("Escape");
    expect(await chips(page)).toEqual(["State"]);
    expect(await text(page, "#xp .qsec:not([hidden]) .qgn")).toEqual(["Held"]);
    expect(await text(page, '#xp .views [aria-checked="true"]')).toEqual(["Unsaved view 1"]);
    await page.click("#xp .fbar .fx");
    expect(await text(page, "#xp .qsec:not([hidden]) .qgn")).toEqual([
      "Running",
      "Held",
      "In line",
    ]);
    expect(await page.$$("#xp .qsec[data-g=run] .qr[data-n]")).toHaveLength(0);
    // totals: number, then word; zero drops
    // the run ends: its job is first in line again
    await send(page, {
      t: "row",
      row: row("s1", { job: { name: "CareersApply", ref: "gh:0" }, ended: true }),
    });
    await page.clock.runFor(500);
    expect((await keysIn(page, "#xp .qsec[data-g=line] .qr")).slice(0, 3)).toEqual([
      "gh:0",
      "gh:2",
      "gh:3",
    ]);
    expect(await page.$eval("#xp .qsec[data-g=run]", (e) => (e as HTMLElement).hidden)).toBe(true);
    await page.close();
  });

  it("Board: a column per section, Held by reason; a reason or a card opens List; kept per feed", async () => {
    const list = items(9);
    for (const [i, why] of [
      [1, "Waiting for approval"],
      [2, "Waiting for approval"],
      [3, "No flow"],
    ] as const)
      list[i] = {
        ...list[i],
        state: "held",
        hold: { why, until: null, ...(why === "No flow" ? {} : { you: true }) },
      } as never;
    const page = await open({ careers: careers({ items: list }) }, [
      row("s1", { job: { name: "CareersApply", ref: "gh:0" } }),
    ]);
    await explore(page, "careers");
    const board = () => page.$eval("#xp", (e) => e.classList.contains("board"));
    const checked = () => page.getAttribute("#xp .xpv [aria-checked=true]", "data-v");
    expect(await page.$eval("#xp .xpv", (e) => (e as HTMLElement).hidden)).toBe(false);
    expect(await checked()).toBe("list");
    await page.click("#xp .xpv [data-v=board]");
    await page.waitForFunction(() => document.getElementById("xp")?.classList.contains("board"));
    expect(await checked()).toBe("board");
    expect(await page.evaluate(() => localStorage.getItem("hub.xpv.careers"))).toBe("board");
    // no detail on Board
    expect(await page.$eval("#xp .xd", (e) => (e as HTMLElement).hidden)).toBe(true);
    expect(await keysIn(page, "#xp .qsec[data-g=run] .qr")).toEqual(["gh:0"]);
    // Held: one block per reason, most first; no job rows
    expect(await page.$$("#xp .qsec[data-g=held] .qr")).toHaveLength(0);
    expect(await text(page, "#xp .qag b")).toEqual(["2", "1"]);
    expect(await text(page, "#xp .qag .w")).toEqual(["Waiting for approval", "No flow"]);
    // the block that waits on William: accent and the warn mark, as in the list
    expect(
      await page.$$eval("#xp .qag .w", (els) => els.map((e) => e.classList.contains("you"))),
    ).toEqual([true, false]);
    // a reason: List, filtered to Held and its words
    await page.click('#xp .qag button[data-why="No flow"]');
    await page.waitForFunction(() => !document.getElementById("xp")?.classList.contains("board"));
    expect(await chips(page)).toEqual(["State", "Text"]);
    expect(await text(page, "#xp .fbar .fv")).toEqual(["Held", "“No flow”"]);
    expect(await keysIn(page, "#xp .qsec:not([hidden]) .qr")).toEqual(["gh:3"]);
    expect(await page.evaluate(() => localStorage.getItem("hub.xpv.careers"))).toBe("list");
    // a card: List with it open
    await allView(page);
    await page.click("#xp .xpv [data-v=board]");
    await page.waitForFunction(() => document.getElementById("xp")?.classList.contains("board"));
    await page.click('#xp .qsec[data-g=line] .qr[data-k="gh:5"]');
    await page.waitForFunction(() => !document.getElementById("xp")?.classList.contains("board"));
    expect(await page.getAttribute("#xp .qr[aria-expanded=true]", "data-k")).toBe("gh:5");
    // kept per feed: Board again, close, open
    await page.click("#xp .xpv [data-v=board]");
    await page.waitForFunction(() => document.getElementById("xp")?.classList.contains("board"));
    await page.keyboard.press("Escape");
    await explore(page, "careers");
    expect(await board()).toBe(true);
    await page.close();
  });

  inWebKit("WebKit, Board by a column: a tall held card keeps every line inside it", async () => {
    const why =
      "Waiting for answers: Do you have hands-on experience using ANSYS for an academic project?";
    const list = Array.from({ length: 40 }, (_, i) => ({
      id: `gh:${i}`,
      title: `Co ${i}`,
      sub: "Digital Twin Developer Intern, Summer 2027",
      tier: i % 2 ? "A" : "B",
      state: "held",
      hold: { why, until: null, you: true },
    }));
    // the hub runs in WKWebView: WebKit kept content-visibility rows at their 40 px List size and clipped the cards
    const chrome = browser;
    browser = await webkit.launch();
    try {
      const page = await open({
        careers: careers({
          items: list,
          columns: [{ k: "tier", l: "Grade", tones: { A: "gold", B: "silver", C: "bronze" } }],
        }),
      });
      await page.evaluate(() =>
        localStorage.setItem("hub.disp.careers", JSON.stringify({ group: "tier" })),
      );
      await explore(page, "careers");
      // List first: rows lay out at 40 px, then Board
      await page.click("#xp .xpv [data-v=board]");
      await page.waitForFunction(() => document.getElementById("xp")?.classList.contains("board"));
      // each card in view, top and bottom of each column: its lines end inside it, the next starts below it
      const inView = () =>
        page.$$eval("#xp.board .qsec:not([hidden])", (secs) =>
          secs.flatMap((s) => {
            const v = s.getBoundingClientRect(),
              rs = [...s.querySelectorAll(".qr")];
            return rs.flatMap((r, i) => {
              const b = r.getBoundingClientRect();
              if (b.bottom < v.top || b.top > v.bottom) return [];
              const low = Math.max(
                ...[...r.querySelectorAll("*")].map((c) => c.getBoundingClientRect().bottom),
              );
              const next = rs[i + 1]?.getBoundingClientRect().top ?? Infinity;
              return low > b.bottom + 0.5 || next < b.bottom - 0.5
                ? [r.getAttribute("data-k")]
                : [];
            });
          }),
        );
      expect(await inView()).toEqual([]);
      await page.$$eval("#xp.board .qsec", (secs) => {
        for (const s of secs) s.scrollTop = s.scrollHeight;
      });
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      expect(await inView()).toEqual([]);
    } finally {
      await browser.close();
      browser = chrome;
    }
  });

  it("a grade shows as a metal icon, never its letter: row, open row, group head, view tab, filter", async () => {
    const grades = ["B", "C", "B", "A", "D", undefined];
    const page = await open({
      careers: careers({
        items: items(6).map((x, i) => ({ ...x, tier: grades[i] })),
        columns: [{ k: "tier", l: "Grade", tones: { A: "gold", B: "silver", C: "bronze" } }],
      }),
    });
    await page.evaluate(() =>
      localStorage.setItem("hub.disp.careers", JSON.stringify({ group: "tier" })),
    );
    await explore(page, "careers");
    const metal = (sel: string) =>
      page.$$eval(sel, (els) =>
        els.map((e) => [
          e.querySelector<SVGElement>(".metal")?.dataset.m ?? "",
          e.textContent?.trim(),
          e.getAttribute("title"),
        ]),
      );
    // groups: best first, an unknown grade as its own word, none last
    expect(await metal("#xp .qr .qp[data-k=tier]")).toEqual([
      ["gold", "", "Grade: Gold"],
      ["silver", "", "Grade: Silver"],
      ["silver", "", "Grade: Silver"],
      ["bronze", "", "Grade: Bronze"],
      ["", "D", "Grade: D"],
      ["", "", null],
    ]);
    expect((await metal("#xp .qsh")).map(([m, t]) => [m, t])).toEqual([
      ["gold", "Gold1"],
      ["silver", "Silver2"],
      ["bronze", "Bronze1"],
      ["", "D1"],
      ["", "No grade1"],
    ]);
    expect(await metal("#xp .views [data-view^=seed]")).toEqual([
      ["gold", "1", "Gold. ⌥-click to delete"],
    ]);
    await page.click("#xp .views [data-view^=seed]");
    await page.waitForFunction(() => document.querySelectorAll("#xp .qr").length === 1);
    expect(await metal("#xp .fbar .fv")).toEqual([["gold", "Gold", null]]);
    await page.click("#xp .qr");
    await page.waitForSelector("#xp .xd .metal[data-m=gold]");
    await page.close();
  });

  it("a company logo: on List rows, Board cards and a run's tile; a logo-less row shows its initial", async () => {
    const LOGO = "data:image/png;base64,iVBORw0KGgo=";
    const list = items(9).map((x, i) =>
      i === 0 || i === 4 ? { ...x, icon: "co.example" } : i === 5 ? { ...x, icon: "bad" } : x,
    );
    const page = await open(
      {
        careers: careers({
          items: list,
          icons: { "co.example": LOGO, bad: "https://x.test/a.png" },
        }),
      },
      [row("s1", { job: { name: "CareersApply", ref: "gh:0" } })],
    );
    // the run's tile: the company, not the tab's favicon
    expect(await page.getAttribute('#list .row[data-k="s1"] img', "src")).toBe(LOGO);
    await explore(page, "careers");
    const lg = (k: string) => page.$(`#xp .qr[data-k="${k}"] .qlg img`);
    const shown = (k: string) =>
      page.$eval(`#xp .qr[data-k="${k}"] .qlg`, (e) => getComputedStyle(e).display !== "none");
    // List: the logo takes the status icon's place; a URL that is not a data: image never renders, the initial does
    expect(await shown("gh:4")).toBe(true);
    expect(
      await page.$eval('#xp .qr[data-k="gh:4"] .qst', (e) => getComputedStyle(e).display),
    ).toBe("none");
    // a run keeps its logo; a spinner rides its italic step line
    expect(await shown("gh:0")).toBe(true);
    expect(await page.$('#xp .qr[data-k="gh:0"] .ql .qd.st .spin')).not.toBeNull();
    expect(
      await page.$eval('#xp .qr[data-k="gh:0"] .ql .qd.st', (e) => getComputedStyle(e).fontStyle),
    ).toBe("italic");
    expect(await lg("gh:5")).toBeNull();
    expect(await lg("gh:6")).toBeNull();
    expect(await page.$eval('#xp .qr[data-k="gh:6"] .qlg b', (e) => e.textContent?.length)).toBe(1);
    await page.click("#xp .xpv [data-v=board]");
    await page.waitForFunction(() => document.getElementById("xp")?.classList.contains("board"));
    expect(await shown("gh:4")).toBe(true);
    await page.close();
  });

  it("Board on one section too: the switch shows and Board holds (William 12-06)", async () => {
    const page = await open({ careers: careers({ items: items(3) }) });
    await page.evaluate(() => localStorage.setItem("hub.xpv.careers", "board"));
    await explore(page, "careers");
    expect(await page.$eval("#xp .xpv", (e) => (e as HTMLElement).hidden)).toBe(false);
    expect(await page.$eval("#xp", (e) => e.classList.contains("board"))).toBe(true);
    await page.close();
  });

  it("every job, its hold and countdown, a filter that keeps places, Esc back to the row", async () => {
    const list = items(724);
    list[0] = {
      ...list[0],
      state: "held",
      hold: { why: "Ashby board wait", until: iso(T0 + 125_000) },
    } as never;
    list[1] = {
      ...list[1],
      state: "held",
      hold: { why: "Waiting for approval", until: null, you: true },
    } as never;
    const page = await open({ careers: careers({ items: list }) });
    await explore(page, "careers");
    await page.clock.runFor(200);
    expect(await page.getAttribute("#xp .path", "title")).toMatch(/^724 jobs, updated /);
    // a virtual list: only the rows near the screen are in the page
    expect((await page.$$("#xp .qr")).length).toBeLessThan(60);
    expect(await text(page, "#xp .qr .qh")).toEqual([
      expect.stringMatching(/^Ashby board wait, /),
      "Waiting for approval",
    ]);
    // only a hold that waits on William gets the accent and the warn mark
    expect(
      await page.$$eval("#xp .qr .qh", (els) =>
        els.map((e) => [e.classList.contains("you"), !!e.querySelector("svg")]),
      ),
    ).toEqual([
      [false, false],
      [true, true],
    ]);
    const first = (await text(page, "#xp .qr .cd"))[0];
    await page.clock.runFor(61_000);
    expect((await text(page, "#xp .qr .cd"))[0]).not.toBe(first);
    // the Text filter: title, role, reason; places kept
    await filterText(page, "Co 72");
    expect(await keysIn(page, "#xp .qr")).toEqual([
      "gh:72",
      "gh:720",
      "gh:721",
      "gh:722",
      "gh:723",
    ]);
    expect(
      await page.$$eval("#xp .qr", (els) => els.map((e) => (e as HTMLElement).dataset.n)),
    ).toEqual(["71", "719", "720", "721", "722"]);
    expect(await text(page, "#xp .qsec:not([hidden]) .qshn")).toEqual(["5"]);
    expect(await text(page, "#xp .fbar .fv")).toEqual(["“Co 72”"]);
    // a 60 s rewrite keeps the filter and the scroll
    await send(page, {
      t: "feeds",
      feeds: { careers: careers({ items: list, updatedAt: iso(T0 + 60_000) }) },
    });
    expect(await text(page, "#xp .fbar .fv")).toEqual(["“Co 72”"]);
    expect(await keysIn(page, "#xp .qr")).toHaveLength(5);
    // a new text takes the old one's place
    await filterText(page, "approval");
    expect(await chips(page)).toEqual(["Text"]);
    expect(await keysIn(page, "#xp .qr")).toEqual(["gh:1"]);
    await filterText(page, "zzz");
    expect(await text(page, "#xp .none")).toEqual(["No job matches these filters"]);
    // Esc: shut, focus back on the feed's row
    await page.keyboard.press("Escape");
    expect(await xpOn(page)).toBe(false);
    expect(await page.evaluate(() => document.activeElement?.closest("li")?.dataset.f)).toBe(
      "careers",
    );
    expect(await page.getAttribute(feedRow("careers"), "aria-current")).toBeNull();
    await page.close();
  });

  it("a click opens a row in place, a second click closes it; only Open or ⌘↩ opens the link, and a bad link gets none", async () => {
    const list = items(3);
    list[0] = { ...list[0], url: "https://boards.greenhouse.io/x/jobs/1" } as never;
    list[1] = { ...list[1], url: "javascript:alert(1)" } as never;
    const page = await open({ careers: careers({ items: list }) });
    await explore(page, "careers");
    const open1 = (k: string) => page.getAttribute(`#xp .qr[data-k='${k}']`, "aria-expanded");
    const under = () =>
      page.$eval("#xp .xd", (e) =>
        e.hidden ? null : (e.previousElementSibling as HTMLElement)?.dataset.k,
      );
    // none open until a click
    expect(await open1("gh:0")).toBe("false");
    expect(await under()).toBeNull();
    await page.click("#xp .qr[data-k='gh:0'] .qt");
    expect(await open1("gh:0")).toBe("true");
    expect(await under()).toBe("gh:0");
    expect(await page.$$("#xp .xd .qo")).toHaveLength(1);
    // another row: it opens, the first closes
    await page.click("#xp .qr[data-k='gh:1'] .qt");
    expect(await open1("gh:1")).toBe("true");
    expect(await open1("gh:0")).toBe("false");
    expect(await under()).toBe("gh:1");
    expect(await page.$$("#xp .xd .qo")).toHaveLength(0);
    // a click in the detail never closes it
    await page.click("#xp .xd .xdi", { position: { x: 4, y: 4 } });
    expect(await under()).toBe("gh:1");
    expect((await sent(page)).filter((m) => m.t === "open-url")).toEqual([]);
    // ↑ moves focus; ↩ opens, a second ↩ closes
    await page.focus("#xp .qr[data-k='gh:1']");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    expect(await under()).toBe("gh:0");
    await page.click("#xp .xd .qo");
    await page.focus("#xp .qr[data-k='gh:0']");
    await page.keyboard.press("Meta+Enter");
    expect((await sent(page)).filter((m) => m.t === "open-url")).toEqual([
      { t: "open-url", url: "https://boards.greenhouse.io/x/jobs/1" },
      { t: "open-url", url: "https://boards.greenhouse.io/x/jobs/1" },
    ]);
    await page.keyboard.press("Enter");
    await expect.poll(under).toBeNull();
    expect(await open1("gh:0")).toBe("false");
    await page.close();
  });

  it("the open row's detail keeps its live frame over feed writes, a reorder too; a filtered-out row closes", async () => {
    const page = await open({ careers: careers({ items: items(4) }) }, [
      row("s1", { job: { name: "CareersApply", ref: "gh:0" } }),
      row("s2", { job: { name: "CareersApply", ref: "gh:1" } }),
    ]);
    await explore(page, "careers");
    await page.click("#xp .qr[data-k='gh:1'] .qt");
    const frame = "#xp .xd iframe";
    expect(await page.getAttribute(frame, "data-src")).toContain("embed=1");
    await page.$eval(frame, (f) => {
      (window as never as { loads: number }).loads = 0;
      f.addEventListener("load", () => (window as never as { loads: number }).loads++);
      (f as never as { tag: number }).tag = 7;
    });
    // a write that puts the open row first: the rows around it move, never it
    const rev = items(4).reverse();
    await send(page, {
      t: "feeds",
      feeds: { careers: careers({ items: rev, updatedAt: iso(T0) }) },
    });
    expect(await keysIn(page, "#xp .qsec[data-g=run] .qr")).toEqual(["gh:1", "gh:0"]);
    expect(
      await page.$eval("#xp .xd", (e) => (e.previousElementSibling as HTMLElement).dataset.k),
    ).toBe("gh:1");
    expect(await page.$eval(frame, (f) => (f as never as { tag: number }).tag)).toBe(7);
    expect(await page.evaluate(() => (window as never as { loads: number }).loads)).toBe(0);
    // filtered out: closed, the frame dropped
    await filterText(page, "zzz");
    await expect.poll(() => page.$eval("#xp .xd", (e) => (e as HTMLElement).hidden)).toBe(true);
    expect(await page.getAttribute(frame, "src")).toBe("about:blank");
    await page.click("#xp .fbar .fx");
    expect(await page.getAttribute("#xp .qr[data-k='gh:1']", "aria-expanded")).toBe("false");
    await page.close();
  });

  it("a big queue: only the rows near the screen are in the page, in order, top and end", async () => {
    const page = await open({ careers: careers({ items: items(700) }) });
    await explore(page, "careers");
    await page.clock.runFor(200);
    const ns = () =>
      page.$$eval("#xp .qr", (els) => els.map((e) => Number((e as HTMLElement).dataset.n)));
    const top = await ns();
    expect(top.length).toBeGreaterThan(5);
    expect(top.length).toBeLessThan(60);
    expect(top.every((n, i) => n === i + 1)).toBe(true);
    // WebKit's frame cost is its node count: ~16k nodes in 790 rows made 200 ms frames, ~600 make 35 ms (no Long Tasks API there)
    expect(await page.$$eval("#xp *", (els) => els.length)).toBeLessThan(2000);
    // the spacers hold every row's height
    expect(await page.$eval("#xp .b", (b) => b.scrollHeight)).toBeGreaterThan(700 * 40);
    // the scroll event comes from the browser's own frame, not the page clock: wait for it
    await page.$eval(
      "#xp .b",
      (b) =>
        new Promise<void>((done) => {
          b.addEventListener("scroll", () => done(), { once: true });
          b.scrollTop = b.scrollHeight;
        }),
    );
    await page.clock.runFor(200);
    const end = await ns();
    expect(end.length).toBeLessThan(60);
    expect(end.at(-1)).toBe(700);
    expect(end.every((n, i) => i === 0 || n === end[i - 1] + 1)).toBe(true);
    // the scroll stays at the end
    expect(
      await page.$eval("#xp .b", (b) => b.scrollHeight - b.clientHeight - b.scrollTop),
    ).toBeLessThan(2);
    await page.close();
  });
  it("an empty queue says so under a list mark; the views read 0", async () => {
    const page = await open({ careers: careers({ items: [], status: {} }) });
    await page.keyboard.press("Meta+Shift+Period");
    expect(await text(page, `${feedRow("careers")} .cap`)).toEqual(["0"]);
    await explore(page, "careers");
    expect(await text(page, "#xp .none")).toEqual(["No jobs yet"]);
    // the views and Filter stay, at 0 (mockup Q-empty)
    expect(await text(page, '#xp .views [data-view=""]')).toEqual(["All 0"]);
    expect(await page.$$("#xp .none svg")).toHaveLength(1);
    await page.close();
  });

  it("an ask item: options, Answer off until a pick, Skip to the next, the reply sent, kept over feed writes; a failed send says so", async () => {
    const ask = (over: Record<string, unknown> = {}) => ({
      v: 1,
      source: "answers",
      label: "Answers",
      updatedAt: iso(T0 - 5_000),
      everySec: 60,
      ordered: false,
      unit: ["question", "questions"],
      labels: { url: "first posting" },
      items: [
        {
          id: "q/1",
          title: "Graduation year",
          sub: "2 postings",
          url: "https://x.example/1",
          ask: { kind: "select", options: ["2027", "2028"] },
        },
        { id: "q/2", title: "Context", sub: "1 posting", ask: { kind: "text" } },
      ],
      ...over,
    });
    const page = await open({ answers: ask() });
    await explore(page, "answers");
    // a feed of questions opens in Focus; this case answers from List
    await page.click("#xp .xpv [data-v=list]");
    const r1 = "#xp .qr[data-k='q/1']",
      d = "#xp .xd";
    await page.click(`${r1} .qt`);
    expect(await text(page, `${d} .qao`)).toEqual(["2027", "2028"]);
    expect(await text(page, `${d} dt`)).toEqual([]);
    expect(await text(page, `${d} .qsk`)).toEqual(["Skip"]);
    expect(await text(page, `${d} .qan`)).toEqual(["Answer⌘↩"]);
    expect(await page.$eval(`${d} .qan`, (e) => (e as HTMLButtonElement).disabled)).toBe(true);
    await page.click(`${d} .qao[data-v='2028']`);
    expect(await page.getAttribute(`${d} .qao[data-v='2028']`, "aria-checked")).toBe("true");
    // a feed write rebuilds nothing it did not change; a changed item keeps its pick
    await send(page, { t: "feeds", feeds: { answers: ask({ updatedAt: iso(T0) }) } });
    expect(await page.getAttribute(`${d} .qao[data-v='2028']`, "aria-checked")).toBe("true");
    await page.click(`${d} .qan`);
    expect((await sent(page)).filter((m) => m.t === "feed-reply")).toEqual([
      { t: "feed-reply", source: "answers", id: "q/1", value: "2028" },
    ]);
    expect(await text(page, `${d} .qaw`)).toEqual(["Sent"]);
    expect(await page.$eval(r1, (e) => e.classList.contains("sent"))).toBe(true);
    for (let i = 0; i < 3; i++) await send(page, { t: "feeds", feeds: { answers: ask() } });
    await page.clock.runFor(100); // the word crossfades
    expect(await text(page, `${d} .qaw`)).toEqual(["Not picked up yet"]);
    await send(page, { t: "feed-reply", source: "answers", id: "q/1", ok: false });
    await page.clock.runFor(100);
    expect(await text(page, `${d} .qaw`)).toEqual(["Not sent. Try again."]);
    expect(await page.$eval(`${d} .qan`, (e) => (e as HTMLButtonElement).disabled)).toBe(false);
    // Skip opens the next question; no options: a text box, ⌘↩ answers
    const r2 = "#xp .qr[data-k='q/2']";
    await page.click(`${d} .qsk`);
    expect(await page.getAttribute(r2, "aria-expanded")).toBe("true");
    await page.fill(`${d} .qat`, "From May 2027");
    await page.keyboard.press("Meta+Enter");
    expect((await sent(page)).filter((m) => m.t === "feed-reply").at(-1)).toEqual({
      t: "feed-reply",
      source: "answers",
      id: "q/2",
      value: "From May 2027",
    });
    // the item left the feed: its row and pick go
    await send(page, { t: "feeds", feeds: { answers: ask({ items: [] }) } });
    expect(await page.$$(r1)).toHaveLength(0);
    await page.close();
  });

  it("an item action (acts): its button sends feed-act, the row hides at once and stays hidden until a write leaves it out; a failed send brings it back", async () => {
    const list = items(3).map((i) => ({
      ...i,
      acts: [
        { a: "drop", l: "Drop job" },
        { a: "Bad!", l: "x" },
      ],
    }));
    const feed = (its = list, at = T0 - 5_000) => careers({ items: its, updatedAt: iso(at) });
    const page = await open({ careers: feed() });
    await explore(page, "careers");
    await page.click("#xp .qr[data-k='gh:0'] .qt");
    expect(await text(page, "#xp .xd [data-act]")).toEqual(["Drop job"]);
    await page.click("#xp .xd [data-act=drop]");
    expect((await sent(page)).filter((m) => m.t === "feed-act")).toEqual([
      { t: "feed-act", source: "careers", id: "gh:0", act: "drop" },
    ]);
    expect(await page.$("#xp .qr[data-k='gh:0']")).toBeNull();
    expect(await page.getAttribute("#xp .qr[data-k='gh:1']", "aria-expanded")).toBe("true");
    // the producer has not run yet: still hidden
    await send(page, { t: "feeds", feeds: { careers: feed(list, T0) } });
    expect(await page.$("#xp .qr[data-k='gh:0']")).toBeNull();
    await page.click("#xp .xd [data-act=drop]");
    await send(page, { t: "feed-act", source: "careers", id: "gh:1", ok: false });
    expect((await sent(page)).at(-1)).toEqual({ t: "ready" });
    await send(page, { t: "feeds", feeds: { careers: feed(list, T0 + 1) } });
    expect(await page.$("#xp .qr[data-k='gh:1']")).not.toBeNull();
    expect(await page.$("#xp .qr[data-k='gh:0']")).toBeNull();
  });

  it("a queue row held on a question: answered in place, its reason once (purple) when open, the button names the postings", async () => {
    const why = "Waiting for answers: Minimum base pay expectation";
    const page = await open({
      careers: careers({
        items: [
          {
            id: "gh:1",
            title: "Tailspin",
            sub: "Quant Intern",
            state: "held",
            hold: { why, until: null, you: true },
            ask: { kind: "text", q: "Minimum base pay expectation", n: 4 },
          },
          { id: "gh:2", title: "Proseware", sub: "SWE Intern" },
        ],
      }),
    });
    await explore(page, "careers");
    await page.click("#xp .xpv [data-v=list]");
    const r = "#xp .qr[data-k='gh:1']",
      d = "#xp .xd";
    // shut: the reason in the row, purple
    expect(await text(page, `${r} .qh.you`)).toEqual([why]);
    await page.click(`${r} .qt`);
    // open: the head drops it, the detail holds it once; no second label
    await expect.poll(() => page.$eval(`${r} .ql`, (e) => getComputedStyle(e).opacity)).toBe("0");
    expect(await text(page, `${d} .hw.you`)).toEqual([why]);
    expect(await page.$$(`${d} .qq`)).toHaveLength(0);
    expect(await page.getAttribute(`${d} .qat`, "aria-label")).toBe("Minimum base pay expectation");
    expect(await text(page, `${d} .qan`)).toEqual(["Answer for 4 postings⌘↩"]);
    await page.close();
  });

  it("answer kinds (careers askKind): multi ticks up to its max and sends a; b; a file has no box; a hint is the placeholder; a follow-up says so", async () => {
    const held = (id: string, ask: object) => ({
      id,
      title: id,
      sub: "Intern",
      state: "held",
      url: `https://example.com/${id}`,
      hold: { why: "Waiting for answers", until: null, you: true },
      ask,
    });
    const page = await open({
      careers: careers({
        items: [
          held("m", {
            kind: "multi",
            q: "Focus? (check your top 2)",
            n: 2,
            max: 2,
            options: ["A", "B", "C"],
          }),
          held("f", { kind: "file", q: "Upload your cover letter", n: 3 }),
          held("h", {
            kind: "text",
            q: "Minimum base pay",
            n: 4,
            hint: "Please note if annual salary or hourly",
          }),
          held("o", { kind: "text", q: "If other, please specify", n: 1, follow: true }),
        ],
      }),
    });
    await explore(page, "careers");
    await page.click("#xp .xpv [data-v=list]");
    const d = "#xp .xd";
    await page.click("#xp .qr[data-k='m'] .qt");
    expect(await text(page, `${d} .qnote`)).toEqual(["Pick up to 2"]);
    expect(await page.getAttribute(`${d} .qao[data-v=A]`, "role")).toBe("checkbox");
    await page.click(`${d} .qao[data-v=C]`);
    await page.click(`${d} .qao[data-v=A]`);
    // full at 2: the third waits
    expect(await page.$eval(`${d} .qao[data-v=B]`, (e) => (e as HTMLButtonElement).disabled)).toBe(
      true,
    );
    await page.click(`${d} .qan`);
    expect((await sent(page)).filter((m) => m.t === "feed-reply").at(-1)?.value).toBe("A; C"); // option order, as careers splits it
    await page.click("#xp .qr[data-k='f'] .qt");
    expect(await page.$$(`${d} .qat, ${d} .qan`)).toHaveLength(0);
    expect(await text(page, `${d} .qnote`)).toEqual([
      "Needs a file. Upload it on the posting, then skip this here.",
    ]);
    expect(await page.$$(`${d} .qa .qob`)).toHaveLength(1);
    await page.click("#xp .qr[data-k='h'] .qt");
    expect(await page.getAttribute(`${d} .qat`, "placeholder")).toBe(
      "Please note if annual salary or hourly",
    );
    await page.click("#xp .qr[data-k='o'] .qt");
    expect(await text(page, `${d} .qnote`)).toEqual([
      "Follows an earlier question on the form. Open the posting to see it.",
    ]);
    await page.close();
  });

  it("every feed: List and Board, no Focus; Finished even with none; Board kept per feed", async () => {
    const feed = {
      v: 1,
      source: "answers",
      label: "Answers",
      updatedAt: iso(T0 - 5_000),
      everySec: 60,
      ordered: false,
      items: [
        { id: "q/1", title: "Graduation year", ask: { kind: "select", options: ["2027", "2028"] } },
        { id: "q/2", title: "Context", ask: { kind: "text" } },
      ],
    };
    const page = await open({ answers: feed });
    await explore(page, "answers");
    expect(await text(page, "#xp .xpv button")).toEqual(["List", "Board"]);
    expect(await page.getAttribute("#xp .xpv [aria-checked=true]", "data-v")).toBe("list");
    expect(await page.$$("#xp .xf")).toHaveLength(0);
    expect(await text(page, "#xp .views button")).toEqual(["All 2", "Finished 0"]);
    // Finished with none: its own empty line, never the live rows
    await page.click('#xp .views [data-view="done"]');
    expect(await page.$$("#xp .qr:not([hidden])")).toHaveLength(0);
    expect(await text(page, "#xp .none b")).toEqual(["Nothing finished yet"]);
    await page.click('#xp .views [data-view=""]');
    await page.click("#xp .xpv [data-v=board]");
    await page.waitForFunction(() => document.getElementById("xp")?.classList.contains("board"));
    expect(await page.evaluate(() => localStorage.getItem("hub.xpv.answers"))).toBe("board");
    await page.keyboard.press("Escape");
    await explore(page, "answers");
    expect(await page.getAttribute("#xp .xpv [aria-checked=true]", "data-v")).toBe("board");
    await page.close();
  });

  it("all held: one Held section, no numbers, no State facet", async () => {
    const list = items(2).map((x) => ({
      ...x,
      state: "held",
      hold: { why: "Ashby board wait", until: null },
    }));
    const page = await open({ careers: careers({ items: list }) });
    await explore(page, "careers");
    expect(await text(page, "#xp .qsec:not([hidden]) .qgn")).toEqual(["Held"]);
    expect(await page.$$("#xp .qr[data-n]")).toHaveLength(0);
    expect(await facetKeys(page)).not.toContain("state");
    await page.close();
  });

  it("a grouped feed: sections by count, a State value per kind, a text search across all", async () => {
    const page = await open({ "careers-mail": mail() });
    await explore(page, "careers-mail");
    const sh = "#xp";
    expect(await page.getAttribute(`${sh} .path`, "title")).toMatch(/^3 items, updated /);
    expect(await page.$$(`${sh} .qy .cap`)).toHaveLength(0);
    expect(await text(page, `${sh} .qy .qyw`)).toEqual(["2 need you"]);
    expect(await text(page, `${sh} .views button`)).toEqual(["All 3", "Finished 0"]);
    expect(await text(page, `${sh} .views [aria-checked=true]`)).toEqual(["All 3"]);
    // a count with no items stays a total
    const heads = () => text(page, `${sh} .qsec:not([hidden]) .qgn`);
    expect(await heads()).toEqual(["Need you", "Rejections held"]);
    expect(await text(page, `${sh} .qsec:not([hidden]) .qt`)).toEqual([
      "Stripe",
      "Ramp",
      "Jump Trading",
    ]);
    // one line in the table; the whole step in its tooltip
    expect(await page.$eval(`${sh} .qr .qd`, (e) => (e as HTMLElement).innerText)).toBe(
      "Take the OA by Dec 9 · CodeSignal link in the mail",
    );
    expect(await page.getAttribute(`${sh} .qr .qd`, "title")).toBe(
      "Take the OA by Dec 9\nCodeSignal link in the mail",
    );
    // kinds are not a line: no place numbers
    expect(await page.$$(`${sh} .qr[data-n]`)).toHaveLength(0);
    // a State value shows one kind; its × shows all
    await page.keyboard.press("Meta+k");
    await page.clock.runFor(50);
    await page.click('#xpfm .fml .mi[data-k="state"]');
    expect(await text(page, "#xpfm .fmv .mi")).toEqual(["Need you2", "Rejections held1"]);
    await page.keyboard.press("Escape");
    await facet(page, "state", "rejection");
    expect(await heads()).toEqual(["Rejections held"]);
    await page.click(`${sh} .fbar .fx`);
    expect(await heads()).toEqual(["Need you", "Rejections held"]);
    // text: words, details and kind names
    await filterText(page, "codesignal");
    expect(await text(page, `${sh} .qsec:not([hidden]) .qt`)).toEqual(["Stripe"]);
    expect(await text(page, `${sh} .qsec:not([hidden]) .qshn`)).toEqual(["1"]);
    await filterText(page, "rejections");
    expect(await text(page, `${sh} .qsec:not([hidden]) .qt`)).toEqual(["Jump Trading"]);
    await facet(page, "state", "needYou");
    expect(await chips(page)).toEqual(["Text", "State"]);
    expect(await text(page, `${sh} .none`)).toEqual(["No item matches these filters"]);
    await page.close();
  });

  it("a grouped feed with one kind: no State facet", async () => {
    const page = await open({
      "careers-mail": mail({ items: [{ id: "m1", group: "needYou", title: "Stripe" }] }),
    });
    await explore(page, "careers-mail");
    expect(await text(page, "#xp .qsec .qgn")).toEqual(["Need you"]);
    expect(await facetKeys(page)).not.toContain("state");
    await page.close();
  });

  it("a feed with grouped and plain items: a Queue section, then one per count", async () => {
    const page = await open({
      careers: careers({ items: [...items(2), { id: "g1", group: "held", title: "Held Co" }] }),
    });
    await explore(page, "careers");
    expect(await text(page, "#xp .qsec .qgn")).toEqual(["Queue", "Held"]);
    expect(await text(page, "#xp .views button")).toEqual(["All 3", "Finished 0"]);
    await page.keyboard.press("Meta+k");
    await page.clock.runFor(50);
    await page.click('#xpfm .fml .mi[data-k="state"]');
    expect(await text(page, "#xpfm .fmv .mi")).toEqual(["Queue2", "Held1"]);
    await page.close();
  });

  it("the folder's feeds are a menu on the crumb: short names, one checked; each feed keeps its own filters", async () => {
    const page = await open({ careers: careers({ topic: "careers" }), mail: mail() });
    await explore(page, "careers");
    expect(await text(page, "#xp .pf")).toEqual(["Careers"]);
    expect(await text(page, "#xpn")).toEqual(["Queue"]);
    // the tree drops the folder's word too; the tooltip keeps the full name
    expect(await text(page, `${feedRow("careers")} .qn`)).toEqual(["Queue"]);
    expect(await page.getAttribute(feedRow("careers"), "title")).toMatch(/^Careers queue/);
    await page.click("#xpc");
    expect(await menuOpen(page)).toBe(true);
    await expect.poll(() => page.getAttribute("#xpc", "aria-expanded")).toBe("true");
    expect(await text(page, "#xpmenu .qn")).toEqual(["Queue", "Mail"]);
    expect(await text(page, "#xpmenu [aria-checked=true] .qn")).toEqual(["Queue"]);
    // focus starts on the open feed
    expect(await page.evaluate(() => (document.activeElement as HTMLElement)?.dataset.f)).toBe(
      "careers",
    );
    await page.keyboard.press("Escape");
    await filterText(page, "Co 1");
    await pick(page, "mail");
    expect(await menuOpen(page)).toBe(false);
    expect(await text(page, "#xpn")).toEqual(["Mail"]);
    expect(await chips(page)).toEqual([]);
    await pick(page, "careers");
    expect(await text(page, "#xp .fbar .fv")).toEqual(["“Co 1”"]);
    await pick(page, "mail");
    expect(await page.getAttribute(feedRow("mail"), "aria-current")).toBe("page");
    expect(await page.getAttribute(feedRow("careers"), "aria-current")).toBeNull();
    // a second click on the open feed's row shuts it
    await page.click(feedRow("mail"));
    expect(await xpOn(page)).toBe(false);
    await page.close();
  });

  it("the menu: Esc shuts it alone; one feed in a folder has no menu", async () => {
    const page = await open({
      careers: careers({ topic: "careers" }),
      mail: mail(),
      solo: careers(),
    });
    await explore(page, "careers");
    await page.click("#xpc");
    await page.keyboard.press("ArrowDown");
    expect(await page.evaluate(() => (document.activeElement as HTMLElement)?.dataset.f)).toBe(
      "mail",
    );
    await page.keyboard.press("Escape");
    expect(await menuOpen(page)).toBe(false);
    expect(await xpOn(page)).toBe(true);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("xpc");
    // the toggle event is a later task
    await expect.poll(() => page.getAttribute("#xpc", "aria-expanded")).toBe("false");
    // a second Esc shuts the explorer
    await page.keyboard.press("Escape");
    expect(await xpOn(page)).toBe(false);
    await explore(page, "solo");
    expect(await page.$eval("#xpc", (e) => (e as HTMLButtonElement).disabled)).toBe(true);
    expect(await text(page, "#xpn")).toEqual(["Careers queue"]);
    await page.close();
  });

  it("ten feeds in a folder: the menu lists them all and fits the window", async () => {
    const many = Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [
        `q${i}`,
        careers({ topic: "careers", label: `Careers board ${i}`, items: items(i) }),
      ]),
    );
    const page = await open(many);
    await page.setViewportSize({ width: 1280, height: 420 });
    await explore(page, "q7");
    await page.click("#xpc");
    expect(await page.$$("#xpmenu button[data-f]")).toHaveLength(10);
    expect(await text(page, "#xpmenu [aria-checked=true] .qn")).toEqual(["Board 7"]);
    expect(await text(page, '#xpmenu [data-f="q3"] .cap')).toEqual(["3"]);
    const box = await page.$eval("#xpmenu", (e) => {
      const r = e.getBoundingClientRect();
      return { bottom: r.bottom, scroll: e.scrollHeight > e.clientHeight };
    });
    expect(box.bottom).toBeLessThanOrEqual(420);
    expect(box.scroll).toBe(true);
    await page.keyboard.press("End");
    expect(await page.evaluate(() => (document.activeElement as HTMLElement)?.dataset.f)).toBe(
      "q9",
    );
    await page.keyboard.press("Enter");
    expect(await text(page, "#xpn")).toEqual(["Board 9"]);
    await page.close();
  });

  it("a job's due date and tags: a date is local; a bad date or tag drops", async () => {
    const list = items(5).map((x, i) => ({
      ...x,
      due: ["2026-12-04", "2026-12-01", "2026-12-20", "next week", 5][i],
      tags:
        i === 0 ? ["Greenhouse", 3, null, " ", "Tier A", "x", "y"] : i === 1 ? "Tier A" : undefined,
    }));
    // 07:00 Dec 2 in LA: "2026-12-04" read as UTC would be Dec 3 there
    const page = await open({ careers: careers({ items: list }) }, [], "America/Los_Angeles");
    await explore(page, "careers");
    // the row: a gray pill (mockup); the open row: the weekday, overdue and soon
    const due = (k: string) =>
      page.$$eval(`#xp .qr[data-k="${k}"] .qp`, (els) =>
        els.map((e) => e.textContent ?? "").filter((t) => t.startsWith("Due ")),
      );
    expect(await due("gh:0")).toEqual(["Due Dec 4"]);
    expect(await due("gh:1")).toEqual(["Due Dec 1"]);
    expect(await due("gh:2")).toEqual(["Due Dec 20"]);
    expect(await due("gh:3")).toEqual([]);
    expect(await due("gh:4")).toEqual([]);
    const det = async () => ({
      due: await text(page, "#xp .xd .due"),
      soon: await page.$eval("#xp .xd .due", (e) => e.classList.contains("soon")),
    });
    await page.click('#xp .qr[data-k="gh:0"] .qt');
    expect(await det()).toEqual({ due: ["Due Fri, Dec 4"], soon: true });
    expect(await text(page, "#xp .xd .tg")).toEqual(["Greenhouse", "Tier A", "x"]);
    await page.click('#xp .qr[data-k="gh:1"] .qt');
    expect(await det()).toEqual({ due: ["Overdue Dec 1"], soon: true });
    expect(await text(page, "#xp .xd .tg")).toEqual([]);
    await page.click('#xp .qr[data-k="gh:2"] .qt');
    expect(await det()).toEqual({ due: ["Due Sun, Dec 20"], soon: false });
    await page.close();
  });

  it("covers the panes without moving them: their streams go off after the hold and come back on close", async () => {
    const page = await open({ careers: careers() }, [row("s1"), row("s2")]);
    await expect.poll(() => page.$$(".pane:not(.off) iframe").then((x) => x.length)).toBe(2);
    const boxes = () =>
      page.$$eval(".pane:not(.off)", (els) =>
        els.map((e) => JSON.stringify(e.getBoundingClientRect())),
      );
    const before = await boxes();
    // each viewer's last word from the hub
    await page.evaluate(() => {
      const w = window as unknown as { last: Record<string, unknown> };
      w.last = {};
      for (const f of document.querySelectorAll<HTMLIFrameElement>(".pane iframe")) {
        const k = f.title;
        (f.contentWindow as Window).postMessage = ((m: { hub: unknown }) => {
          w.last[k] = m.hub;
        }) as never;
      }
    });
    const on = () =>
      page.evaluate(() =>
        Object.values((window as unknown as { last: Record<string, { on: boolean }> }).last).map(
          (m) => m.on,
        ),
      );
    await explore(page, "careers");
    await page.clock.runFor(500);
    // a quick look: still on
    expect(await on()).not.toContain(false);
    await page.clock.runFor(1_500);
    expect(await on()).toEqual([false, false]);
    expect(await boxes()).toEqual(before);
    await page.keyboard.press("Escape");
    expect(await on()).toEqual([true, true]);
    expect(await boxes()).toEqual(before);
    await page.close();
  });

  it("ways out: a session row, ⌘1/⌘2, the feed going or its topic hidden", async () => {
    const page = await open({ careers: careers({ topic: "careers" }) }, [
      row("s1", { topic: "careers" }),
    ]);
    await explore(page, "careers");
    await page.click('#list .row[data-k="s1"]');
    expect(await xpOn(page)).toBe(false);
    await explore(page, "careers");
    await page.keyboard.press("Meta+Control+Digit1");
    expect(await xpOn(page)).toBe(false);
    await explore(page, "careers");
    await send(page, { t: "feeds", feeds: { careers: null } });
    expect(await xpOn(page)).toBe(false);
    await send(page, {
      t: "feeds",
      feeds: {
        careers: careers({ topic: "careers" }),
        other: careers({ topic: "wren", source: "w", label: "Wren queue" }),
      },
    });
    await explore(page, "careers");
    await page.click("#more");
    await page.click("#menu [data-a='topic:careers']");
    expect(await xpOn(page)).toBe(false);
    await page.close();
  });
});

describe("hub page: topic filter (WA-1530)", () => {
  it("shows the topics picked: rows, panes and feeds; a run on a queue item takes the feed's topic", async () => {
    const page = await open({ careers: careers({ topic: "careers" }), host: host() }, [
      row("a", { topic: "careers" }),
      row("b", { job: { name: "CareersApply", ref: "gh:1" } }),
      row("c", { topic: "Wren" }),
      row("d"),
    ]);
    const ids = () =>
      page.$$eval("#list .row:not(.gone)", (els) => els.map((e) => (e as HTMLElement).dataset.id));
    const panes = () =>
      page.$$eval(".pane:not(.off)", (els) => els.map((e) => e.querySelector(".nm")?.textContent));
    const feeds = () => feedKeys(page);
    expect(await ids()).toEqual(["a", "b", "c", "d"]);
    expect(await page.getAttribute("#tfw", "class")).toContain("shut");
    // the menu lists each topic, Other last; Show all is off with no filter
    await page.click("#more");
    expect(await text(page, "#menu [data-a^='topic:']")).toEqual(["Careers", "Wren", "Other"]);
    expect(
      await page.$eval("#menu [data-a=topics]", (b) => (b as HTMLButtonElement).disabled),
    ).toBe(true);
    await page.click("#menu [data-a='topic:wren']");
    expect(await ids()).toEqual(["a", "b", "d"]);
    expect(await text(page, "#tfn")).toEqual(["Careers, Other"]);
    expect(await text(page, "#tfh")).toEqual(["1 run hidden"]);
    // ⌥-click: only that topic
    await page.click("#more");
    await page.click("#menu [data-a='topic:careers']", { modifiers: ["Alt"] });
    expect(await ids()).toEqual(["a", "b"]);
    // b took a careers job: its pane names the company
    await expect.poll(panes).toEqual(["a.example", "Co 1"]);
    // a feed with no topic (the host) always shows, as the This Mac card
    expect(await feeds()).toEqual(["careers"]);
    expect(await page.$eval("#macw", (e) => (e as HTMLElement).inert)).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem("hub.topics"))).toBe('["careers"]');
    // a topic that comes later stays out; a hidden run cannot be shown
    await send(page, { t: "row", row: row("e", { topic: "strata" }) });
    await send(page, { t: "show", id: "c" });
    expect(await ids()).toEqual(["a", "b"]);
    await expect.poll(panes).toEqual(["a.example", "Co 1"]);
    expect(await text(page, "#tfn")).toEqual(["Careers"]);
    await expect.poll(() => text(page, "#tfh")).toEqual(["3 runs hidden"]);
    // Group by Topic
    await page.click("#more");
    await page.click("#menu [data-a='group:topic']");
    // the topics carry no "Queues" header
    expect(await text(page, "#list > :not(.gone) .sec .l, #list > .sec:not(.gone) .l")).toEqual([
      "Careers",
    ]);
    // Show all
    await page.click("#tfx");
    expect(await ids()).toHaveLength(5);
    expect(await page.getAttribute("#tfw", "class")).toContain("shut");
    expect(await page.evaluate(() => localStorage.getItem("hub.topics"))).toBe("null");
    await page.close();
  });

  it("with every run hidden, the stage says so and the feed of a hidden topic leaves", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    await page.addInitScript(() => {
      localStorage.setItem("hub.topics", '["careers"]');
      (window as unknown as { webkit: unknown }).webkit = {
        messageHandlers: { ipc: { postMessage() {} } },
      };
    });
    await page.goto(HUB);
    await send(page, {
      t: "all",
      visible: true,
      prefs: { hubMotion: false },
      rows: [row("c", { topic: "wren" })],
      feeds: { wren: careers({ topic: "wren", source: "wren", label: "Wren queue" }) },
    });
    expect(await text(page, "#empty .s")).toEqual(["1 run is hidden by the topic filter."]);
    expect(await page.$("#list > .q")).toBeNull();
    await page.close();
  });
});

// done jobs (wren designs/2026-12-02-queue-feed.md §8): the feed's `done` list, a built-in Done view; All stays the live queue
describe("hub Done view", () => {
  const done = (i: number, over: Record<string, unknown> = {}) => ({
    id: `d:${i}@${iso(T0 - (i + 1) * 3_600_000)}`,
    title: `Sent ${i}`,
    sub: "Intern",
    at: iso(T0 - (i + 1) * 3_600_000),
    via: i === 1 ? "headed" : "flow",
    url: `https://example.com/d/${i}`,
    run: `inv_${i}`,
    resume: "data",
    answers: [
      ["Authorized to work?", "Yes"],
      ["Start month", "May 2027"],
    ],
    ...over,
  });

  it("a Done tab counts sent jobs; All and the rail count only the queue; Done lists them with how they went out", async () => {
    const page = await open({ careers: careers({ done: [done(0), done(1), done(2)] }) });
    await explore(page, "careers");
    expect(await text(page, '#xp .views [data-view=""]')).toEqual(["All 8"]);
    expect(await text(page, '#xp .views [data-view="done"]')).toEqual(["Finished 3"]);
    expect(await text(page, `${feedRow("careers")} .cap`)).toEqual(["8"]);
    expect(await page.$$('#xp .qr[data-k^="d:"]:not([hidden])')).toHaveLength(0);
    // a Text filter never finds done rows outside Done
    await filterText(page, "Sent 1");
    expect(await keysIn(page, "#xp .qsec:not([hidden]) .qr")).toEqual([]);
    await allView(page);
    await page.click('#xp .views [data-view="done"]');
    expect(await chips(page)).toEqual(["State"]);
    expect(await text(page, '#xp .views [aria-checked="true"]')).toEqual(["Finished 3"]);
    expect(await text(page, "#xp .qsec:not([hidden]) .qgn")).toEqual(["Finished"]);
    expect(
      (await keysIn(page, "#xp .qsec:not([hidden]) .qr")).map((k) => k?.split("@")[0]),
    ).toEqual(["d:0", "d:1", "d:2"]);
    expect(
      await page.$$eval('#xp .qr[data-k^="d:"] .qst', (els) =>
        els.map((e) => (e as HTMLElement).dataset.s),
      ),
    ).toEqual(["done", "done", "done"]);
    expect(await text(page, '#xp .qr[data-k^="d:1"] .ql')).toEqual(["Sent by hand"]);
    expect(await page.$$('#xp .qr[data-k^="d:"][data-n]')).toHaveLength(0);
    // open one: when, run, résumé, the answers it gave, the posting
    await page.click('#xp .qr[data-k^="d:0"] .qt');
    expect(await text(page, "#xp .xd .ln b")).toEqual([expect.stringMatching(/^Sent \d\d:\d\d$/)]);
    expect(await text(page, "#xp .xd .ln span")).toEqual(["Run inv_0"]);
    expect(await text(page, "#xp .xd dt")).toEqual(["Résumé"]);
    expect(await text(page, "#xp .xd .da .q")).toEqual(["Authorized to work?", "Start month"]);
    expect(await text(page, "#xp .xd .da .a")).toEqual(["Yes", "May 2027"]);
    expect(await page.getAttribute("#xp .xd .qob", "data-url")).toBe("https://example.com/d/0");
    // the State facet offers Done beside the live sections
    await allView(page);
    await page.keyboard.press("Meta+k");
    await page.clock.runFor(50);
    await page.click('#xpfm .fml .mi[data-k="state"]');
    expect(await text(page, "#xpfm .fmv .mi")).toEqual(["In line8", "Finished3"]);
    await page.keyboard.press("Escape");
    await page.close();
  });

  it("a queue with only finished jobs stays listed and says it is clear; Finished stays with none", async () => {
    const page = await open({
      careers: careers({
        items: [],
        done: [done(0, { answers: undefined, run: undefined, resume: undefined, via: "?" })],
      }),
    });
    expect(await feedKeys(page)).toContain("careers");
    await explore(page, "careers");
    expect(await text(page, "#xp .none b")).toEqual(["No jobs in line"]);
    expect(await text(page, "#xp .none small")).toEqual(["Sent and dropped ones are in Finished"]);
    // the button reaches Done where the tab is hidden (390); the chip names the state, not its key
    await page.click("#xp .none [data-done]");
    await page.clock.runFor(50);
    expect(await text(page, '#xp .views [aria-checked="true"]')).toEqual(["Finished 1"]);
    expect(await text(page, "#xp .fbar .fc .fv")).toEqual(["Finished"]);
    expect(await text(page, "#xp .qsec:not([hidden]) .qgn")).toEqual(["Finished"]);
    await page.click('#xp .qr[data-k^="d:0"] .qt');
    expect(await text(page, "#xp .xd .ln span")).toEqual([]);
    expect(await page.$$("#xp .xd .da")).toHaveLength(0);
    expect(await text(page, "#xp .xd .nr")).toEqual(["No run, résumé or answers recorded"]);
    await send(page, { t: "feeds", feeds: { careers: careers() } });
    await page.clock.runFor(50);
    expect(await text(page, '#xp .views [data-view="done"]')).toEqual(["Finished 0"]);
    // Finished picked with none: its own tab stays on, the chip says Finished, no "Unsaved view"
    await page.click('#xp .views [data-view="done"]');
    await page.clock.runFor(50);
    expect(await text(page, '#xp .views [aria-checked="true"]')).toEqual(["Finished 0"]);
    expect(await text(page, "#xp .views button")).not.toContain("Unsaved view 0");
    expect(await text(page, "#xp .fbar .fc .fv")).toEqual(["Finished"]);
    await page.close();
  });
});

describe("hub queue search", () => {
  it("keeps rows whose text has every word; Esc clears; / focuses the box", async () => {
    const list = items(4).map((x, i) => ({
      ...x,
      title: ["Stripe", "Ramp", "Stripe Treasury", "Figma"][i],
      sub: i === 2 ? "Backend Intern" : "Intern",
    }));
    const page = await open({ careers: careers({ items: list }) });
    await explore(page, "careers");
    const shown = () =>
      page.$$eval("#xp .qsec:not([hidden]) .qr .qt", (els) => els.map((e) => e.textContent));
    await page.fill("#xpq", "stripe");
    await expect.poll(shown).toEqual(["Stripe", "Stripe Treasury"]);
    await page.fill("#xpq", "stripe backend");
    await expect.poll(shown).toEqual(["Stripe Treasury"]);
    await page.fill("#xpq", "zzz");
    await expect.poll(() => text(page, "#xp .none b")).toEqual(["No job matches “zzz”"]);
    await page.press("#xpq", "Escape");
    await expect.poll(async () => (await shown()).length).toBe(4);
    await page.fill("#xpq", "zzz");
    await page.click("#xp .none [data-clrq]");
    await expect.poll(async () => (await shown()).length).toBe(4);
    expect(await page.inputValue("#xpq")).toBe("");
    await page.click("#xp .qt");
    await page.keyboard.press("/");
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("xpq");
    await page.close();
  });
});
