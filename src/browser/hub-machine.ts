/**
 * The hub's states (assets/live-view/hub.html; Canon SV-24): the sidebar flyout, the one overlay
 * (a popover or the keys sheet), a resize drag and the explorer. Geometry stays in the page; the
 * machine holds the phase. Pure: the page gives each action its DOM work. WA-1630.
 */
import { and, assign, not, raise, setup, stateIn } from "xstate";
import type { Motion } from "./viewer-machine.js";

/** the hub's four popovers; the browser already lets one show at a time */
export type Pop = "menu" | "xpmenu" | "filter" | "display";
const POPS: Pop[] = ["menu", "xpmenu", "filter", "display"];

export type HubEvent =
  /** hover, focus or a timer: open or close the flyout */
  | { type: "peek"; on: boolean }
  /** ⌘\ in a narrow window */
  | { type: "pin" }
  /** the sidebar mode or the window width changed */
  | { type: "side" }
  /** a popover's `toggle` */
  | { type: "pop"; which: Pop; open: boolean }
  /** ⌘/ or the keys button; `wait`: a pane may send its groups first */
  | { type: "keys"; wait: boolean }
  /** a pane's groups, or its own ⌘/ */
  | { type: "keys.groups"; groups: unknown[] }
  | { type: "keys.close" }
  | { type: "grip.down"; e: unknown }
  | { type: "corner.down"; e: unknown }
  | { type: "drag.end"; commit: boolean }
  | { type: "blur" }
  | { type: "xp"; on: boolean }
  | { type: "esc" };

type Ctx = { groups: unknown[] };

const dragging = not(stateIn("#hub.drag.idle"));
const sheet = stateIn("#hub.overlay.keys.shown");
const explorer = stateIn("#hub.explorer.open");
/** an open popover takes Esc itself (light dismiss): one Esc, one thing */
const popped = stateIn("#hub.overlay.popover");
/** the sidebar menu holds the flyout open */
const held = stateIn("#hub.overlay.popover.menu");

const SHUT = { type: "shutFlyout", params: { animate: true } } as const;
const SNAP = { type: "shutFlyout", params: { animate: false } } as const;
/** the flyout takes its menu with it (hub.html shutFlyout) */
const MENU_GOES = "menuGoes" as const;
/** the flyout shuts at once: the room re-lays out under it */
const flyoutSnaps = {
  side: {
    target: "closed",
    actions: [SNAP, MENU_GOES],
    meta: { instant: "the mode changes the room; the panes sweep" },
  },
  "grip.down": {
    target: "closed",
    actions: [SNAP, MENU_GOES],
    meta: { instant: "the grip takes the sidebar's width 1:1" },
  },
} as const;
const flyoutShuts = {
  peek: {
    guard: and(["off", not(held)]),
    target: "closed",
    actions: SHUT,
    meta: { motion: "the clip closes 150ms" },
  },
  esc: {
    guard: and([not(dragging), not(sheet), not(explorer), not(popped)]),
    target: "closed",
    actions: SHUT,
    meta: { motion: "the clip closes 150ms" },
  },
  xp: {
    guard: and(["on", not(held)]),
    target: "closed",
    actions: SHUT,
    meta: { motion: "the clip closes 150ms as the explorer fades in" },
  },
} as const;

/** a drag or the sheet refuses a popover: the browser opened it, the page shuts it */
const refuse = {
  guard: "opens",
  actions: "closePop",
  meta: { instant: "refused: a drag or the keys sheet holds the hub" },
} as const;
const openKeys = [
  {
    guard: and(["waits", not(dragging)]),
    target: "#hub.overlay.keys.waiting",
    meta: { instant: "nothing shows for up to 150ms while the pane sends its keys" },
  },
  {
    guard: not(dragging),
    target: "#hub.overlay.keys.shown",
    meta: { motion: "scrim fades in 160ms; the card scales up 200ms" },
  },
] as const;
const groupsIn = {
  guard: not(dragging),
  target: "#hub.overlay.keys.shown",
  actions: "keepGroups",
  meta: { motion: "scrim fades in 160ms; the card scales up 200ms" },
} as const;
/** a drag takes the hub: an open popover or sheet goes first */
const dragClears = {
  "grip.down": { target: "#hub.overlay.none", meta: { instant: "the pointerdown dismisses it" } },
  "corner.down": { target: "#hub.overlay.none", meta: { instant: "the pointerdown dismisses it" } },
} as const;

/** a popover state: its close, or the next popover the browser swapped in */
const popState = (which: Pop) => ({
  on: {
    pop: [
      {
        guard: { type: "closes" as const, params: { which } },
        target: "#hub.overlay.none",
        meta: { instant: "the browser plays the popover's exit" },
      },
      ...POPS.filter((p) => p !== which).map((p) => ({
        guard: { type: "opensThis" as const, params: { which: p } },
        target: `#hub.overlay.popover.${p}`,
        meta: { instant: "the browser swapped one popover for the next" },
      })),
    ],
  },
});

export const hubMachine = setup({
  types: {} as { context: Ctx; events: HubEvent; meta: Motion },
  guards: {
    on: ({ event }) => (event.type === "peek" || event.type === "xp") && event.on,
    off: ({ event }) => event.type === "peek" && !event.on,
    opens: ({ event }) => event.type === "pop" && event.open,
    opensThis: ({ event }, p: { which: Pop }) =>
      event.type === "pop" && event.open && event.which === p.which,
    closes: ({ event }, p: { which: Pop }) =>
      event.type === "pop" && !event.open && event.which === p.which,
    waits: ({ event }) => event.type === "keys" && event.wait,
    commit: ({ event }) => event.type === "drag.end" && event.commit,
  },
  actions: {
    // host-given: the page's DOM work
    openFlyout: () => {},
    shutFlyout: (_, _p: { animate: boolean }) => {},
    /** shut the popover named in the event */
    closePop: () => {},
    /** shut whatever popover is open */
    hidePops: () => {},
    showKeys: () => {},
    hideKeys: () => {},
    startGrip: () => {},
    endGrip: (_, _p: { keep: boolean }) => {},
    startCorner: () => {},
    endCorner: (_, _p: { keep: boolean }) => {},
    shutExplorer: () => {},
    keepGroups: assign({
      groups: ({ event }) => (event.type === "keys.groups" ? event.groups : []),
    }),
    dropGroups: assign({ groups: () => [] }),
    menuGoes: raise({ type: "pop", which: "menu", open: false }),
  },
}).createMachine({
  id: "hub",
  type: "parallel",
  context: { groups: [] },
  states: {
    flyout: {
      initial: "closed",
      states: {
        closed: {
          on: {
            peek: {
              guard: and(["on", not(dragging)]),
              target: "peek",
              actions: "openFlyout",
              meta: { motion: "the clip opens 180ms" },
            },
            pin: {
              guard: not(dragging),
              target: "pinned",
              actions: "openFlyout",
              meta: { motion: "the clip opens 180ms" },
            },
          },
        },
        peek: {
          on: {
            ...flyoutShuts,
            ...flyoutSnaps,
            pin: { target: "pinned", meta: { instant: "already open; now it stays" } },
          },
        },
        pinned: {
          on: {
            ...flyoutShuts,
            ...flyoutSnaps,
            pin: {
              target: "closed",
              actions: [SHUT, MENU_GOES],
              meta: { motion: "the clip closes 150ms" },
            },
          },
        },
      },
    },
    overlay: {
      initial: "none",
      states: {
        none: {
          on: {
            pop: POPS.map((p) => ({
              guard: and([{ type: "opensThis", params: { which: p } }, not(dragging)]),
              target: `popover.${p}`,
              meta: { instant: "the browser plays the popover's entry" },
            })),
            keys: openKeys,
            "keys.groups": groupsIn,
          },
        },
        popover: {
          initial: "menu",
          on: {
            // ⌘/ over a menu: the menu goes, the sheet comes (William, 12-08)
            keys: openKeys.map((t) => ({ ...t, actions: "hidePops" })),
            // a click on a queue row: the browser light-dismisses the menu first
            xp: {
              target: "#hub.overlay.none",
              actions: "hidePops",
              meta: { instant: "the click outside dismisses it" },
            },
            "keys.groups": { ...groupsIn, actions: ["hidePops", "keepGroups"] },
            ...dragClears,
          },
          states: Object.fromEntries(POPS.map((p) => [p, popState(p)])),
        },
        keys: {
          initial: "waiting",
          exit: ["hideKeys", "dropGroups"],
          on: {
            keys: { target: "none", meta: { motion: "scrim and card fade out 120ms" } },
            "keys.close": { target: "none", meta: { motion: "scrim and card fade out 120ms" } },
            pop: refuse,
            ...dragClears,
          },
          states: {
            waiting: {
              after: {
                150: {
                  target: "shown",
                  meta: { motion: "scrim fades in 160ms; the card scales up 200ms" },
                },
              },
              on: {
                // nothing shows yet: a second ⌘/ or a close just cancels it
                keys: { target: "#hub.overlay.none", meta: { instant: "nothing shows yet" } },
                "keys.close": {
                  target: "#hub.overlay.none",
                  meta: { instant: "nothing shows yet" },
                },
                "keys.groups": {
                  target: "shown",
                  actions: "keepGroups",
                  meta: { motion: "scrim fades in 160ms; the card scales up 200ms" },
                },
              },
            },
            shown: {
              entry: "showKeys",
              on: {
                // the pane's own ⌘/ shuts it
                "keys.groups": {
                  target: "#hub.overlay.none",
                  meta: { motion: "scrim and card fade out 120ms" },
                },
                esc: {
                  guard: not(dragging),
                  target: "#hub.overlay.none",
                  meta: { motion: "scrim and card fade out 120ms" },
                },
              },
            },
          },
        },
      },
      on: {
        // a drag holds the hub: nothing opens over it
        pop: { ...refuse, guard: and(["opens", dragging]) },
      },
    },
    drag: {
      initial: "idle",
      states: {
        idle: {
          on: {
            "grip.down": {
              target: "grip",
              actions: "startGrip",
              meta: { instant: "the sidebar follows the pointer 1:1" },
            },
            "corner.down": {
              target: "corner",
              actions: "startCorner",
              meta: { instant: "the panes follow the pointer 1:1" },
            },
          },
        },
        grip: {
          on: {
            "drag.end": [
              {
                guard: "commit",
                target: "idle",
                actions: { type: "endGrip", params: { keep: true } },
                meta: { motion: "(a width past a limit eases back to it, 200ms)" },
              },
              {
                target: "idle",
                actions: { type: "endGrip", params: { keep: false } },
                meta: { motion: "the sidebar eases back 200ms (its width, when full)" },
              },
            ],
            blur: {
              target: "idle",
              actions: { type: "endGrip", params: { keep: false } },
              meta: { motion: "the sidebar eases back 200ms (its width, when full)" },
            },
            esc: {
              target: "idle",
              actions: { type: "endGrip", params: { keep: false } },
              meta: { motion: "the sidebar eases back 200ms (its width, when full)" },
            },
          },
        },
        corner: {
          on: {
            "drag.end": [
              {
                guard: "commit",
                target: "idle",
                actions: { type: "endCorner", params: { keep: true } },
                meta: { instant: "the panes stand at their new boxes already" },
              },
              {
                target: "idle",
                actions: { type: "endCorner", params: { keep: false } },
                meta: { motion: "the panes sweep back to their boxes" },
              },
            ],
            blur: {
              target: "idle",
              actions: { type: "endCorner", params: { keep: false } },
              meta: { motion: "the panes sweep back to their boxes" },
            },
            esc: {
              target: "idle",
              actions: { type: "endCorner", params: { keep: false } },
              meta: { motion: "the panes sweep back to their boxes" },
            },
          },
        },
      },
    },
    explorer: {
      initial: "shut",
      states: {
        shut: {
          on: {
            xp: {
              guard: "on",
              target: "open",
              meta: { motion: "the explorer fades in over the stage" },
            },
          },
        },
        open: {
          on: {
            xp: { guard: not("on"), target: "shut", meta: { motion: "the explorer fades out" } },
            esc: {
              guard: and([not(dragging), not(sheet), not(popped)]),
              target: "shut",
              // the page's own xp off then finds it shut
              actions: "shutExplorer",
              meta: { motion: "the explorer fades out" },
            },
          },
        },
      },
    },
  },
});
