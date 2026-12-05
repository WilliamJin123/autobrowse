// hub.html Queues (wren designs/2026-12-02-queue-feed.md §4; WA-1520, WA-1548): feeds by push as a topic tree, each feed in the explorer over the panes, stale by the page's own clock
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page } from "playwright";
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
  items: items(8),
  ...over,
});

let browser: Browser;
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
    // a status feed with a topic is a row in its folder: its state word, amber
    await send(page, {
      t: "feeds",
      feeds: { host: host({ topic: "careers" }), careers: careers(), mail: mail() },
    });
    expect(await folders(page)).toEqual(["careers", ""]);
    expect(await feedKeys(page)).toEqual(["mail", "host", "careers"]);
    expect(await text(page, `${feedRow("host")} .cap`)).toEqual(["Paused"]);
    expect(await page.getAttribute(`${feedRow("host")} .cap`, "class")).toBe("cap held");
    // a feed that needs you: its size, amber
    expect(await text(page, `${feedRow("mail")} .cap`)).toEqual(["3"]);
    expect(await page.getAttribute(`${feedRow("mail")} .cap`, "class")).toBe("cap held");
    expect(await page.getAttribute(`${feedRow("mail")} .qfi`, "data-i")).toBe("tray");
    expect(await page.getAttribute(`${feedRow("careers")} .qfi`, "data-i")).toBe("list");
    expect(await page.getAttribute(`${feedRow("host")} .qfi`, "data-i")).toBe("pulse");
    await page.close();
  });

  it("This Mac: Run, Pause, Stop and the memory cap live on the card; the sidebar menu has none", async () => {
    const page = await open({
      host: host({ pause: "soft", memMb: 2048, usedMb: 1200, load: 23, loadLimit: 20 }),
    });
    await page.evaluate(() => document.getElementById("menu")?.showPopover());
    expect(await page.$$('#menu [data-a^="q:"], #menu .hpn')).toHaveLength(0);
    expect(await text(page, "#menu .mh")).toContain("Appearance");
    await page.evaluate(() => document.getElementById("menu")?.hidePopover());
    const checked = () =>
      page.$$eval('#mac .seg3 [aria-checked="true"]', (els) =>
        els.map((e) => (e as HTMLElement).dataset.a),
      );
    expect(await checked()).toEqual(["q:soft"]);
    expect(await text(page, "#mac .st")).toEqual(["Paused"]);
    expect(await page.getAttribute("#mac .st", "class")).toBe("st pause");
    expect(await text(page, "#mac .ld .v")).toEqual(["23 / 20"]);
    expect(await page.$eval("#mac .ld", (e) => e.classList.contains("over"))).toBe(true);
    // paused: the word and the thumb say it; no caption
    expect(await text(page, "#mac .ld .cp")).toEqual([""]);
    expect(await page.inputValue("#mac .mc input")).toBe("2048");
    expect(await text(page, "#mac .mc output")).toEqual(["1.2 GB of 2 GB"]);
    // a pick moves the thumb at once; the word says it until the feed echoes it
    await page.click('#mac button[data-a="q:hard"]');
    expect(await checked()).toEqual(["q:hard"]);
    await page.clock.runFor(400);
    expect(await text(page, "#mac .st")).toEqual(["Stopping"]);
    expect(await page.getAttribute("#mac .st", "class")).toBe("st stop");
    // the label names the 0.5 GB step while dragging; the release sends it; past 12 GB = no cap
    const slide = async (v: string) => {
      await page.$eval(
        "#mac .mc input",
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
    await slide("4608");
    expect(await text(page, "#mac .mc output")).toEqual(["1.2 GB of 4.5 GB"]);
    await slide("12800");
    expect(await text(page, "#mac .mc output")).toEqual(["1.2 GB, no cap"]);
    await page.click('#mac button[data-a="q:run"]');
    expect(await checked()).toEqual(["q:run"]);
    expect(await text(page, "#mac .ld .cp")).toEqual(["Load 23 is over 20. New runs wait."]);
    const ctl = (await sent(page)).filter((m) => m.t === "host-ctl");
    expect(ctl).toEqual([
      { t: "host-ctl", pause: "hard", memMb: 2048, load: null },
      { t: "host-ctl", pause: "hard", memMb: 4608, load: null },
      { t: "host-ctl", pause: "hard", memMb: null, load: null },
      { t: "host-ctl", pause: null, memMb: null, load: null },
    ]);
    // no loadAuto (an agent with no auto load): the chip reads Fixed and does nothing
    expect(await text(page, "#mac .ld .chip")).toEqual(["Fixed"]);
    expect(await page.$eval("#mac .ld .chip", (e) => (e as HTMLButtonElement).disabled)).toBe(true);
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
    await page.close();
  });

  it("Show empty queues (menu or ⌘⇧.): a feed with no items leaves the sidebar; off by default", async () => {
    const page = await open({
      careers: careers({ topic: "careers" }),
      rev: careers({ topic: "careers", label: "Careers with reviewer", items: [], status: {} }),
    });
    expect(await feedKeys(page)).toEqual(["careers"]);
    await page.keyboard.press("Meta+Shift+Period");
    expect(await feedKeys(page)).toEqual(["careers", "rev"]);
    await page.evaluate(() => document.getElementById("menu")?.showPopover());
    expect(await page.getAttribute('#menu button[data-a="empty"]', "aria-checked")).toBe("true");
    await page.click('#menu button[data-a="empty"]');
    expect(await feedKeys(page)).toEqual(["careers"]);
    expect(await page.evaluate(() => localStorage.getItem("hub.empty"))).toBe("0");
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
      await page.evaluate(() => JSON.parse(localStorage.getItem("hub.memHist") ?? "[]").length),
    ).toBe(2);
    expect(await text(page, "#mac .st")).toEqual(["Running"]);
    expect(await text(page, "#list .q .tph")).toEqual(["Topics"]);
    await page.keyboard.press("Meta+k");
    await page.clock.runFor(100);
    expect(await page.$eval("#xp", (e) => e.classList.contains("on"))).toBe(true);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("qfilter");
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
    // chips: All, then each section with rows
    expect(await text(page, "#xp .qchips .qch")).toEqual([
      "All 9",
      "Running 1",
      "Held 1",
      "In line 7",
    ]);
    await page.click("#xp .qch[data-g=held]");
    expect(await text(page, "#xp .qsec:not([hidden]) .qgn")).toEqual(["Held"]);
    await page.click("#xp .qch[data-g=held]");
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
      list[i] = { ...list[i], state: "held", hold: { why, until: null } } as never;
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
    // a reason: List, filtered to it, Held on
    await page.click('#xp .qag button[data-why="No flow"]');
    await page.waitForFunction(() => !document.getElementById("xp")?.classList.contains("board"));
    expect(await page.inputValue("#qfilter")).toBe("No flow");
    expect(await page.getAttribute("#xp .qch[aria-pressed=true]", "data-g")).toBe("held");
    expect(await keysIn(page, "#xp .qsec:not([hidden]) .qr")).toEqual(["gh:3"]);
    expect(await page.evaluate(() => localStorage.getItem("hub.xpv.careers"))).toBe("list");
    // a card: List with it open
    await page.click("#xp .xpv [data-v=board]");
    await page.waitForFunction(() => document.getElementById("xp")?.classList.contains("board"));
    await page.fill("#qfilter", "");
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

  it("a company logo: on Board cards and a run's tile; List rows keep the status icon", async () => {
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
    // List: in the DOM, not shown; a URL that is not a data: image never renders
    expect(await shown("gh:4")).toBe(false);
    expect(await lg("gh:5")).toBeNull();
    expect(await lg("gh:6")).toBeNull();
    await page.click("#xp .xpv [data-v=board]");
    await page.waitForFunction(() => document.getElementById("xp")?.classList.contains("board"));
    expect(await shown("gh:4")).toBe(true);
    await page.close();
  });

  it("Board needs 2+ sections: one section has no switch and shows List", async () => {
    const page = await open({ careers: careers({ items: items(3) }) });
    await page.evaluate(() => localStorage.setItem("hub.xpv.careers", "board"));
    await explore(page, "careers");
    expect(await page.$eval("#xp .xpv", (e) => (e as HTMLElement).hidden)).toBe(true);
    expect(await page.$eval("#xp", (e) => e.classList.contains("board"))).toBe(false);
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
      hold: { why: "Waiting for approval", until: null },
    } as never;
    const page = await open({ careers: careers({ items: list }) });
    await explore(page, "careers");
    expect((await text(page, "#xp .hd .sub"))[0]).toMatch(/^724 jobs, updated /);
    expect(await page.$$("#xp .qr")).toHaveLength(724);
    expect(await text(page, "#xp .qr .qh")).toEqual([
      expect.stringMatching(/^Ashby board wait, /),
      "Waiting for approval",
    ]);
    const first = (await text(page, "#xp .qr .cd"))[0];
    await page.clock.runFor(61_000);
    expect((await text(page, "#xp .qr .cd"))[0]).not.toBe(first);
    // the filter: title, role, reason; places kept
    await page.fill("#qfilter", "Co 72");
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
    expect(await text(page, "#xp .qsec:not([hidden]) .qshn")).toEqual(["5 of 722"]);
    // a 60 s rewrite keeps the filter and the scroll
    await send(page, {
      t: "feeds",
      feeds: { careers: careers({ items: list, updatedAt: iso(T0 + 60_000) }) },
    });
    expect(await page.inputValue("#qfilter")).toBe("Co 72");
    expect(await keysIn(page, "#xp .qr")).toHaveLength(5);
    await page.fill("#qfilter", "approval");
    expect(await keysIn(page, "#xp .qr")).toEqual(["gh:1"]);
    await page.fill("#qfilter", "zzz");
    expect(await text(page, "#xp .none")).toEqual(["No job matches “zzz”"]);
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
    await page.fill("#qfilter", "zzz");
    await expect.poll(() => page.$eval("#xp .xd", (e) => (e as HTMLElement).hidden)).toBe(true);
    expect(await page.getAttribute(frame, "src")).toBe("about:blank");
    await page.fill("#qfilter", "");
    expect(await page.getAttribute("#xp .qr[data-k='gh:1']", "aria-expanded")).toBe("false");
    await page.close();
  });

  it("an empty queue says so; no filter", async () => {
    const page = await open({ careers: careers({ items: [], status: {} }) });
    await page.keyboard.press("Meta+Shift+Period");
    expect(await text(page, `${feedRow("careers")} .cap`)).toEqual([""]);
    await explore(page, "careers");
    expect(await text(page, "#xp .none")).toEqual(["No jobs yet"]);
    expect(await page.$eval("#qfilter", (e) => (e as HTMLElement).hidden)).toBe(true);
    await page.close();
  });

  it("an ask item: chips, Answer off until a pick, the reply sent, kept over feed writes; a failed send says so", async () => {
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
    expect(await text(page, `${d} .qob`)).toEqual(["Open first posting"]);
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
    // no options: a text box
    const r2 = "#xp .qr[data-k='q/2']";
    await page.click(`${r2} .qt`);
    await page.fill(`${d} .qat`, "From May 2027");
    await page.click(`${d} .qan`);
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

  it("Focus: one question at a time; keys pick, answer, skip and go back; done; List kept", async () => {
    const feed = {
      v: 1,
      source: "answers",
      label: "Answers",
      updatedAt: iso(T0 - 5_000),
      everySec: 60,
      ordered: false,
      unit: ["question", "questions"],
      status: { state: "attention", why: "Each answer applies to every posting that asks it." },
      items: [
        {
          id: "q/1",
          title: "Graduation year",
          sub: "2 postings",
          ask: { kind: "select", options: ["2027", "2028"] },
        },
        { id: "q/2", title: "Context", sub: "1 posting", ask: { kind: "text" } },
        {
          id: "q/3",
          title: "Relocate?",
          sub: "4 postings",
          ask: { kind: "select", options: ["Yes", "No"] },
        },
      ],
    };
    const page = await open({ answers: feed });
    await explore(page, "answers");
    await page.waitForFunction(() => document.getElementById("xp")?.classList.contains("focus"));
    expect(await page.getAttribute("#xp .xpv [aria-checked=true]", "data-v")).toBe("focus");
    expect(await page.textContent("#xp .fn")).toBe("1 / 3");
    expect(await page.textContent("#xp .fq")).toBe("Graduation year");
    expect(await text(page, "#xp .fu button")).toEqual(["Context", "Relocate?"]);
    await page.keyboard.press("2");
    expect(await page.getAttribute("#xp .xf .qao[data-v='2028']", "aria-checked")).toBe("true");
    await page.keyboard.press("Enter");
    expect((await sent(page)).filter((m) => m.t === "feed-reply")).toEqual([
      { t: "feed-reply", source: "answers", id: "q/1", value: "2028" },
    ]);
    expect(await page.textContent("#xp .fn")).toBe("2 / 3");
    expect(await page.textContent("#xp .fq")).toBe("Context");
    await page.keyboard.press("j");
    expect(await page.textContent("#xp .fq")).toBe("Relocate?");
    await page.keyboard.press("k");
    expect(await page.textContent("#xp .fq")).toBe("Context");
    await page.fill("#xp .xf .qat", "From May 2027");
    await page.keyboard.press("Meta+Enter");
    expect((await sent(page)).filter((m) => m.t === "feed-reply").at(-1)).toMatchObject({
      id: "q/2",
      value: "From May 2027",
    });
    expect(await page.textContent("#xp .fq")).toBe("Relocate?");
    // Skip with one left: nowhere to go
    expect(await page.$eval("#xp .fk[data-a=skip]", (e) => (e as HTMLButtonElement).disabled)).toBe(
      true,
    );
    await page.click("#xp .xf .qao[data-v='Yes']");
    await page.click("#xp .xf .qan");
    expect(await page.textContent("#xp .fn")).toBe("3 answered");
    expect(await page.textContent("#xp .fdone")).toBe("Every question has an answer.");
    expect(await page.$eval("#xp .fu", (e) => (e as HTMLElement).hidden)).toBe(true);
    // done: Back walks into the answers, Next past the last returns to the done line
    await page.keyboard.press("k");
    expect(await page.textContent("#xp .fq")).toBe("Relocate?");
    expect(await page.textContent("#xp .xf .qaw")).toBe("Sent");
    await page.keyboard.press("k");
    expect(await page.textContent("#xp .fq")).toBe("Context");
    await page.keyboard.press("j");
    await page.keyboard.press("j");
    expect(await page.textContent("#xp .fdone")).toBe("Every question has an answer.");
    // List: kept for the feed over a reopen
    await page.click("#xp .xpv [data-v=list]");
    await page.waitForFunction(() => !document.getElementById("xp")?.classList.contains("focus"));
    expect(await page.evaluate(() => localStorage.getItem("hub.xpv.answers"))).toBe("list");
    await page.keyboard.press("Escape");
    await explore(page, "answers");
    expect(await page.getAttribute("#xp .xpv [aria-checked=true]", "data-v")).toBe("list");
    await page.close();
  });

  it("all held: one Held section, no numbers, no chips", async () => {
    const list = items(2).map((x) => ({
      ...x,
      state: "held",
      hold: { why: "Ashby board wait", until: null },
    }));
    const page = await open({ careers: careers({ items: list }) });
    await explore(page, "careers");
    expect(await text(page, "#xp .qsec:not([hidden]) .qgn")).toEqual(["Held"]);
    expect(await page.$$("#xp .qr[data-n]")).toHaveLength(0);
    expect(await page.$eval("#xp .qchips", (e) => (e as HTMLElement).hidden)).toBe(true);
    await page.close();
  });

  it("a grouped feed: sections by count, one chip per kind, a search across all", async () => {
    const page = await open({ "careers-mail": mail() });
    await explore(page, "careers-mail");
    const sh = "#xp";
    expect(await text(page, `${sh} .hd .sub`)).toEqual([
      expect.stringMatching(/^3 items, updated /),
    ]);
    expect(await page.$$(`${sh} .qy .cap`)).toHaveLength(0);
    expect(await text(page, `${sh} .qy .qyw`)).toEqual(["2 need you"]);
    expect(await text(page, `${sh} .qch`)).toEqual(["All 3", "Need you 2", "Rejections held 1"]);
    expect(await text(page, `${sh} .qch[aria-pressed=true]`)).toEqual(["All 3"]);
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
    // a chip shows one kind; again shows all
    await page.click(`${sh} .qch[data-g=rejection]`);
    expect(await heads()).toEqual(["Rejections held"]);
    await page.click(`${sh} .qch[data-g=rejection]`);
    expect(await heads()).toEqual(["Need you", "Rejections held"]);
    // search: words, details and kind names
    await page.fill("#qfilter", "codesignal");
    expect(await text(page, `${sh} .qsec:not([hidden]) .qt`)).toEqual(["Stripe"]);
    expect(await text(page, `${sh} .qsec:not([hidden]) .qshn`)).toEqual(["1 of 2"]);
    await page.fill("#qfilter", "rejections");
    expect(await text(page, `${sh} .qsec:not([hidden]) .qt`)).toEqual(["Jump Trading"]);
    await page.click(`${sh} .qch[data-g=needYou]`);
    expect(await text(page, `${sh} .none`)).toEqual(["No item in Need you matches “rejections”"]);
    await page.close();
  });

  it("a grouped feed with one kind: no chips", async () => {
    const page = await open({
      "careers-mail": mail({ items: [{ id: "m1", group: "needYou", title: "Stripe" }] }),
    });
    await explore(page, "careers-mail");
    expect(await text(page, "#xp .qsec .qgn")).toEqual(["Need you"]);
    expect(await page.$eval("#xp .qchips", (e) => (e as HTMLElement).hidden)).toBe(true);
    await page.close();
  });

  it("a feed with grouped and plain items: a Queue section, then one per count", async () => {
    const page = await open({
      careers: careers({ items: [...items(2), { id: "g1", group: "held", title: "Held Co" }] }),
    });
    await explore(page, "careers");
    expect(await text(page, "#xp .qsec .qgn")).toEqual(["Queue", "Held"]);
    expect(await text(page, "#xp .qch")).toEqual(["All 3", "Queue 2", "Held 1"]);
    await page.close();
  });

  it("the folder's feeds are a menu on the crumb: short names, one checked; a pick resets the search", async () => {
    const page = await open({ careers: careers({ topic: "careers" }), mail: mail() });
    await explore(page, "careers");
    expect(await text(page, "#xp .pf")).toEqual(["Careers"]);
    expect(await text(page, "#xpn")).toEqual(["Queue"]);
    // the tree drops the folder's word too; the tooltip keeps the full name
    expect(await text(page, `${feedRow("careers")} .qn`)).toEqual(["Queue"]);
    expect(await page.getAttribute(feedRow("careers"), "title")).toMatch(/^Careers queue/);
    await page.click("#xpc");
    expect(await menuOpen(page)).toBe(true);
    expect(await page.getAttribute("#xpc", "aria-expanded")).toBe("true");
    expect(await text(page, "#xpmenu .qn")).toEqual(["Mail", "Queue"]);
    expect(await text(page, "#xpmenu [aria-checked=true] .qn")).toEqual(["Queue"]);
    // focus starts on the open feed
    expect(await page.evaluate(() => (document.activeElement as HTMLElement)?.dataset.f)).toBe(
      "careers",
    );
    await page.keyboard.press("Escape");
    await page.fill("#qfilter", "Co 1");
    await pick(page, "mail");
    expect(await menuOpen(page)).toBe(false);
    expect(await text(page, "#xpn")).toEqual(["Mail"]);
    expect(await page.inputValue("#qfilter")).toBe("");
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
    expect(await page.getAttribute("#xpc", "aria-expanded")).toBe("false");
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
    const due = (k: string) => text(page, `#xp .qr[data-k="${k}"] .qx .due`);
    const soon = (k: string) =>
      page.$eval(`#xp .qr[data-k="${k}"] .qx .due`, (e) => e.classList.contains("soon"));
    expect(await due("gh:0")).toEqual(["Due Fri, Dec 4"]);
    expect(await soon("gh:0")).toBe(true);
    expect(await due("gh:1")).toEqual(["Overdue Dec 1"]);
    expect(await soon("gh:1")).toBe(true);
    expect(await due("gh:2")).toEqual(["Due Sun, Dec 20"]);
    expect(await soon("gh:2")).toBe(false);
    expect(await due("gh:3")).toEqual([]);
    expect(await due("gh:4")).toEqual([]);
    await page.click('#xp .qr[data-k="gh:0"] .qt');
    expect(await text(page, "#xp .xd .tg")).toEqual(["Greenhouse", "Tier A", "x"]);
    await page.click('#xp .qr[data-k="gh:1"] .qt');
    expect(await text(page, "#xp .xd .tg")).toEqual([]);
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
