import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { afterEach, describe, expect, it } from "vitest";
import {
  type HubAdd,
  hubJobOf,
  joinHub,
  openHub,
  renewStale,
  resetRenew,
} from "../src/browser/live-hub.js";
import { buildAbove, type HostEvent } from "../src/explore/overlay-host.js";
import { clearStale, fakeHub, until } from "./hub-fixture.js";

const ADD: HubAdd = { id: "s1", site: "example", kind: "explore", lazy: false, pausable: true };

describe("buildAbove", () => {
  it("ranks a build: none < an npm version < a checkout; never two ways", () => {
    expect(buildAbove("b v0.8.19", "a")).toBe(true);
    expect(buildAbove("a", "b v0.8.19")).toBe(false);
    expect(buildAbove("b v0.8.19", "a v0.8.18")).toBe(true);
    expect(buildAbove("b v0.10.0", "a v0.9.9")).toBe(true);
    expect(buildAbove("a v0.8.18", "b v0.8.19")).toBe(false);
    // the same version: neither replaces the other
    expect(buildAbove("b v0.8.19", "a v0.8.19")).toBe(false);
    expect(buildAbove("a v0.8.19", "b v0.8.19")).toBe(false);
    expect(buildAbove("d dev.200", "a v9.0.0")).toBe(true);
    expect(buildAbove("a v9.0.0", "d dev.200")).toBe(false);
    expect(buildAbove("d dev.200", "c dev.100")).toBe(true);
    expect(buildAbove("c dev.100", "d dev.200")).toBe(false);
  });
});

describe("hubJobOf", () => {
  it("names a runner job with its schedule; a launchd label or a shell is none", () => {
    expect(
      hubJobOf({
        AUTOBROWSE_JOB: "job:search-console-weekly/01JD",
        WREN_JOB_EVERY: "Mon 09:00",
        WREN_JOB_NEXT: "2026-11-30T15:15:00.000Z",
      }),
    ).toEqual({
      name: "search-console-weekly",
      every: "Mon 09:00",
      next: "2026-11-30T15:15:00.000Z",
    });
    // a run by hand: no schedule; a bad time drops
    expect(hubJobOf({ AUTOBROWSE_JOB: "job:capture/9", WREN_JOB_NEXT: "soon" })).toEqual({
      name: "capture",
    });
    // the host agent's names win over command-run's
    expect(
      hubJobOf({ AUTOBROWSE_JOB: "job:capture/9", JOB_EVERY: "every 5m", WREN_JOB_EVERY: "old" }),
    ).toEqual({ name: "capture", every: "every 5m" });
    // a queue item's key rides along (careers apply-one: the feed item id)
    expect(
      hubJobOf({ AUTOBROWSE_JOB: "job:CareersApply/7", JOB_REF: " greenhouse:8052083 " }),
    ).toEqual({
      name: "CareersApply",
      ref: "greenhouse:8052083",
    });
    expect(hubJobOf({ XPC_SERVICE_NAME: "com.wren.internships" })).toBeNull();
    expect(hubJobOf({})).toBeNull();
  });
});

describe("hub page: the run's type", () => {
  it("names each run's type in the row tooltip; the step line shows the step or the repair goal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "abh-"));
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const base = { url: "", since: Date.now() - 5_000, state: { title: "t" } };
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      await send({
        t: "all",
        visible: true,
        rows: [
          { ...base, id: "a", site: "a.test", kind: "explore" },
          {
            ...base,
            id: "b",
            site: "b.test",
            kind: "flow",
            state: {
              title: "t",
              flow: { name: "x/post", type: "flow", step: 2, of: 5, at: "send", label: "Figma" },
            },
          },
          {
            ...base,
            id: "c",
            site: "c.test",
            kind: "workflow",
            state: { title: "t", flow: { name: "x/post", type: "workflow", step: 1, of: 3 } },
          },
        ],
      });
      const read = () =>
        page.evaluate(() =>
          Object.fromEntries(
            [...document.querySelectorAll<HTMLElement>("[data-id]")].map((el) => [
              el.dataset.id,
              {
                // the kind closes the state line; the step is the last line (v3 slice 2)
                k: (el.title.split("\n").at(-2) ?? "").split(" · ").at(-1) ?? "",
                step: el.querySelector(".step")?.textContent ?? "",
              },
            ]),
          ),
        );
      await expect.poll(read).toEqual({
        a: { k: "Explore agent", step: "Starting" },
        b: { k: "Hand-written flow", step: "Step 2 of 5 · send" },
        c: { k: "Compiled workflow", step: "Step 1 of 3" },
      });
      // a repair takes over: the word and the line ease to the agent's step
      await send({
        t: "row",
        row: {
          ...base,
          id: "c",
          site: "c.test",
          kind: "workflow",
          state: { title: "t", flow: { name: "x/post", type: "repair", at: "pay" } },
        },
      });
      await expect
        .poll(async () => (await read()).c)
        .toEqual({ k: "Agent repair step", step: "pay" });
    } finally {
      await browser.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("hub page: a run's speed (WA-1503)", () => {
  it("the row's speed button opens a panel: presets, − +, a 0.25× slider; the ⋯ menu sets all runs; the app's word wins (WA-1554)", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.addInitScript(() => {
        const w = window as unknown as { sent: unknown[]; webkit: unknown };
        w.sent = [];
        w.webkit = {
          messageHandlers: { ipc: { postMessage: (m: string) => w.sent.push(JSON.parse(m)) } },
        };
      });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      const sent = (t: string) =>
        page.evaluate(
          (t) => (window as unknown as { sent: { t: string }[] }).sent.filter((m) => m.t === t),
          t,
        );
      const row = (id: string, pace?: number) => ({
        ...ADD,
        id,
        site: `${id}.test`,
        url: `about:blank#${id}`,
        since: Date.now() - 5_000,
        state: { title: id, agent: true, ...(pace ? { pace } : {}) },
      });
      await send({ t: "all", visible: true, rows: [row("a"), row("b")] });
      const sp = (id: string) => page.locator(`.row[data-id="${id}"] .rb.sp`);
      await expect.poll(() => sp("a").textContent()).toBe("1×");
      expect(await sp("a").getAttribute("class")).toContain("base");
      // the row's button opens its speed panel (WA-1554): value, − slider +, presets
      await page.hover(`.row[data-id="a"]`);
      await sp("a").click();
      const pn = page.locator("#menu .spd");
      await expect.poll(() => pn.isVisible()).toBe(true);
      // the popover's toggle event is async: focus and aria-expanded follow it
      await expect.poll(() => sp("a").getAttribute("aria-expanded")).toBe("true");
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.matches("#menu .spd input")))
        .toBe(true);
      expect(await pn.locator("output").textContent()).toBe("1×");
      expect(await pn.locator('[role=radio][aria-checked="true"]').textContent()).toBe("1×");
      // a preset: sent at once, the panel stays
      await pn.locator('[data-a="sp:2"]').click();
      expect((await sent("pace")).at(-1)).toEqual({ t: "pace", id: "a", k: 2 });
      await expect.poll(() => sp("a").textContent()).toBe("2×");
      expect(await sp("a").getAttribute("class")).not.toContain("base");
      await expect.poll(() => pn.isVisible()).toBe(true);
      // + steps 0.25: a custom speed checks no preset
      await page.locator('#menu [data-a="sp:+"]').click();
      expect((await sent("pace")).at(-1)).toEqual({ t: "pace", id: "a", k: 2.25 });
      await expect.poll(() => page.locator("#menu .spd output").textContent()).toBe("2.25×");
      expect(await page.locator('#menu .spd [role=radio][aria-checked="true"]').count()).toBe(0);
      // arrow keys on the slider: one step each, after a short glide
      await page.locator("#menu .spd input").focus();
      await page.keyboard.press("ArrowLeft");
      await expect
        .poll(async () => (await sent("pace")).at(-1))
        .toEqual({ t: "pace", id: "a", k: 2 });
      // the low end: 0.25×, and − says it is off
      await page.locator('#menu [data-a="sp:0.5"]').click();
      await page.locator('#menu [data-a="sp:-"]').click();
      expect((await sent("pace")).at(-1)).toEqual({ t: "pace", id: "a", k: 0.25 });
      expect(await page.locator('#menu [data-a="sp:-"]').getAttribute("aria-disabled")).toBe(
        "true",
      );
      await expect.poll(() => sp("a").textContent()).toBe("0.25×");
      // 1× sends null: the base pace
      await page.locator('#menu [data-a="sp:1"]').click();
      expect((await sent("pace")).at(-1)).toEqual({ t: "pace", id: "a", k: null });
      await page.keyboard.press("Escape");
      await expect.poll(() => pn.isVisible()).toBe(false);
      // the run's own state wins; a caller's 1.3 shows as its step
      await send({ t: "row", row: row("b", 1.3) });
      await expect.poll(() => sp("b").textContent()).toBe("1.25×");
      // a headless run (lazy, not pausable) has hands too: speed beside Watch
      await send({ t: "row", row: { ...row("h"), lazy: true, pausable: false, url: "" } });
      await expect.poll(() => sp("h").textContent()).toBe("1×");
      expect(await page.locator('.row[data-id="h"] [data-a=watch]').count()).toBe(1);
      // the ⋯ menu: Speed, all runs, the same control; a pick keeps the menu open
      await page.click("#more");
      const all = page.locator('#menu .spd[data-scope="all"]');
      // run b is at 1.25×, the rest at 1×: the section says Mixed and checks no preset
      expect(await all.locator("output").textContent()).toBe("Mixed");
      expect(await all.locator('[role=radio][aria-checked="true"]').count()).toBe(0);
      await all.locator('[data-a="sp:4"]').click();
      expect((await sent("pace-all")).at(-1)).toEqual({ t: "pace-all", k: 4 });
      await expect.poll(() => all.isVisible()).toBe(true);
      await expect.poll(() => sp("a").textContent()).toBe("4×");
      await expect.poll(() => sp("b").textContent()).toBe("4×");
      await expect.poll(() => sp("h").textContent()).toBe("4×");
      await page.keyboard.press("Escape");
      // the app says all runs went back
      await send({ t: "pace", k: null });
      await page.click("#more");
      expect(await all.locator('[role=radio][aria-checked="true"]').textContent()).toBe("1×");
      await expect.poll(() => sp("b").textContent()).toBe("1×");
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: Update (WA-1546)", () => {
  it("hidden until the app offers a newer build; a click asks to relaunch; a failure gives the button back", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.addInitScript(() => {
        const w = window as unknown as { sent: unknown[]; webkit: unknown };
        w.sent = [];
        w.webkit = {
          messageHandlers: { ipc: { postMessage: (m: string) => w.sent.push(JSON.parse(m)) } },
        };
      });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      const sent = () =>
        page.evaluate(() =>
          (window as unknown as { sent: { t: string }[] }).sent.filter((m) => m.t === "relaunch"),
        );
      const btn = page.locator("#update");
      await send({ t: "all", visible: true, rows: [], update: null });
      expect(await btn.isVisible()).toBe(false);
      // the bar's other controls hold their place when it shows
      const seg = await page.locator("#seg").boundingBox();
      await send({ t: "update", build: "abc dev.2" });
      await expect.poll(() => btn.isVisible()).toBe(true);
      expect(await page.locator("#seg").boundingBox()).toEqual(seg);
      // right of the sidebar button
      const side = await page.locator("#sidebtn").boundingBox();
      const up = await btn.boundingBox();
      expect(up && side && up.x > side.x + side.width - 1 && up.x < side.x + side.width + 12).toBe(
        true,
      );
      await btn.click();
      expect(await sent()).toEqual([{ t: "relaunch" }]);
      expect(await btn.textContent()).toBe("Updating…");
      expect(await btn.isDisabled()).toBe(true);
      await send({ t: "update-failed", error: "no exe" });
      expect(await btn.textContent()).toBe("Update");
      expect(await btn.getAttribute("title")).toContain("no exe");
      // a new app binary: the button says it restarts, and keeps that word after a failure
      await send({ t: "update", build: "abc dev.3", restart: true });
      expect(await btn.textContent()).toBe("Restart to update");
      expect(await btn.getAttribute("title")).toContain("closes and opens again");
      await btn.click();
      expect(await btn.textContent()).toBe("Updating…");
      await send({ t: "update-failed", error: "no exe" });
      expect(await btn.textContent()).toBe("Restart to update");
      // a page load after the offer: `all` carries it
      await page.reload();
      await send({ t: "all", visible: true, rows: [], update: "abc dev.2" });
      await expect.poll(() => btn.isVisible()).toBe(true);
      expect(await btn.textContent()).toBe("Update");
      await page.reload();
      await send({ t: "all", visible: true, rows: [], update: "abc dev.3", updateRestart: true });
      await expect.poll(() => btn.textContent()).toBe("Restart to update");
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: runs open by themselves", () => {
  it("watches lazy runs into free panes, on screen or not; never takes the current pane or focus", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.addInitScript(() => {
        localStorage.setItem("hub.layout", "grid");
        const w = window as unknown as { sent: unknown[]; webkit: unknown };
        w.sent = [];
        w.webkit = {
          messageHandlers: { ipc: { postMessage: (m: string) => w.sent.push(JSON.parse(m)) } },
        };
      });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const base = { since: Date.now() - 5_000, state: { title: "t" }, kind: "flow" };
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      const watched = () =>
        page.evaluate(() =>
          (window as unknown as { sent: { t: string; id?: string }[] }).sent
            .filter((m) => m.t === "watch")
            .map((m) => m.id),
        );
      const lazy = (id: string, url = "") => ({ ...base, id, site: `${id}.test`, lazy: true, url });
      const x = { ...base, id: "x", site: "x.test", lazy: false, url: "about:blank#x" };
      // off screen too (frames stay off until it shows): one watch per free pane, in row order
      await send({
        t: "all",
        visible: false,
        prefs: { hubMaxPanes: 2 },
        rows: [x, lazy("a"), lazy("b")],
      });
      await expect.poll(watched).toEqual(["a"]);
      await send({ t: "visible", on: true });
      // the run comes up: it takes the free pane, not the current one, and not focus
      await send({ t: "row", row: lazy("a", "about:blank#a") });
      const panes = () =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>(".pane:not(.off)")].map((el) => ({
            nm: el.querySelector(".nm")?.textContent,
            cur: el.classList.contains("cur"),
          })),
        );
      await expect.poll(panes).toEqual([
        { nm: "x.test", cur: true },
        { nm: "a.test", cur: false },
      ]);
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("IFRAME");
      // no pane free: b stays a Not watched row
      expect(await watched()).toEqual(["a"]);
      // a pane frees up: b opens
      await send({ t: "gone", id: "x" });
      await expect.poll(watched, { timeout: 8_000 }).toEqual(["a", "b"]);
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: Focus main and strip (WA-1535)", () => {
  it("a row click or a strip press makes a run main; main stays put until the next pick or until it leaves", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.addInitScript(() => {
        localStorage.setItem("hub.layout", "focus");
        const w = window as unknown as { sent: unknown[]; webkit: unknown };
        w.sent = [];
        w.webkit = {
          messageHandlers: { ipc: { postMessage: (m: string) => w.sent.push(JSON.parse(m)) } },
        };
      });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const base = { since: Date.now() - 5_000, state: { title: "t" }, kind: "flow" };
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      const run = (id: string) => ({
        ...base,
        id,
        site: `${id}.test`,
        lazy: false,
        url: `about:blank#${id}`,
      });
      // main: the one pane out of the strip; strip: the rest, left to right
      const look = () =>
        page.evaluate(() => {
          const on = [...document.querySelectorAll<HTMLElement>(".pane:not(.off)")];
          const nm = (el: HTMLElement) => el.querySelector(".nm")?.textContent;
          const main = on.filter((el) => !el.classList.contains("strip"));
          const strip = on
            .filter((el) => el.classList.contains("strip"))
            .sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x);
          const m = main[0]?.getBoundingClientRect();
          return {
            main: main.map(nm),
            strip: strip.map(nm),
            // the strip sits under main, each tile shorter than main
            below: strip.every((el) => m && el.getBoundingClientRect().y >= m.bottom),
          };
        });
      const row = (id: string) =>
        page.locator(".row", { has: page.locator(".site", { hasText: `${id}.test` }) });
      const tile = (id: string) =>
        page.locator(".pane.strip:not(.off)", {
          has: page.locator(".nm", { hasText: `${id}.test` }),
        });
      await send({
        t: "all",
        visible: true,
        prefs: { hubAutoOpen: false, hubMotion: false },
        rows: [run("a"), run("b"), run("c")],
      });
      await expect
        .poll(look)
        .toEqual({ main: ["a.test"], strip: ["b.test", "c.test"], below: true });
      // which pane docks the terminal (`main` to its viewer): Focus main only; Grid none; max the one shown
      const docks = () =>
        page.evaluate(
          "cells.filter((k) => embedOf(k).main).map((k) => rows.get(idOf(k)).site)",
        ) as Promise<string[]>;
      expect(await docks()).toEqual(["a.test"]);
      await page.evaluate("setLayout('grid')");
      expect(await docks()).toEqual([]);
      await page.evaluate("toggleMax()");
      expect((await docks()).length).toBe(1);
      await page.evaluate("toggleMax(); setLayout('focus')");
      expect(await docks()).toEqual(["a.test"]);
      // a row click: that run is main; the old main joins the strip
      await row("c").click();
      await expect.poll(look).toMatchObject({ main: ["c.test"] });
      expect((await look()).strip.sort()).toEqual(["a.test", "b.test"]);
      // a press on a strip tile (its page never takes it)
      await tile("b").click();
      await expect.poll(look).toMatchObject({ main: ["b.test"] });
      // a new run joins the strip; main never jumps
      await send({ t: "row", row: run("d") });
      await expect.poll(async () => (await look()).strip.length).toBe(3);
      expect((await look()).main).toEqual(["b.test"]);
      await send({ t: "row", row: { ...run("a"), state: { title: "new step" } } });
      await page.waitForTimeout(200);
      expect((await look()).main).toEqual(["b.test"]);
      // main leaves (its pane shows "ended" for 3 s): a strip run takes its place
      await send({ t: "gone", id: "b" });
      await expect
        .poll(
          async () => {
            const l = await look();
            return { main: l.main.length, all: [...l.main, ...l.strip].sort() };
          },
          { timeout: 8_000 },
        )
        .toEqual({ main: 1, all: ["a.test", "c.test", "d.test"] });
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: pane ring and picks (WA-1513)", () => {
  it("a click on the worker rings no pane; ⇧-click on bars picks panes; Focus makes the front pane main", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const base = { since: Date.now() - 5_000, state: { title: "t" }, kind: "flow", lazy: false };
      const run = (id: string) => ({ ...base, id, site: `${id}.test`, url: `about:blank#${id}` });
      await page.evaluate(
        (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
        {
          t: "all",
          visible: true,
          prefs: { hubLayout: "grid", hubMotion: false },
          rows: [run("a"), run("b"), run("c")],
        },
      );
      const ringed = () =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>(".pane.cur:not(.off) .nm")]
            .map((el) => el.textContent)
            .sort(),
        );
      const bar = (id: string) =>
        page
          .locator(".pane:not(.off)", { has: page.locator(".nm", { hasText: `${id}.test` }) })
          .locator(".ph .phs");
      // grid: the viewer draws the tab strip; the hub's bar is its buttons' strip, clicked off its buttons
      const hit = { position: { x: 3, y: 4 } };
      await expect.poll(ringed).toHaveLength(1);
      // the worker: a gap at the stage's left edge
      const worker = async () => {
        const r = await page.locator("#stage").boundingBox();
        if (!r) throw new Error("no stage");
        await page.mouse.click(r.x + 4, r.y + r.height / 2);
      };
      await worker();
      await expect.poll(ringed).toEqual([]);
      await bar("a").click(hit);
      await expect.poll(ringed).toEqual(["a.test"]);
      await bar("c").click({ ...hit, modifiers: ["Shift"] });
      await expect.poll(ringed).toEqual(["a.test", "c.test"]);
      await bar("a").click({ ...hit, modifiers: ["Shift"] });
      await expect.poll(ringed).toEqual(["c.test"]);
      await bar("b").click({ ...hit, modifiers: ["Shift"] });
      await expect.poll(ringed).toEqual(["b.test", "c.test"]);
      // Focus: the pane in front is main; every run stays, the rest in the strip
      await bar("a").click(hit);
      await page.click("#seg [data-l=focus]");
      await expect
        .poll(() =>
          page.evaluate(() =>
            [...document.querySelectorAll<HTMLElement>(".pane:not(.off)")].map((el) => [
              el.querySelector(".nm")?.textContent,
              el.classList.contains("strip"),
            ]),
          ),
        )
        .toEqual([
          ["a.test", false],
          ["b.test", true],
          ["c.test", true],
        ]);
      // no Split button left: Focus and Grid
      expect(
        await page
          .locator("#seg button")
          .evaluateAll((b) => b.map((x) => (x as HTMLElement).dataset.l)),
      ).toEqual(["focus", "grid"]);
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: a run that answers late", () => {
  it("is asked once; its ask frees the pane after 20 s; a late answer is placed; a rejoin is asked again", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.clock.install();
      await page.addInitScript(() => {
        localStorage.setItem("hub.layout", "grid");
        const w = window as unknown as { sent: unknown[]; webkit: unknown };
        w.sent = [];
        w.webkit = {
          messageHandlers: { ipc: { postMessage: (m: string) => w.sent.push(JSON.parse(m)) } },
        };
      });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      const watched = () =>
        page.evaluate(() =>
          (window as unknown as { sent: { t: string; id?: string }[] }).sent
            .filter((m) => m.t === "watch")
            .map((m) => m.id),
        );
      const base = { kind: "run", since: Date.now(), state: {} };
      const lazy = (id: string, url = "") => ({ ...base, id, site: `${id}.test`, lazy: true, url });
      const x = { ...base, id: "x", site: "x.test", lazy: false, url: "about:blank#x" };
      // two panes: x has one, a is asked for the other; b waits
      await send({
        t: "all",
        visible: true,
        prefs: { hubMaxPanes: 2 },
        rows: [x, lazy("a"), lazy("b")],
      });
      expect(await watched()).toEqual(["a"]);
      // a is slow (a busy page): after 20 s its ask stops holding the pane, and b is asked
      await page.clock.runFor(21_000);
      expect(await watched()).toEqual(["a", "b"]);
      // minutes on: nobody is asked again, no poll
      await page.clock.runFor(5 * 60_000);
      expect(await watched()).toEqual(["a", "b"]);
      // a answers late: placed
      await send({ t: "row", row: lazy("a", "about:blank#a") });
      const panes = () => page.locator(".pane:not(.off) .nm").allTextContents();
      await expect.poll(panes).toEqual(["x.test", "a.test"]);
      // a's link dropped and it joined again: the old ask is lost, so it is asked anew
      await send({ t: "gone", id: "a" });
      await send({ t: "row", row: lazy("a") });
      await page.clock.runFor(4_000);
      expect((await watched()).filter((id) => id === "a")).toHaveLength(2);
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: the person's hub settings", () => {
  it("takes layout, most panes, auto-open and motion from the app's prefs, and a change while open", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.addInitScript(() => {
        const w = window as unknown as { sent: unknown[]; webkit: unknown };
        w.sent = [];
        w.webkit = {
          messageHandlers: { ipc: { postMessage: (m: string) => w.sent.push(JSON.parse(m)) } },
        };
      });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      const row = (id: string, lazy = false) => ({
        id,
        site: `${id}.test`,
        kind: "flow",
        since: Date.now() - 5_000,
        state: { title: "t" },
        lazy,
        url: lazy ? "" : `about:blank#${id}`,
      });
      const look = () =>
        page.evaluate(() => ({
          panes: document.querySelectorAll(".pane:not(.off)").length,
          still: document.documentElement.classList.contains("still"),
          watched: (window as unknown as { sent: { t: string }[] }).sent.filter(
            (m) => m.t === "watch",
          ).length,
        }));
      await send({
        t: "all",
        visible: true,
        prefs: { hubLayout: "grid", hubMaxPanes: 3, hubAutoOpen: "false", hubMotion: false },
        rows: [row("a"), row("b"), row("c"), row("d"), row("e", true)],
      });
      await expect.poll(look).toEqual({ panes: 3, still: true, watched: 0 });
      // the file changes while the hub is open: Focus (main + strip, all 4), motion back, auto-open on
      await send({ t: "prefs", prefs: { hubLayout: "focus" } });
      await expect.poll(look).toEqual({ panes: 4, still: false, watched: 1 });
      // back to Grid, 9 panes: the lazy run opens by itself
      await send({ t: "prefs", prefs: { hubLayout: "grid" } });
      await expect.poll(look).toEqual({ panes: 4, still: false, watched: 1 });
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("live hub link", () => {
  let dir = "";
  const hubs: Array<ReturnType<typeof fakeHub>> = [];
  const sockIn = () => {
    // sockaddr_un holds 104 bytes: a short folder
    dir = mkdtempSync(join(tmpdir(), "abh-"));
    return join(dir, "hub-1.sock");
  };
  afterEach(async () => {
    for (const h of hubs.splice(0)) await h.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("opens by hand: a hub up is asked to show; one from an older build says so; none up is started", async () => {
    const sock = sockIn();
    const hub = fakeHub(sock, { t: "hello", v: 1, pid: 777, build: "aaa" });
    hubs.push(hub);
    await hub.up;
    const install = async () => "aaa";
    let started = 0;
    const start = async () => void started++;
    expect(await openHub({ sock, install, start })).toEqual({ how: "shown", stale: false });
    // an older build, no restart: asked all the same, and stale
    expect(await openHub({ sock, install: async () => "bbb", start })).toEqual({
      how: "shown",
      stale: true,
    });
    await until(() => hub.got.length >= 3);
    // stale: the hub offers Update (WA-1546)
    expect(hub.got).toEqual([{ t: "open" }, { t: "update", build: "bbb" }, { t: "open" }]);
    expect(started).toBe(0);
    await hub.stop();
    expect(await openHub({ sock, install, start })).toEqual({ how: "started", stale: false });
    expect(started).toBe(1);
  });

  it("starts a hub when a person is needed, joins, and sends what the live view says", async () => {
    const sock = sockIn();
    let starts = 0;
    const link = joinHub(ADD, {
      sock,
      start: async (p) => {
        starts++;
        const h = fakeHub(p);
        hubs.push(h);
        await h.up;
      },
    });
    if (!link) throw new Error("no link");
    expect(await link.ready(true)).toBe(true);
    expect(starts).toBe(1);
    const hub = hubs[0];
    if (!hub) throw new Error("no hub");
    const host = link.host();
    expect(host.pid).toBe(777);
    host.send({ t: "open", url: "http://127.0.0.1:1/?k=x" });
    host.send({ t: "attention", why: "a code", html: "<b>x</b>" });
    await until(() => hub.got.length >= 3);
    expect(hub.got[0]).toEqual({ t: "add", ...ADD });
    expect(hub.got[1]).toEqual({ t: "url", url: "http://127.0.0.1:1/?k=x" });
    // the hub draws its own text: page html never crosses
    expect(hub.got[2]).toEqual({ t: "attention", why: "a code" });
    const seen: HostEvent[] = [];
    host.on((e) => seen.push(e));
    hub.say({ t: "pause", held: true });
    await until(() => seen.find((e) => e.t === "pause"));
    link.close();
  });

  it("joins a hub already running without starting one", async () => {
    const sock = sockIn();
    const hub = fakeHub(sock);
    hubs.push(hub);
    await hub.up;
    const link = joinHub(ADD, {
      sock,
      start: () => Promise.reject(new Error("started")),
    });
    expect(await link?.ready(true)).toBe(true);
    await until(() => hub.got.find((e) => e.t === "add"));
    link?.close();
  });

  it("tells a live view that joins late whether the hub is on screen", async () => {
    const sock = sockIn();
    const hub = fakeHub(sock);
    hubs.push(hub);
    await hub.up;
    const link = joinHub({ ...ADD, lazy: true }, { sock });
    if (!link) throw new Error("no link");
    expect(await link.ready(false)).toBe(true);
    let watched = false;
    link.on((e) => {
      if (e.t === "watch") watched = true;
    });
    // the hub says visible once, at add: before the run's live view exists
    hub.say({ t: "visible", on: true });
    hub.say({ t: "watch" });
    await until(() => watched);
    const seen: HostEvent[] = [];
    link.host().on((e) => seen.push(e));
    expect(await until(() => seen.find((e) => e.t === "visible"))).toEqual({
      t: "visible",
      on: true,
    });
    link.close();
  });

  it("a lazy run never starts a hub; it joins when one starts", async () => {
    const sock = sockIn();
    let starts = 0;
    const link = joinHub(
      { ...ADD, lazy: true },
      {
        sock,
        start: async () => {
          starts++;
        },
      },
    );
    if (!link) throw new Error("no link");
    await new Promise((r) => setTimeout(r, 150));
    expect(link.connected).toBe(false);
    const hub = fakeHub(sock);
    hubs.push(hub);
    await hub.up;
    await until(() => hub.got.find((e) => e.t === "add" && e.lazy === true));
    expect(starts).toBe(0);
    link.close();
  });

  it("a lazy run rejoins a hub that answers late after a restart (its socket is there first, WA-1500)", async () => {
    const sock = sockIn();
    const first = fakeHub(sock);
    hubs.push(first);
    await first.up;
    const link = joinHub({ ...ADD, lazy: true }, { sock });
    if (!link) throw new Error("no link");
    await until(() => link.connected);
    await first.stop();
    hubs.length = 0;
    await until(() => !link.connected);
    // the new hub binds now and says hello 2.5 s later (AppKit launches first): past one dial's 2 s
    const got: HostEvent[] = [];
    const conns: Socket[] = [];
    const helloAt = Date.now() + 2_500;
    const server = createServer((c) => {
      conns.push(c);
      c.on("error", () => undefined);
      setTimeout(
        () => c.writable && c.write(`${JSON.stringify({ t: "hello", v: 1, pid: 1 })}\n`),
        Math.max(0, helloAt - Date.now()),
      );
      c.setEncoding("utf8");
      c.on("data", (d: string) => {
        for (const l of d.split("\n").filter(Boolean)) got.push(JSON.parse(l));
      });
    });
    await new Promise<void>((ok) => server.listen(sock, ok));
    try {
      expect(await until(() => got.find((e) => e.t === "add"), 8_000)).toMatchObject({
        lazy: true,
      });
      expect(link.connected).toBe(true);
    } finally {
      link.close();
      for (const c of conns) c.destroy();
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  }, 15_000);

  it("a run with hub start starts one when none answers, and joins it", async () => {
    const sock = sockIn();
    let starts = 0;
    const link = joinHub(
      { ...ADD, lazy: true },
      {
        sock,
        boot: true,
        start: async (p) => {
          starts++;
          const h = fakeHub(p);
          hubs.push(h);
          await h.up;
        },
      },
    );
    if (!link) throw new Error("no link");
    const hub = await until(() => hubs[0]);
    await until(() => hub.got.find((e) => e.t === "add" && e.lazy === true));
    expect(starts).toBe(1);
    link.close();
  });

  it("renews a hub of an older build only while nobody looks at it; one run does it", async () => {
    const sock = sockIn();
    // a process to stand for the old hub: renew ends it by pid
    const old = () => spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
    const start = async (p: string) => {
      // the old hub's socket goes with it
      for (const x of hubs.splice(0)) await x.stop();
      const h = fakeHub(p, {
        t: "hello",
        v: 1,
        pid: 2,
        build: "bbb v0.9.0",
        on: false,
        attended: 0,
      });
      hubs.push(h);
      await h.up;
    };
    const build = async () => "bbb v0.9.0";
    const front = async () => 1;
    // the bundle: a stamp the install gives back
    let staged = "bbb v0.9.0";
    const install = async () => staged;
    const p1 = old();
    const hello = { t: "hello", v: 1, pid: p1.pid, build: "aaa v0.8.18", on: false, attended: 0 };
    hubs.push(fakeHub(sock, hello));
    await hubs[0]?.up;
    const h = { pid: p1.pid ?? 0, build: "aaa v0.8.18", on: false, attended: 0 };
    try {
      resetRenew();
      // this build is not later: left alone
      expect(await renewStale(h, { sock, build: async () => "ccc v0.8.2", start, front })).toBe(
        "current",
      );
      resetRenew();
      // on screen, or a run shown: left up, and said
      const logs: string[] = [];
      const log = (l: string) => logs.push(l);
      expect(
        await renewStale({ ...h, on: true }, { sock, build, start, front, log, install }),
      ).toBe("in use");
      expect(logs[0]).toMatch(/older build/);
      // the new build is in the bundle: the hub is told, and shows Update (WA-1546)
      await until(() => hubs[0]?.got.find((e) => e.t === "update"));
      expect(hubs[0]?.got.filter((e) => e.t === "update")).toEqual([
        { t: "update", build: "bbb v0.9.0" },
      ]);
      resetRenew();
      // an install that did not land: no offer
      staged = "aaa v0.8.18";
      expect(await renewStale({ ...h, attended: 1 }, { sock, build, start, front, install })).toBe(
        "in use",
      );
      staged = "bbb v0.9.0";
      resetRenew();
      // a hub before 12-01 says neither: the front app's pid decides
      const before = { pid: h.pid, build: "aaa" };
      expect(
        await renewStale(before, { sock, build, start, front: async () => h.pid, install }),
      ).toBe("in use");
      await until(() => (hubs[0]?.got.filter((e) => e.t === "update").length ?? 0) >= 2);
      expect(hubs[0]?.got.filter((e) => e.t === "update").length).toBe(2);
      resetRenew();
      // nobody looks: the old hub quits, a new one starts
      await hubs[0]?.stop();
      hubs.length = 0;
      hubs.push(fakeHub(sock, hello));
      await hubs[0]?.up;
      expect(await renewStale(h, { sock, build, start, front })).toBe("renewed");
      expect(p1.exitCode !== null || p1.signalCode !== null).toBe(true);
      expect(hubs.length).toBe(1);
      // once per process per 10 min
      expect(await renewStale(h, { sock, build, start, front })).toBe("skipped");
    } finally {
      p1.kill();
      resetRenew();
    }
  });

  it("on a hub crash: the live view's host exits; the next ask starts a hub and replays the row", async () => {
    const sock = sockIn();
    const link = joinHub(ADD, {
      sock,
      start: async (p) => {
        clearStale(p);
        const h = fakeHub(p);
        hubs.push(h);
        await h.up;
      },
    });
    if (!link) throw new Error("no link");
    await link.ready(true);
    const host = link.host();
    const seen: HostEvent[] = [];
    host.on((e) => seen.push(e));
    host.send({ t: "open", url: "http://127.0.0.1:1/?k=x" });
    host.send({ t: "state", title: "T", url: "https://a", needs: "", held: false, agent: true });
    const first = hubs[0];
    if (!first) throw new Error("no hub");
    await until(() => first.got.length >= 3);
    await first.crash();
    hubs.length = 0;
    await until(() => seen.find((e) => e.t === "exit"));
    expect(link.connected).toBe(false);
    // the dead connection's listeners are gone: a new host gets the next events
    const again = link.host();
    again.send({ t: "attention", why: "sign in" });
    const second = await until(() => hubs[0]);
    await until(() => second.got.length >= 4);
    expect(second.got.map((e) => e.t)).toEqual(["add", "url", "state", "attention"]);
    // calm drops the ask from the replay
    again.send({ t: "calm" });
    await until(() => second.got.some((e) => e.t === "calm"));
    link.close();
  });

  it("a person's quit with no run attached still keeps the next run headless", async () => {
    const sock = sockIn();
    const lines: string[] = [];
    let starts = 0;
    const gone = fakeHub(sock);
    await gone.up;
    await gone.quit();
    const link = joinHub(ADD, {
      sock,
      log: (l) => lines.push(l),
      start: async () => {
        starts++;
      },
    });
    if (!link) throw new Error("no link");
    expect(await link.ready(true)).toBe(false);
    expect(starts).toBe(0);
    expect(lines.some((l) => l.includes("quit by hand"))).toBe(true);
    link.close();
  });

  it("an idle exit leaves no mark: the next run starts the hub again", async () => {
    const sock = sockIn();
    let starts = 0;
    const link = joinHub(ADD, {
      sock,
      log: () => undefined,
      start: async (p) => {
        starts++;
        clearStale(p);
        const h = fakeHub(p);
        hubs.push(h);
        await h.up;
      },
    });
    if (!link) throw new Error("no link");
    expect(await link.ready(true)).toBe(true);
    await hubs[0]?.stop();
    hubs.length = 0;
    await until(() => !link.connected);
    expect(await link.ready(true)).toBe(true);
    expect(starts).toBe(2);
    link.close();
  });

  it("a hub quit by hand stays closed: runs stay headless until a person opens it (WA-1825)", async () => {
    const sock = sockIn();
    const lines: string[] = [];
    let starts = 0;
    const link = joinHub(ADD, {
      sock,
      log: (l) => lines.push(l),
      start: async (p) => {
        starts++;
        clearStale(p);
        const h = fakeHub(p);
        hubs.push(h);
        await h.up;
      },
    });
    if (!link) throw new Error("no link");
    expect(await link.ready(true)).toBe(true);
    const first = hubs[0];
    if (!first) throw new Error("no hub");
    // ⌘Q: the hub marks the quit, removes its socket and exits
    await first.quit();
    hubs.length = 0;
    await until(() => !link.connected);
    expect(await link.ready(true)).toBe(false);
    expect(starts).toBe(1);
    expect(lines.some((l) => l.includes("quit by hand"))).toBe(true);
    // a person opens it: the run joins, and the next quit-free ask may start one again
    const opened = fakeHub(sock);
    hubs.push(opened);
    await opened.up;
    expect(await link.ready(true)).toBe(true);
    expect(starts).toBe(1);
    await opened.crash();
    hubs.length = 0;
    await until(() => !link.connected);
    expect(await link.ready(true)).toBe(true);
    expect(starts).toBe(2);
    link.close();
  });

  it("refuses a hub of another version", async () => {
    const sock = sockIn();
    const hub = fakeHub(sock, { t: "hello", v: 0 });
    hubs.push(hub);
    await hub.up;
    const link = joinHub(ADD, { sock, start: async () => undefined });
    // the start does nothing: no hub of ours ever answers
    expect(await link?.ready(false)).toBe(false);
    link?.close();
  });

  it("is off with a folder other users can open, a path past 103 bytes, or tests with no socket", async () => {
    const sock = sockIn();
    chmodSync(dir, 0o755);
    const logs: string[] = [];
    expect(joinHub(ADD, { sock, log: (l) => logs.push(l) })).toBeNull();
    expect(logs[0]).toMatch(/open to other users/);
    expect(joinHub(ADD, { sock: join(dir, "x".repeat(120)) })).toBeNull();
    expect(joinHub(ADD)).toBeNull();
  });
});

describe("hub page: pane edges", () => {
  it("keeps every gap at 10 px at odd stage sizes (WA-1491, WA-1493)", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1201, height: 733 } });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const row = (id: string) => ({
        id,
        site: `${id}.test`,
        kind: "flow",
        since: Date.now() - 5_000,
        state: { title: "t" },
        lazy: false,
        url: `about:blank#${id}`,
      });
      // every gap between neighbours and to the stage edge, in px
      const gaps = () =>
        page.evaluate(() => {
          const st = document.getElementById("stage")?.getBoundingClientRect();
          if (!st) return [];
          const bs = [...document.querySelectorAll<HTMLElement>(".pane:not(.off)")].map((e) =>
            e.getBoundingClientRect(),
          );
          const out: number[] = [];
          for (const a of bs) {
            if (st.right - a.right < 12) out.push(st.right - a.right);
            if (st.bottom - a.bottom < 12) out.push(st.bottom - a.bottom);
            for (const b of bs) {
              const dx = b.left - a.right,
                dy = b.top - a.bottom;
              if (dx > 0 && dx < 12 && b.top < a.bottom && b.bottom > a.top) out.push(dx);
              if (dy > 0 && dy < 12 && b.left < a.right && b.right > a.left) out.push(dy);
            }
          }
          return out;
        });
      for (const [layout, n] of [
        ["grid", 2],
        ["grid", 5],
      ] as const) {
        await page.evaluate(
          (m) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(m),
          {
            t: "all",
            visible: true,
            prefs: { hubLayout: layout, hubMotion: false },
            rows: Array.from({ length: n }, (_, i) => row(`r${i}`)),
          },
        );
        for (const [w, h] of [
          [1201, 733],
          [977, 641],
          [1333, 901],
        ]) {
          await page.setViewportSize({ width: w, height: h });
          await expect
            .poll(async () => [...new Set(await gaps())], { message: `${layout} ${w}x${h}` })
            .toEqual([10]);
        }
      }
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: fit layout (WA-1501)", () => {
  it("packs fixed pages: equal pages equal boxes, 10 px gaps, mixed rows in bounds", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1201, height: 733 } });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      type Box = [number, number, number, number];
      type Item = { cell: Box; fit: Box | null };
      const out = await page.evaluate(() => {
        // classic-script globals of hub.html
        const g = globalThis as unknown as {
          rects(n: number, W: number, H: number, pg: unknown[]): number[][];
          justified(cuts: number, pg: unknown[], W: number, H: number): number[][];
          boxOf(r: number[], W: number, H: number, gap: number): Box;
          hug(cell: Box, pg: unknown, single: boolean): Box | null;
          packRows(items: Item[], gap: number): Item[];
        };
        const W = 1201,
          H = 733,
          GAP = 10;
        const wide = { w: 1280, h: 800, fixed: true, chrome: 0 };
        const phone = { w: 390, h: 844, fixed: true, chrome: 0 };
        const lay = (R: number[][], pg: unknown[]) =>
          g.packRows(
            R.map((c, i) => {
              const cell = g.boxOf(c, W, H, GAP);
              return { cell, fit: g.hug(cell, pg[i], false) };
            }),
            GAP,
          );
        const set = (pg: unknown[]) => lay(g.rects(pg.length, W, H, pg), pg);
        const free = { cell: [10, 10, 400, 300] as Box, fit: null };
        return {
          two: set([wide, wide]),
          four: set([wide, wide, wide, wide]),
          mixed: set([wide, phone, wide]),
          row: lay(g.justified(0, [wide, phone, wide], W, H), [wide, phone, wide]),
          held: g.packRows([free, { cell: [420, 10, 400, 300], fit: [500, 10, 220, 300] }], GAP),
        };
      });
      const W = 1201,
        H = 733;
      const fits = (xs: Item[]) => xs.map((x) => x.fit ?? x.cell);
      // neighbours in one row: exactly one gap apart
      const rowGaps = (bs: Box[]) => {
        const gaps: number[] = [];
        for (const a of bs)
          for (const b of bs) {
            const dx = b[0] - (a[0] + a[2]);
            if (dx >= 0 && dx < 40 && b[1] < a[1] + a[3] && b[1] + b[3] > a[1]) gaps.push(dx);
          }
        return gaps;
      };
      const inStage = (b: Box) =>
        b[0] >= 10 && b[1] >= 10 && b[0] + b[2] <= W - 10 && b[1] + b[3] <= H - 10;
      const overlap = (bs: Box[]) =>
        bs.some((a, i) =>
          bs.some(
            (b, j) =>
              i < j &&
              a[0] < b[0] + b[2] &&
              b[0] < a[0] + a[2] &&
              a[1] < b[1] + b[3] &&
              b[1] < a[1] + a[3],
          ),
        );
      for (const [name, xs] of Object.entries(out).filter(([k]) => k !== "held")) {
        const bs = fits(xs);
        expect(bs.every(inStage), name).toBe(true);
        expect(overlap(bs), name).toBe(false);
        expect([...new Set(rowGaps(bs))], name).toEqual([10]);
      }
      // equal pages: equal boxes, the row centred on the stage
      for (const name of ["two", "four"] as const) {
        const bs = fits(out[name]);
        expect(
          Math.max(...bs.map((b) => b[2])) - Math.min(...bs.map((b) => b[2])),
          name,
        ).toBeLessThanOrEqual(1);
        expect(
          Math.max(...bs.map((b) => b[3])) - Math.min(...bs.map((b) => b[3])),
          name,
        ).toBeLessThanOrEqual(1);
      }
      const two = fits(out.two);
      expect(Math.abs(two[0][0] - (W - two[1][0] - two[1][2]))).toBeLessThanOrEqual(1);
      // the phone pane is no narrower than its bar's buttons
      expect(fits(out.row)[1][2]).toBeGreaterThanOrEqual(220);
      // a row holding a pane that fills its cell is left as drawn
      expect(out.held[1].fit).toEqual([500, 10, 220, 300]);
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: quiet renders", () => {
  it("a repeated state line writes nothing; a row without icons keeps the ones it had (WA-1494)", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const ico = "data:image/png;base64,iVBORw0KGgo=";
      // two days old: the 1 s clock shows "2d" and stays still
      const since = Date.now() - 2 * 86_400_000;
      const row = (id: string, title: string, icons = true) => ({
        id,
        site: `${id}.test`,
        kind: "flow",
        since,
        lazy: false,
        url: `about:blank#${id}`,
        state: icons ? { title, icon: ico, icons: [ico] } : { title },
      });
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      const frames = () =>
        page.evaluate(
          () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))),
        );
      await send({
        t: "all",
        visible: true,
        prefs: { hubLayout: "grid", hubMotion: false },
        rows: [row("a", "one"), row("b", "two")],
      });
      await page.waitForSelector(".pane.in");
      await page.waitForTimeout(400);
      await page.evaluate(() => {
        const w = window as unknown as { muts: number };
        w.muts = 0;
        new MutationObserver((l) => {
          w.muts += l.length;
        }).observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
      });
      for (let i = 0; i < 3; i++) await send({ t: "row", row: row("a", "one") });
      await frames();
      expect(await page.evaluate(() => (window as unknown as { muts: number }).muts)).toBe(0);
      // a title change with no icons: the icon stays
      await send({ t: "row", row: row("a", "uno", false) });
      await frames();
      const a = () =>
        page.evaluate(() => {
          const el = document.querySelector('#list .row[data-k="a"]') as HTMLElement;
          return el.querySelector("img")?.getAttribute("src");
        });
      expect(await a()).toBe(ico);
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: windows", () => {
  it("frames each run as a window over the worker, in Grid and in Focus (WA-1493, WA-1535)", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const row = (id: string) => ({
        id,
        site: `${id}.test`,
        kind: "flow",
        since: Date.now() - 5_000,
        state: { title: "t" },
        lazy: false,
        url: `about:blank#${id}`,
      });
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      const look = async () => {
        await page.waitForSelector(".pane.in:not(.off)");
        return page.evaluate(() => {
          const pane = document.querySelector(".pane.in:not(.off)") as HTMLElement;
          const s = getComputedStyle(pane);
          return {
            radius: s.borderTopLeftRadius,
            framed: s.boxShadow !== "none",
            bar: getComputedStyle(pane.querySelector(".ph .ptab") as HTMLElement).display,
            worker: getComputedStyle(document.getElementById("stage") as HTMLElement)
              .backgroundColor,
          };
        });
      };
      await send({
        t: "all",
        visible: true,
        prefs: { hubLayout: "grid", hubMotion: false },
        rows: [row("a"), row("b")],
      });
      const grid = await look();
      expect(grid).toMatchObject({ radius: "10px", framed: true });
      expect(grid.bar).toBe("none"); // grid: the viewer's own tab strip and toolbar
      await send({ t: "prefs", prefs: { hubLayout: "focus", hubMotion: false } });
      expect(await look()).toMatchObject({ radius: "10px", framed: true });
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: motion", () => {
  it("moves panes and the sidebar by transform and opacity only; motion off starts none (WA-1492)", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const row = (id: string) => ({
        id,
        site: `${id}.test`,
        kind: "flow",
        since: Date.now() - 5_000,
        state: { title: "t" },
        lazy: false,
        url: `about:blank#${id}`,
      });
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      // what animates on panes and the sidebar, right after a change
      const moving = () =>
        page.evaluate(() => {
          const out = new Set<string>();
          for (const a of document.getAnimations()) {
            const el = (a.effect as KeyframeEffect).target as HTMLElement;
            if (!el.closest(".pane,#side")) continue;
            const css = (a as unknown as { transitionProperty?: string }).transitionProperty;
            if (css) out.add(css);
            else
              for (const f of (a.effect as KeyframeEffect).getKeyframes())
                for (const k of Object.keys(f))
                  if (!["offset", "computedOffset", "easing", "composite"].includes(k)) out.add(k);
          }
          return [...out].sort();
        });
      // paint-only tweens (colors, shadows) stay; anything else would lay out each frame. visibility: a fade-out holds it.
      // corners never tween: they scale with the transform (WA-1526)
      const PAINT = ["background-color", "color", "box-shadow", "filter", "visibility"];
      const layoutTweens = (ks: string[]) =>
        ks.filter((k) => k !== "transform" && k !== "opacity" && !PAINT.includes(k));
      await send({
        t: "all",
        visible: true,
        prefs: { hubLayout: "grid", hubMaxPanes: 2 },
        rows: [row("a"), row("b"), row("c")],
      });
      await page.waitForTimeout(500);
      await send({ t: "prefs", prefs: { hubLayout: "grid" } });
      const panes = await moving();
      expect(panes).toContain("transform");
      expect(layoutTweens(panes)).toEqual([]);
      await page.waitForTimeout(400);
      await page.keyboard.press("Meta+Backslash");
      const side = await moving();
      expect(side).toContain("transform");
      expect(layoutTweens(side)).toEqual([]);
      // the rail rows fade in after the clip closes (about 400 ms)
      await page.waitForTimeout(700);
      // focus: no pane leaves (main + strip); they sweep by transform
      await send({ t: "prefs", prefs: { hubLayout: "focus" } });
      expect(await page.locator(".pane.off").count()).toBe(0);
      const focus = await moving();
      expect(focus).toContain("transform");
      expect(layoutTweens(focus)).toEqual([]);
      await page.waitForTimeout(400);
      // motion off: a layout change starts nothing
      await send({ t: "prefs", prefs: { hubLayout: "grid", hubMotion: false } });
      expect(await moving()).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: fast switches (WA-1526)", () => {
  it("keeps every pane's viewer; a pane that leaves streams 1.5 s; a shrink lands its box at the end; eye or pen", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const row = (id: string, lazy = false) => ({
        id,
        site: `${id}.test`,
        kind: lazy ? "flow" : "explore",
        since: Date.now() - 5_000,
        state: { title: "t" },
        lazy,
        url: `about:blank#${id}`,
      });
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      const ids = ["a", "b", "c", "d", "e", "f"];
      await send({
        t: "all",
        visible: true,
        prefs: { hubLayout: "focus", hubMotion: true },
        rows: ids.map((id) => row(id, id === "f")),
      });
      // each click shows one run; the panes it leaves stay loaded
      const click = (id: string) =>
        page.evaluate(
          (x) => (document.querySelector(`#list [data-id="${x}"]`) as HTMLElement).click(),
          id,
        );
      for (const id of ids) {
        await click(id);
        await page.waitForTimeout(60);
      }
      // tag each viewer and log what the hub tells it
      await page.evaluate(() => {
        const w = window as unknown as { told: [string, boolean, number][] };
        w.told = [];
        for (const f of document.querySelectorAll<HTMLIFrameElement>("#stage .pane iframe")) {
          f.dataset.tag = "kept";
          const id = f.closest(".pane")?.getAttribute("data-key") ?? f.src.split("#")[1];
          f.contentWindow?.addEventListener("message", (e) => {
            const h = (e.data as { hub?: { on: boolean } }).hub;
            if (h) w.told.push([id, h.on, Math.round(performance.now())]);
          });
        }
      });
      const t0 = await page.evaluate(() => Math.round(performance.now()));
      for (const id of [...ids, ...ids]) {
        await click(id);
        await page.waitForTimeout(40);
      }
      const frames = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLIFrameElement>("#stage .pane iframe")].map(
          (f) => f.dataset.tag ?? "new",
        ),
      );
      expect(frames).toHaveLength(ids.length);
      expect(frames.every((t) => t === "kept")).toBe(true);
      // the last pane left (e) streams on, then hears on:false about 1.5 s after it left
      await page.waitForTimeout(2_000);
      const told = await page.evaluate(
        () => (window as unknown as { told: [string, boolean, number][] }).told,
      );
      const offs = told.filter(([, on]) => !on);
      expect(offs.length).toBeGreaterThan(0);
      const lastOff = Math.max(...offs.map(([, , t]) => t));
      expect(lastOff - t0).toBeGreaterThan(1_500);
      // the shown run streams to the end
      expect(told.filter(([, , t]) => t === lastOff).every(([id]) => !id.includes("f"))).toBe(true);

      // eye on a watched run, pen on one you drive
      const modes = await page.evaluate(() =>
        Object.fromEntries(
          [...document.querySelectorAll<HTMLElement>("#stage .pane")].map((el) => [
            el.querySelector("iframe")?.src.split("#")[1],
            el.querySelector(".ph .md")?.getAttribute("title"),
          ]),
        ),
      );
      expect(modes).toMatchObject({ a: "Can edit", f: "View only" });

      // Focus to Grid: the shown pane keeps its box and hides its bar while it scales down, then lands
      await send({ t: "prefs", prefs: { hubLayout: "grid", hubMotion: true } });
      const mid = await page.evaluate(() => {
        const el = document.querySelector("#stage .pane.in:not(.off)") as HTMLElement;
        return {
          nobar: el.classList.contains("nobar"),
          w: el.style.width,
          anims: el.getAnimations().length,
        };
      });
      await page.waitForTimeout(500);
      const end = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("#stage .pane.in:not(.off)")].map((el) => ({
          nobar: el.classList.contains("nobar"),
          w: el.style.width,
        })),
      );
      expect(end.every((e) => !e.nobar)).toBe(true);
      const shrunk = end.find((e) => e.w !== mid.w);
      expect(mid.anims).toBeGreaterThan(0);
      expect(shrunk).toBeTruthy();
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("hub page: corner resize (WA-1540)", () => {
  it("a corner drag moves transforms only; release lays out once with no overlap; a double-click resets; Focus keeps its strip", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(
        `file://${fileURLToPath(new URL("../assets/live-view/hub.html", import.meta.url))}`,
      );
      const row = (id: string) => ({
        id,
        site: `${id}.test`,
        kind: "flow",
        since: Date.now() - 5_000,
        state: { title: "t" },
        lazy: false,
        url: `about:blank#${id}`,
      });
      const send = (m: unknown) =>
        page.evaluate(
          (x) => (window as unknown as { hub: { recv(m: unknown): void } }).hub.recv(x),
          m,
        );
      type Box = { l: number; t: number; w: number; h: number; tf: string };
      const boxes = () =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>(".pane:not(.off)")].map((p) => ({
            l: p.offsetLeft,
            t: p.offsetTop,
            w: p.offsetWidth,
            h: p.offsetHeight,
            tf: p.style.transform,
          })),
        );
      const corner = (i: number, c: string) =>
        page.evaluate(
          ([i, c]) => {
            const el = [...document.querySelectorAll<HTMLElement>("#sizers .sz")].find(
              (e) => e.dataset.i === String(i) && e.dataset.c === c,
            );
            const r = (el as HTMLElement).getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          },
          [i, c] as const,
        );
      const dragBy = async (
        from: { x: number; y: number },
        dx: number,
        dy: number,
        mid?: () => Promise<void>,
      ) => {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        for (let k = 1; k <= 10; k++) {
          await page.mouse.move(from.x + (dx * k) / 10, from.y + (dy * k) / 10);
          await page.waitForTimeout(20);
        }
        await mid?.();
        await page.mouse.up();
      };
      const overlap = (a: Box, b: Box) =>
        a.l < b.l + b.w && b.l < a.l + a.w && a.t < b.t + b.h && b.t < a.t + a.h;

      await send({
        t: "all",
        visible: true,
        prefs: { hubLayout: "grid", hubMotion: false },
        rows: ["a", "b", "c", "d"].map(row),
      });
      await page.waitForFunction(
        () => document.querySelectorAll(".pane.in:not(.off)").length === 4,
      );
      expect(await page.locator("#sizers .sz").count()).toBe(16);
      const start = await boxes();
      // in the drag: every pane keeps its layout box; the dragged one moves by transform
      await dragBy(await corner(0, "1,1"), 150, 100, async () => {
        const mid = await boxes();
        expect(mid.map(({ l, t, w, h }) => [l, t, w, h])).toEqual(
          start.map(({ l, t, w, h }) => [l, t, w, h]),
        );
        expect(mid[0]?.tf).toMatch(/scale/);
      });
      const after = await boxes();
      expect(after.every((b) => b.tf === "")).toBe(true);
      expect(after[0]?.w).toBeGreaterThan((start[0]?.w ?? 0) + 100);
      expect(after[0]?.h).toBeGreaterThan((start[0]?.h ?? 0) + 60);
      for (const [i, a] of after.entries()) {
        expect(a.w).toBeGreaterThanOrEqual(220);
        expect(a.h).toBeGreaterThanOrEqual(120);
        for (const b of after.slice(i + 1)) expect(overlap(a, b)).toBe(false);
      }
      // a corner as far as it goes: the others hold their least size
      await dragBy(await corner(0, "1,1"), 900, 700);
      for (const b of await boxes()) {
        expect(b.w).toBeGreaterThanOrEqual(220);
        expect(b.h).toBeGreaterThanOrEqual(120);
      }
      // double-click: the automatic layout again
      const c = await corner(0, "1,1");
      await page.mouse.dblclick(c.x, c.y);
      expect((await boxes()).map(({ l, t, w, h }) => [l, t, w, h])).toEqual(
        start.map(({ l, t, w, h }) => [l, t, w, h]),
      );

      // Focus: the main pane's corner moves the strip; the share holds for the next set of runs
      await send({ t: "prefs", prefs: { hubLayout: "focus", hubMotion: false } });
      await page.waitForFunction(
        () => document.querySelectorAll(".pane.strip:not(.off)").length === 3,
      );
      const f0 = await boxes();
      await dragBy(await corner(0, "1,1"), 0, -150);
      const f1 = await boxes();
      expect(f1[0]?.h).toBeLessThan((f0[0]?.h ?? 0) - 100);
      expect(f1[1]?.h).toBeGreaterThan((f0[1]?.h ?? 0) + 100);
      const share = await page.evaluate(() => Number(localStorage.getItem("hub.strip")));
      expect(share).toBeGreaterThan(0.3);
      await page.reload();
      await send({
        t: "all",
        visible: true,
        prefs: { hubLayout: "focus", hubMotion: false },
        rows: ["a", "b", "c"].map(row),
      });
      await page.waitForFunction(
        () => document.querySelectorAll(".pane.strip:not(.off)").length === 2,
      );
      expect((await boxes())[1]?.h).toBeGreaterThan((f0[1]?.h ?? 0) + 100);
    } finally {
      await browser.close();
    }
  }, 60_000);
});
