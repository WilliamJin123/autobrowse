// hub.html Queues section (wren designs/2026-12-02-queue-feed.md §4): feeds by push, stale by the page's own clock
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

async function open(feeds: Record<string, unknown>): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await page.clock.install({ time: T0 });
  await page.addInitScript(() => {
    (window as unknown as { webkit: unknown }).webkit = {
      messageHandlers: { ipc: { postMessage: () => {} } },
    };
  });
  await page.goto(HUB);
  await send(page, { t: "all", visible: true, prefs: { hubMotion: false }, rows: [], feeds });
  return page;
}
const send = (page: Page, m: unknown) =>
  page.evaluate((x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x), m);
const text = (page: Page, sel: string) =>
  page.$$eval(sel, (els) =>
    els.filter((e) => !(e as HTMLElement).closest("[hidden]")).map((e) => e.textContent?.trim()),
  );

describe("hub page: Queues", () => {
  it("shows no section with no feed", async () => {
    const page = await open({});
    expect(await page.$(".q")).toBeNull();
    await page.close();
  });

  it("puts status lines first, then queues; merges changes and drops a null", async () => {
    const page = await open({ careers: careers(), host: host() });
    expect(await page.$$eval(".qf", (els) => els.map((e) => (e as HTMLElement).dataset.f))).toEqual(
      ["host", "careers"],
    );
    expect(await text(page, ".qf[data-f=host] .qw")).toEqual(["Paused"]);
    expect(await text(page, ".qf[data-f=host] .qy")).toEqual(["Mac busy: load 38 (limit 20)"]);
    // zero counts drop; runs count too
    expect(await text(page, ".qf[data-f=careers] .qc span")).toEqual(["12 gated", "4 held"]);
    expect(await text(page, ".qf[data-f=host] .qc span")).toEqual(["3 CareersApply"]);
    // a change: only the changed feed comes; the other stays
    await send(page, {
      t: "feeds",
      feeds: { host: host({ status: { state: "running", why: null } }) },
    });
    await page.clock.runFor(1_000); // the state word swaps with a short fade
    expect(await text(page, ".qf[data-f=host] .qw")).toEqual(["Running"]);
    expect(await text(page, ".qf[data-f=host] .qy")).toEqual([]);
    expect(await page.$$(".qf[data-f=careers]")).toHaveLength(1);
    // null: the file went
    await send(page, { t: "feeds", feeds: { careers: null } });
    expect(await page.$$(".qf")).toHaveLength(1);
    await send(page, { t: "feeds", feeds: { host: null } });
    expect(await page.$(".q")).toBeNull();
    await page.close();
  });

  it("a paused host with no reason says so, muted", async () => {
    const page = await open({ host: host({ status: { state: "paused", why: null } }) });
    expect(await text(page, ".qf[data-f=host] .qw")).toEqual(["Paused"]);
    expect(await text(page, ".qf[data-f=host] .qy")).toEqual(["No reason given"]);
    expect(await page.$eval(".qf[data-f=host] .qy", (e) => e.classList.contains("mut"))).toBe(true);
    await page.close();
  });

  it("an unknown v or an unreadable file shows one line, no data", async () => {
    const page = await open({ careers: careers({ v: 2 }), bad: { error: "not JSON" } });
    expect(await text(page, ".qf[data-f=careers] .qy")).toEqual(["feed v2: update autobrowse"]);
    expect(await text(page, ".qf[data-f=careers] .qr")).toEqual([]);
    expect(await text(page, ".qf[data-f=careers] .qc span")).toEqual([]);
    expect(await text(page, ".qf[data-f=bad] .qy")).toEqual(["Unreadable feed file (not JSON)"]);
    await page.close();
  });

  it("goes stale past 3 × everySec on its own clock, with no new message", async () => {
    const page = await open({ host: host(), careers: careers() });
    expect(await page.$$(".qf.old")).toHaveLength(0);
    // host: 90 s; careers: 180 s. The page checks once a minute.
    await page.clock.runFor(120_000);
    expect(
      await page.$$eval(".qf.old", (els) => els.map((e) => (e as HTMLElement).dataset.f)),
    ).toEqual(["host"]);
    expect((await text(page, ".qf[data-f=host] .qst"))[0]).toMatch(/^stale since \d\d:\d\d$/);
    await page.clock.runFor(60_000);
    expect(await page.$$(".qf.old")).toHaveLength(2);
    // a fresh write clears it
    await send(page, { t: "feeds", feeds: { host: host({ updatedAt: iso(T0 + 180_000) }) } });
    expect(
      await page.$$eval(".qf.old", (els) => els.map((e) => (e as HTMLElement).dataset.f)),
    ).toEqual(["careers"]);
    await page.close();
  });

  it("counts down to hold.until each second; until null shows no countdown", async () => {
    const list = items(3);
    list[0] = {
      ...list[0],
      state: "held",
      hold: { why: "Ashby board wait", until: iso(T0 + 125_000) },
    } as never;
    list[1] = { ...list[1], state: "held", hold: { why: "waits for Go", until: null } } as never;
    const page = await open({ careers: careers({ items: list }) });
    expect(await text(page, ".qr .qh")).toEqual([
      expect.stringMatching(/^Ashby board wait, /),
      "waits for Go",
    ]);
    const first = (await text(page, ".qr .cd"))[0];
    await page.clock.runFor(61_000);
    expect((await text(page, ".qr .cd"))[0]).not.toBe(first);
    await page.close();
  });

  it("shows the next 5; Show all builds the rest only on expand and keeps row nodes", async () => {
    const page = await open({ careers: careers({ items: items(724) }) });
    expect(await page.$$(".qr")).toHaveLength(5);
    expect(await text(page, ".qm")).toEqual(["Show all (724)"]);
    const keep = await page.$(".qr[data-k='gh:0']");
    await page.click(".qm");
    expect(await page.$$(".qr")).toHaveLength(724);
    expect(await page.$eval(".qi", (e) => e.classList.contains("qall"))).toBe(true);
    expect(await text(page, ".qm")).toEqual(["Show first 5"]);
    // the same node: rows are keyed, never rebuilt
    expect(await keep?.evaluate((e) => e.isConnected)).toBe(true);
    await page.click(".qm");
    expect(await page.$$(".qr")).toHaveLength(5);
    await page.close();
  });

  it("queue rows are not session rows: no .row class, out of the arrow-key order", async () => {
    const page = await open({ host: host(), careers: careers() });
    expect(await page.$$(".q .row")).toHaveLength(0);
    expect(await page.$$("#list .row")).toHaveLength(0);
    await page.close();
  });

  it("sessions that join and leave after the feeds keep the section last, open and out of the keys", async () => {
    const page = await open({ host: host(), careers: careers({ items: items(40) }) });
    await page.click(".qf[data-f=careers] .qm");
    const q = await page.$("#list > .q");
    const row = (id: string) => ({
      id,
      site: `${id}.example`,
      kind: "flow",
      since: T0 - 60_000,
      state: { title: `${id} apply`, agent: true },
      lazy: false,
      pausable: true,
      url: `about:blank#${id}`,
    });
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
    expect(await page.$$(".qr")).toHaveLength(40);
    // arrows walk the session rows only
    await page.focus("#list > .row");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    expect(await page.evaluate(() => document.activeElement?.classList.contains("row"))).toBe(true);
    // a row update and a leave: still last, the same node, still open
    await send(page, { t: "row", row: { ...row("s1"), state: { title: "step 2", agent: true } } });
    await send(page, { t: "gone", id: "s2" });
    await page.clock.runFor(2_000);
    expect(await lastIsQ()).toBe(true);
    expect(await page.$("#list > .q")).not.toBeNull();
    expect(await q?.evaluate((e) => e.isConnected)).toBe(true);
    expect(await page.$$(".qr")).toHaveLength(40);
    await page.close();
  });

  it("an empty queue says so", async () => {
    const page = await open({ careers: careers({ items: [], status: {} }) });
    expect(await text(page, ".qf[data-f=careers] .qsub")).toEqual(["The queue is empty"]);
    expect(await text(page, ".qm")).toEqual([]);
    await page.close();
  });
});
