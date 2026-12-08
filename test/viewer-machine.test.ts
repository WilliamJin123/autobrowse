import { describe, expect, it } from "vitest";
import { createActor, type SnapshotFrom } from "xstate";
import { getShortestPaths } from "xstate/graph";
import { type ViewerEvent, viewerMachine } from "../src/browser/viewer-machine.js";
import { ids, motionOf, transitions } from "./machine-walk.js";

// WA-1630: the viewer's machine (Canon SV-24, SV-25); the paths are generated from it

it("every transition says how it moves, or why it is instant", () => {
  const found = [...transitions(viewerMachine.root)];
  expect(found.length).toBeGreaterThan(30);
  expect(found.filter(([, t]) => !motionOf(t.meta)).map(([name]) => name)).toEqual([]);
});

type Snap = SnapshotFrom<typeof viewerMachine>;
/** what the session and the person can send, in any state */
const EVENTS: ViewerEvent[] = [
  { type: "hello", readOnly: false },
  { type: "hello", readOnly: true },
  { type: "frame" },
  { type: "moving", on: true },
  { type: "moving", on: false },
  { type: "closed" },
  { type: "needs", why: "a one-time code" },
  { type: "needs", why: null },
  { type: "signing", as: "a@example.com" },
  { type: "signing", as: null },
  { type: "accounts.data", on: true },
  { type: "accounts.data", on: false },
  { type: "accounts" },
  { type: "sheet" },
  { type: "suggest", on: true },
  { type: "suggest", on: false },
  { type: "dismiss" },
  { type: "menu", m: {} },
  { type: "menu.pick", i: 1 },
  { type: "dialog", m: { id: 7 } },
  { type: "dialog.answer", accept: true },
  { type: "dialog.gone", id: 7 },
];
const paths = getShortestPaths(viewerMachine, {
  events: EVENTS,
  serializeState: (s) =>
    `${JSON.stringify(s.value)}${s.context.accounts ? " offered" : ""}${s.context.as ? " signing" : ""}`,
});

describe("viewer machine, every shortest path", () => {
  it("reaches every state", () => {
    const seen = new Set(paths.flatMap((p) => [...p.state._nodes].map((n) => n.id)));
    for (const id of ids(viewerMachine.root)) expect(seen).toContain(id);
  });

  it("an ended session shows no overlay of the person's and no ask", () => {
    for (const { state } of paths)
      if (state.matches({ session: "ended" })) {
        expect(state.value).toMatchObject({ needs: "idle", signin: "idle" });
        expect(state.matches({ overlay: "none" })).toBe(true);
      }
  });

  it("a view-only run never opens the saved accounts", () => {
    for (const { state } of paths)
      if (state.matches({ access: "viewOnly" }))
        expect(state.matches({ overlay: "accounts" })).toBe(false);
  });

  // played on spies: the DOM work the page does for each step
  for (const path of paths) {
    const steps = path.steps.map((s) => s.event).filter((e) => !e.type.startsWith("xstate."));
    if (!steps.some((e) => ["menu", "dialog", "sheet", "accounts", "suggest"].includes(e.type)))
      continue;
    it(steps.map((e) => e.type).join(" → "), () => {
      const open = new Set<string>();
      const replies: string[] = [];
      const asks: string[] = [];
      const pair = (name: string) => ({
        [`open${name}`]: () => {
          expect([...open], `${name} opened over another overlay`).toEqual([]);
          open.add(name);
        },
        [`close${name}`]: () => {
          expect(open.has(name), `${name} closed while not open`).toBe(true);
          open.delete(name);
        },
      });
      const actor = createActor(
        viewerMachine.provide({
          actions: {
            ...pair("Sheet"),
            ...pair("Accounts"),
            openMenu: () => {
              expect([...open]).toEqual([]);
              open.add("Menu");
              asks.push("menu");
            },
            closeMenu: ({ event }) => {
              open.delete("Menu");
              replies.push(`menu ${event.type === "menu.pick" ? event.i : -1}`);
            },
            openDialog: () => {
              expect([...open]).toEqual([]);
              open.add("Dialog");
              asks.push("dialog");
            },
            closeDialog: ({ event }) => {
              open.delete("Dialog");
              if (event.type === "dialog.answer") replies.push("dialog");
              else if (event.type === "dialog.gone" || event.type === "closed") asks.pop();
              // a new dialog replaces one the page already let go
              else if (event.type === "dialog") asks.pop();
              else throw new Error(`a dialog left on ${event.type} with no answer`);
            },
          },
        }),
      ).start();
      for (const e of steps) actor.send(e as ViewerEvent);
      const end = actor.getSnapshot() as Snap;
      const still = (end.value as { overlay: string }).overlay;
      // every page ask was answered once, or is still on screen waiting
      const owed = asks.length - replies.length;
      expect(owed).toBe(still === "menu" || still === "dialog" ? 1 : 0);
      actor.stop();
    });
  }
});
