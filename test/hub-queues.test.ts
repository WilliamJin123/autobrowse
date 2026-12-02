// hub.html Queues section (wren designs/2026-12-02-queue-feed.md §4; WA-1520): feeds by push, the next 5 jobs, the full queue in a sheet, stale by the page's own clock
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

async function open(feeds: Record<string, unknown>, rows: unknown[] = []): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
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

describe("hub page: Queues", () => {
  it("shows no section with no feed", async () => {
    const page = await open({});
    expect(await page.$("#list .q")).toBeNull();
    await page.close();
  });

  it("puts status lines first, then queues; merges changes and drops a null", async () => {
    const page = await open({ careers: careers(), host: host() });
    expect(await page.$$eval(".qf", (els) => els.map((e) => (e as HTMLElement).dataset.f))).toEqual(
      ["host", "careers"],
    );
    // the header capsule: a status line's state, a queue's size
    expect(await text(page, ".qf[data-f=host] .qhd .cap")).toEqual(["Paused"]);
    expect(await text(page, ".qf[data-f=careers] .qhd .cap")).toEqual(["8"]);
    expect(await text(page, ".qf[data-f=host] .qy")).toEqual(["Mac busy: load 38 (limit 20)"]);
    // counts: word, then number; zero drops; runs count too
    expect(await text(page, ".qf[data-f=careers] .qc dt")).toEqual(["Gated", "Held"]);
    expect(await text(page, ".qf[data-f=careers] .qc dd")).toEqual(["12", "4"]);
    expect(await text(page, ".qf[data-f=host] .qc dt")).toEqual(["CareersApply"]);
    expect(await text(page, ".qf[data-f=host] .qc dd")).toEqual(["3"]);
    // a change: only the changed feed comes; the other stays
    await send(page, {
      t: "feeds",
      feeds: { host: host({ status: { state: "running", why: null } }) },
    });
    await page.clock.runFor(1_000); // the state word swaps with a short fade
    expect(await text(page, ".qf[data-f=host] .qhd .cap")).toEqual(["Running"]);
    expect(await page.$eval(".qf[data-f=host] .qhd .cap", (e) => e.classList.contains("run"))).toBe(
      true,
    );
    expect(await text(page, ".qf[data-f=host] .qy")).toEqual([]);
    expect(await page.$$(".qf[data-f=careers]")).toHaveLength(1);
    // null: the file went
    await send(page, { t: "feeds", feeds: { careers: null } });
    expect(await page.$$(".qf")).toHaveLength(1);
    await send(page, { t: "feeds", feeds: { host: null } });
    expect(await page.$("#list .q")).toBeNull();
    await page.close();
  });

  it("names counts with the feed's labels, else the key", async () => {
    const page = await open({
      careers: careers({
        status: { gated: 9, sent: 40 },
        labels: { gated: "waiting for approval" },
      }),
    });
    expect(await text(page, ".qf[data-f=careers] .qc dt")).toEqual([
      "Waiting for approval",
      "Sent",
    ]);
    expect(await text(page, ".qf[data-f=careers] .qc dd")).toEqual(["9", "40"]);
    await page.close();
  });

  it("a paused host with no reason says so, muted", async () => {
    const page = await open({ host: host({ status: { state: "paused", why: null } }) });
    expect(await text(page, ".qf[data-f=host] .qhd .cap")).toEqual(["Paused"]);
    expect(await text(page, ".qf[data-f=host] .qy")).toEqual(["No reason given"]);
    expect(await page.$eval(".qf[data-f=host] .qy", (e) => e.classList.contains("mut"))).toBe(true);
    await page.close();
  });

  it("an unknown v or an unreadable file shows one line, no data", async () => {
    const page = await open({ careers: careers({ v: 2 }), bad: { error: "not JSON" } });
    expect(await text(page, ".qf[data-f=careers] .qy")).toEqual(["feed v2: update autobrowse"]);
    expect(await text(page, ".qf[data-f=careers] .qr")).toEqual([]);
    expect(await text(page, ".qf[data-f=careers] .qc dt")).toEqual([]);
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
    expect((await text(page, ".qf[data-f=host] .qst"))[0]).toMatch(/^Stale since \d\d:\d\d$/);
    await page.clock.runFor(60_000);
    expect(await page.$$(".qf.old")).toHaveLength(2);
    // a fresh write clears it
    await send(page, { t: "feeds", feeds: { host: host({ updatedAt: iso(T0 + 180_000) }) } });
    expect(
      await page.$$eval(".qf.old", (els) => els.map((e) => (e as HTMLElement).dataset.f)),
    ).toEqual(["careers"]);
    await page.close();
  });

  it("the sidebar shows the next 5 that can start: no held job, no job a run took", async () => {
    const list = items(9);
    list[1] = {
      ...list[1],
      state: "held",
      hold: { why: "Waiting for approval", until: null },
    } as never;
    const page = await open({ careers: careers({ items: list }) }, [
      row("s1", { job: { name: "CareersApply", ref: "gh:0" } }),
    ]);
    expect(
      await page.$$eval("#list .qr", (els) => els.map((e) => (e as HTMLElement).dataset.k)),
    ).toEqual(["gh:2", "gh:3", "gh:4", "gh:5", "gh:6"]);
    // numbered in start order, as a marker outside the row's text
    expect(
      await page.$$eval("#list .qr", (els) =>
        els.map((e) => getComputedStyle(e, "::before").content),
      ),
    ).toEqual(['"1."', '"2."', '"3."', '"4."', '"5."']);
    expect(await text(page, "#list .qr")).not.toContain(expect.stringMatching(/^1\./));
    expect(await text(page, "#list .qsub")).toEqual(["Next 5"]);
    expect(await text(page, "#list .qm")).toEqual(["View full queue"]);
    // the run ends: its job comes back while the feed still lists it
    await send(page, {
      t: "row",
      row: row("s1", { job: { name: "CareersApply", ref: "gh:0" }, ended: true }),
    });
    await page.clock.runFor(500);
    expect(
      (await page.$$eval("#list .qr", (els) => els.map((e) => (e as HTMLElement).dataset.k)))[0],
    ).toBe("gh:0");
    // renumbered: the job that came back is first
    expect(
      await page.$$eval("#list .qr:not(.gone)", (els) =>
        els.map((e) => (e as HTMLElement).dataset.n),
      ),
    ).toEqual(["1", "2", "3", "4", "5"]);
    await page.close();
  });

  it("a run that took a job names it: company · role · board, over the page title", async () => {
    const page = await open({}, [
      row("s1", { job: { name: "CareersApply", ref: "gh:3" } }),
      row("s2", { job: { name: "CareersApply", ref: "gone:1" } }),
    ]);
    const title = (id: string) => text(page, `#list .row[data-k="${id}"] .title`);
    // no feed yet: the page title
    expect(await title("s1")).toEqual(["s1 apply"]);
    // the feed comes: the job's words; an id no feed lists keeps the page title
    await send(page, { t: "feeds", feeds: { careers: careers() } });
    expect(await title("s1")).toEqual(["Co 3 · Intern · Greenhouse"]);
    expect(await title("s2")).toEqual(["s2 apply"]);
    await page.close();
  });

  it("all held: says no job can start", async () => {
    const list = items(2).map((x) => ({
      ...x,
      state: "held",
      hold: { why: "Ashby board wait", until: null },
    }));
    const page = await open({ careers: careers({ items: list }) });
    expect(await text(page, "#list .qsub")).toEqual(["No job can start now"]);
    expect(await page.$$("#list .qr")).toHaveLength(0);
    expect(await text(page, "#list .qm")).toEqual(["View full queue"]);
    await page.close();
  });

  it("View full queue: a sheet with every job, its hold and countdown, a filter, Esc to close", async () => {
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
    const page = await open({ careers: careers({ items: list }) }, [
      row("s1", { job: { name: "CareersApply", ref: "gh:2" } }),
    ]);
    expect(await page.$eval("#qsheet", (e) => e.classList.contains("on"))).toBe(false);
    await page.click("#list .qm");
    expect(await page.$eval("#qsheet", (e) => e.classList.contains("on"))).toBe(true);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("qfilter");
    expect(await text(page, "#qsheetn")).toEqual(["Careers queue"]);
    expect((await text(page, "#qsheet .hd .sub"))[0]).toMatch(/^724 jobs, updated /);
    expect(await page.$$("#qsheet .qr")).toHaveLength(724);
    expect(await text(page, "#qsheet .qr .qh")).toEqual([
      expect.stringMatching(/^Ashby board wait, /),
      "Waiting for approval",
    ]);
    expect(await text(page, "#qsheet .qr[data-k='gh:2'] .cap")).toEqual(["Running"]);
    const first = (await text(page, "#qsheet .qr .cd"))[0];
    await page.clock.runFor(61_000);
    expect((await text(page, "#qsheet .qr .cd"))[0]).not.toBe(first);
    // the filter: title, role, reason
    await page.fill("#qfilter", "Co 72");
    expect(
      await page.$$eval("#qsheet .qr", (els) => els.map((e) => (e as HTMLElement).dataset.k)),
    ).toEqual(["gh:72", "gh:720", "gh:721", "gh:722", "gh:723"]);
    // a filter keeps each job's place in the whole queue; the column fits 3 digits
    expect(
      await page.$$eval("#qsheet .qr", (els) => els.map((e) => (e as HTMLElement).dataset.n)),
    ).toEqual(["73", "721", "722", "723", "724"]);
    expect(
      await page.$eval("#qsheet .qi", (e) => (e as HTMLElement).style.getPropertyValue("--nw")),
    ).toBe("3ch");
    await page.fill("#qfilter", "approval");
    expect(
      await page.$$eval("#qsheet .qr", (els) => els.map((e) => (e as HTMLElement).dataset.k)),
    ).toEqual(["gh:1"]);
    await page.fill("#qfilter", "zzz");
    expect(await text(page, "#qsheet .none")).toEqual(["No job matches “zzz”"]);
    // Esc: shut, focus back on the button that opened it
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    expect(await page.$eval("#qsheet", (e) => e.classList.contains("on"))).toBe(false);
    expect(await page.evaluate(() => document.activeElement?.classList.contains("qm"))).toBe(true);
    // the sidebar keeps its 5
    expect(await page.$$("#list .qr")).toHaveLength(5);
    await page.close();
  });

  it("a job with a link opens it; a job without one is not a button", async () => {
    const list = items(2);
    list[0] = { ...list[0], url: "https://boards.greenhouse.io/x/jobs/1" } as never;
    list[1] = { ...list[1], url: "javascript:alert(1)" } as never;
    const page = await open({ careers: careers({ items: list }) });
    expect(
      await page.$$eval("#list .qr", (els) => els.map((e) => e.classList.contains("go"))),
    ).toEqual([true, false]);
    await page.click("#list .qr[data-k='gh:0']");
    await page.click("#list .qr[data-k='gh:1']");
    expect((await sent(page)).filter((m) => m.t === "open-url")).toEqual([
      { t: "open-url", url: "https://boards.greenhouse.io/x/jobs/1" },
    ]);
    await page.close();
  });

  it("each feed folds on its own and stays folded", async () => {
    const page = await open({ host: host(), careers: careers() });
    await page.click(".qf[data-f=careers] .qhd");
    expect(
      await page.$eval(".qf[data-f=careers] .qhd", (e) => e.getAttribute("aria-expanded")),
    ).toBe("false");
    expect(await page.$eval(".qf[data-f=careers] .qbw", (e) => e.classList.contains("shut"))).toBe(
      true,
    );
    expect(await page.$eval(".qf[data-f=host] .qbw", (e) => e.classList.contains("shut"))).toBe(
      false,
    );
    expect(await page.evaluate(() => localStorage.getItem("hub.qfold"))).toBe('{"careers":true}');
    await page.click(".qf[data-f=careers] .qhd");
    expect(await page.$eval(".qf[data-f=careers] .qbw", (e) => e.classList.contains("shut"))).toBe(
      false,
    );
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
    expect(await page.$$("#list .qr")).toHaveLength(5);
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
    expect(await page.$$("#list .qr")).toHaveLength(5);
    await page.close();
  });

  it("an empty queue says so", async () => {
    const page = await open({ careers: careers({ items: [], status: {} }) });
    expect(await text(page, ".qf[data-f=careers] .qsub")).toEqual(["The queue is empty"]);
    expect(await text(page, "#list .qm")).toEqual([]);
    await page.close();
  });
});
