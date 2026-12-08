import { describe, expect, it } from "vitest";
import { createActor } from "xstate";
import { getShortestPaths } from "xstate/graph";
import { type HubEvent, hubMachine, type Pop } from "../src/browser/hub-machine.js";
import { ids, motionOf, transitions } from "./machine-walk.js";

// WA-1630: the hub's machine (Canon SV-24, SV-25); the paths are generated from it

it("every transition says how it moves, or why it is instant", () => {
  const found = [...transitions(hubMachine.root)];
  expect(found.length).toBeGreaterThan(30);
  expect(found.filter(([, t]) => !motionOf(t.meta)).map(([name]) => name)).toEqual([]);
});

const POPS: Pop[] = ["menu", "xpmenu", "filter", "display"];
const EVENTS: HubEvent[] = [
  { type: "peek", on: true },
  { type: "peek", on: false },
  { type: "pin" },
  { type: "side" },
  ...POPS.flatMap((which) => [
    { type: "pop" as const, which, open: true },
    { type: "pop" as const, which, open: false },
  ]),
  { type: "keys", wait: true },
  { type: "keys", wait: false },
  { type: "keys.groups", groups: [] },
  { type: "keys.close" },
  { type: "grip.down", e: {} },
  { type: "corner.down", e: {} },
  { type: "drag.end", commit: true },
  { type: "drag.end", commit: false },
  { type: "blur" },
  { type: "xp", on: true },
  { type: "xp", on: false },
  { type: "esc" },
];
const paths = getShortestPaths(hubMachine, { events: EVENTS });

/** the page and the browser, as spies: what shows after each step */
function play(events: HubEvent[]) {
  const seen = {
    pop: null as Pop | null,
    keys: false,
    flyout: false,
    xpShut: 0,
    ends: [] as string[],
  };
  const actor = createActor(
    hubMachine.provide({
      actions: {
        openFlyout: () => {
          seen.flyout = true;
        },
        shutFlyout: () => {
          seen.flyout = false;
        },
        closePop: ({ event }) => {
          if (event.type === "pop" && event.which === seen.pop) seen.pop = null;
        },
        hidePops: () => {
          seen.pop = null;
        },
        showKeys: () => {
          expect(seen.keys, "the sheet opened twice").toBe(false);
          seen.keys = true;
        },
        hideKeys: () => {
          seen.keys = false;
        },
        endGrip: (_, p) => seen.ends.push(`grip ${p.keep}`),
        endCorner: (_, p) => seen.ends.push(`corner ${p.keep}`),
        shutExplorer: () => {
          seen.xpShut++;
        },
      },
    }),
  ).start();
  for (const e of events) {
    // the browser: an open swaps the shown popover; a pointerdown dismisses it
    if (e.type === "pop") seen.pop = e.open ? e.which : seen.pop === e.which ? null : seen.pop;
    if (e.type === "grip.down" || e.type === "corner.down") seen.pop = null;
    actor.send(e);
    const s = actor.getSnapshot();
    if (!s.matches({ drag: "idle" })) {
      expect(seen.pop, "a popover over a drag").toBeNull();
      expect(seen.keys, "the sheet over a drag").toBe(false);
    }
    if (seen.keys) expect(seen.pop, "a popover over the sheet").toBeNull();
    expect(seen.flyout).toBe(!s.matches({ flyout: "closed" }));
  }
  return { seen, actor };
}

describe("hub machine, every shortest path", () => {
  it("reaches every state", () => {
    const seen = new Set(paths.flatMap((p) => [...p.state._nodes].map((n) => n.id)));
    for (const id of ids(hubMachine.root)) expect(seen).toContain(id);
  });

  it("no path shows a popover or the sheet over a drag, or a popover over the sheet", () => {
    for (const path of paths)
      play(path.steps.map((s) => s.event as HubEvent).filter((e) => !e.type.startsWith("xstate.")));
  });

  it("each path of every event after it holds the same rules", () => {
    for (const path of paths) {
      const base = path.steps
        .map((s) => s.event as HubEvent)
        .filter((e) => !e.type.startsWith("xstate."));
      for (const e of EVENTS) play([...base, e]);
    }
  });
});

describe("hub machine, the rules William approved (12-08)", () => {
  it("⌘/ over a menu: the menu goes, the sheet comes", () => {
    const { seen, actor } = play([
      { type: "pop", which: "menu", open: true },
      { type: "keys", wait: false },
    ]);
    expect(seen).toMatchObject({ pop: null, keys: true });
    expect(actor.getSnapshot().matches({ overlay: { keys: "shown" } })).toBe(true);
  });

  it("no overlay during a drag: ⌘/ and a menu do nothing until the drop", () => {
    const { seen, actor } = play([
      { type: "grip.down", e: {} },
      { type: "keys", wait: false },
      { type: "pop", which: "menu", open: true },
    ]);
    expect(seen).toMatchObject({ pop: null, keys: false });
    actor.send({ type: "drag.end", commit: true });
    expect(seen.ends).toEqual(["grip true"]);
  });

  it("one resize at a time: a corner during a grip drag does nothing", () => {
    const { seen, actor } = play([
      { type: "grip.down", e: {} },
      { type: "corner.down", e: {} },
      { type: "drag.end", commit: true },
    ]);
    expect(seen.ends).toEqual(["grip true"]);
    expect(actor.getSnapshot().matches({ drag: "idle" })).toBe(true);
  });

  it("⌘/ while the pane answers: the sheet waits 150ms, then shows the hub's keys alone", async () => {
    const { seen } = play([{ type: "keys", wait: true }]);
    expect(seen.keys).toBe(false);
    await new Promise((r) => setTimeout(r, 170));
    expect(seen.keys).toBe(true);
  });
});

describe("hub machine, one Esc does one thing (drag, sheet, explorer, flyout)", () => {
  it("a drag first", () => {
    const { seen, actor } = play([
      { type: "xp", on: true },
      { type: "peek", on: true },
      { type: "corner.down", e: {} },
      { type: "esc" },
    ]);
    expect(seen.ends).toEqual(["corner false"]);
    expect(seen.xpShut).toBe(0);
    expect(actor.getSnapshot().value).toMatchObject({ flyout: "peek", explorer: "open" });
  });

  it("the sheet over the explorer", () => {
    const { seen, actor } = play([
      { type: "xp", on: true },
      { type: "keys", wait: false },
      { type: "esc" },
    ]);
    expect(seen).toMatchObject({ keys: false, xpShut: 0 });
    expect(actor.getSnapshot().value).toMatchObject({ explorer: "open" });
  });

  it("the explorer over the flyout", () => {
    const { seen, actor } = play([{ type: "xp", on: true }, { type: "pin" }, { type: "esc" }]);
    expect(seen).toMatchObject({ xpShut: 1, flyout: true });
    // shut in the machine at once; the page's own xp off then does nothing
    expect(actor.getSnapshot().value).toMatchObject({ explorer: "shut", flyout: "pinned" });
  });

  it("the flyout takes its menu with it (pin, side, grip)", () => {
    for (const close of [
      { type: "pin" },
      { type: "side" },
      { type: "grip.down", e: {} },
    ] as const) {
      const { actor } = play([{ type: "pin" }, { type: "pop", which: "menu", open: true }, close]);
      expect(actor.getSnapshot().value, close.type).toMatchObject({
        flyout: "closed",
        overlay: "none",
      });
    }
  });

  it("an open popover takes the Esc: the flyout and the explorer stay", () => {
    const { seen, actor } = play([
      { type: "peek", on: true },
      { type: "xp", on: true },
      { type: "pop", which: "display", open: true },
      { type: "esc" },
    ]);
    expect(seen).toMatchObject({ xpShut: 0 });
    expect(actor.getSnapshot().value).toMatchObject({ explorer: "open" });
  });

  it("the flyout last, once its menu is shut", () => {
    const { seen } = play([
      { type: "peek", on: true },
      { type: "pop", which: "menu", open: true },
      { type: "esc" },
      { type: "pop", which: "menu", open: false },
      { type: "esc" },
    ]);
    expect(seen.flyout).toBe(false);
  });
});

describe("hub machine, the flyout", () => {
  it("the sidebar menu holds it open; a hover out waits for the menu", () => {
    const { seen, actor } = play([
      { type: "peek", on: true },
      { type: "pop", which: "menu", open: true },
      { type: "peek", on: false },
    ]);
    expect(seen.flyout).toBe(true);
    actor.send({ type: "pop", which: "menu", open: false });
    actor.send({ type: "peek", on: false });
    expect(actor.getSnapshot().matches({ flyout: "closed" })).toBe(true);
  });

  it("the grip shuts it at once", () => {
    const { seen } = play([{ type: "pin" }, { type: "grip.down", e: {} }]);
    expect(seen.flyout).toBe(false);
  });
});
