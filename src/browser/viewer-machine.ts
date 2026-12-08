/**
 * The live viewer's states (assets/live-view/viewer.html; Canon SV-24): the session's life, who may
 * drive it, the run's ask, a sign-in in flight, and the one overlay that shows. Pure: the page gives
 * each action its DOM work (`machine.provide`), tests give spies. Bundled into the page by
 * scripts/gen-live-machines.ts.
 */
import { and, assign, not, setup, stateIn } from "xstate";

/** Each transition says how it moves, or why it does not. A test fails one that says neither. */
export type Motion = { motion: string } | { instant: string };

/** a page <select> or alert/confirm/prompt, as the session sends it */
export type PageAsk = { id?: string | number; [k: string]: unknown };

export type ViewerEvent =
  | { type: "hello"; readOnly: boolean }
  | { type: "frame" }
  | { type: "moving"; on: boolean }
  | { type: "closed" }
  | { type: "needs"; why: string | null }
  | { type: "signing"; as: string | null }
  | { type: "accounts.data"; on: boolean }
  | { type: "accounts" }
  | { type: "sheet" }
  | { type: "suggest"; on: boolean }
  | { type: "dismiss" }
  | { type: "menu"; m: PageAsk }
  | { type: "menu.pick"; i: number }
  | { type: "dialog"; m: PageAsk }
  | { type: "dialog.answer"; accept: boolean }
  | { type: "dialog.gone"; id: string | number };

type Ctx = {
  why: string | null;
  as: string | null;
  /** the provider page offers saved accounts */
  accounts: boolean;
  /** the open page dialog, for `dialog.gone` */
  dialog: string | number | null;
};

const ended = stateIn("#viewer.session.ended");
const canEdit = stateIn("#viewer.access.canEdit");
const PAGE_ASKS = {
  // the run's own page waits on these: they win over the person's overlays
  menu: {
    guard: "live",
    target: "menu",
    meta: { motion: "the list fades in 120ms under its field" },
  },
  dialog: {
    guard: "live",
    target: "dialog",
    meta: { motion: "scrim and card fade in 150ms" },
  },
} as const;
/** the person's overlays replace each other; each leaves with its own exit */
const PERSON = {
  sheet: {
    guard: "live",
    target: "sheet",
    meta: { motion: "scrim fades in 160ms; the card scales up 200ms" },
  },
  accounts: {
    guard: "canAccounts",
    target: "accounts",
    meta: { motion: "the list fades and scales in 140ms from the button" },
  },
} as const;

export const viewerMachine = setup({
  types: {} as { context: Ctx; events: ViewerEvent; meta: Motion },
  guards: {
    asks: ({ event }) => event.type === "needs" && !!event.why,
    signs: ({ event }) => event.type === "signing" && !!event.as,
    /** another account: the same name again changes nothing */
    renames: ({ context, event }) =>
      event.type === "signing" && !!event.as && event.as !== context.as,
    readOnly: ({ event }) => event.type === "hello" && event.readOnly,
    movingOn: ({ event }) => event.type === "moving" && event.on,
    movingOff: ({ event }) => event.type === "moving" && !event.on,
    suggestOn: ({ event }) => event.type === "suggest" && event.on,
    suggestOff: ({ event }) => event.type === "suggest" && !event.on,
    accountsGone: ({ event }) => event.type === "accounts.data" && !event.on,
    thisDialog: ({ context, event }) => event.type === "dialog.gone" && event.id === context.dialog,
    offered: ({ context }) => context.accounts && !context.as,
    // after the socket closed nothing new opens: no ask, no sign-in, no page dialog
    live: not(ended),
    asksLive: and(["asks", not(ended)]),
    signsLive: and(["signs", not(ended)]),
    canAccounts: and(["offered", canEdit, not(ended)]),
  },
  actions: {
    // host-given: the page's DOM work
    cover: (_, _p: { text: string; look: "wait" | "ended" }) => {},
    uncover: () => {},
    viewOnly: () => {},
    canEdit: () => {},
    quiet: () => {},
    showNeeds: () => {},
    hideNeeds: () => {},
    showSigning: () => {},
    openSheet: () => {},
    closeSheet: () => {},
    openAccounts: () => {},
    closeAccounts: () => {},
    closeSuggest: () => {},
    openMenu: () => {},
    /** the select's answer: the picked index, -1 for none */
    closeMenu: () => {},
    openDialog: () => {},
    /** the dialog's answer, unless the page took it back */
    closeDialog: () => {},
    keepWhy: assign({ why: ({ event }) => (event.type === "needs" ? event.why : null) }),
    keepAs: assign({ as: ({ event }) => (event.type === "signing" ? event.as : null) }),
    keepAccounts: assign({
      accounts: ({ event }) => event.type === "accounts.data" && event.on,
    }),
    keepDialog: assign({
      dialog: ({ event }) => (event.type === "dialog" ? (event.m.id ?? null) : null),
    }),
  },
}).createMachine({
  id: "viewer",
  type: "parallel",
  context: { why: null, as: null, accounts: false, dialog: null },
  states: {
    session: {
      initial: "connecting",
      states: {
        connecting: {
          entry: { type: "cover", params: { text: "Connecting", look: "wait" } },
          on: {
            frame: {
              target: "live",
              actions: "uncover",
              meta: { motion: "the cover fades out 150ms over the first frame" },
            },
            moving: {
              guard: "movingOn",
              target: "moving",
              meta: { motion: "the cover's words fade in 150ms" },
            },
            closed: {
              target: "ended",
              meta: { motion: "the cover's words fade in 150ms; the mark eases to dim" },
            },
          },
        },
        live: {
          on: {
            moving: {
              guard: "movingOn",
              target: "moving",
              meta: { motion: "the cover fades in 150ms over the page" },
            },
            closed: {
              target: "ended",
              meta: { motion: "the cover fades in 150ms; the bar fades to dim" },
            },
          },
        },
        moving: {
          entry: { type: "cover", params: { text: "Opening a window", look: "wait" } },
          on: {
            moving: {
              guard: "movingOff",
              target: "live",
              actions: "uncover",
              meta: { motion: "the cover fades out 150ms" },
            },
            closed: {
              target: "ended",
              meta: { motion: "the cover's words fade in 150ms; the bar fades to dim" },
            },
          },
        },
        ended: {
          entry: ["quiet", { type: "cover", params: { text: "The session ended", look: "ended" } }],
        },
      },
    },
    access: {
      initial: "unknown",
      states: {
        unknown: {
          on: {
            hello: [
              {
                guard: "readOnly",
                target: "viewOnly",
                actions: "viewOnly",
                meta: { instant: "the hello comes before the first frame: the bar loads this way" },
              },
              {
                target: "canEdit",
                actions: "canEdit",
                meta: { instant: "the hello comes before the first frame: the bar loads this way" },
              },
            ],
          },
        },
        // a watched run stays watched; a hello again changes nothing
        viewOnly: {},
        canEdit: {},
      },
    },
    needs: {
      initial: "idle",
      states: {
        idle: {
          on: {
            needs: {
              guard: "asksLive",
              target: "asking",
              actions: ["keepWhy", "showNeeds"],
              meta: { motion: "the amber bar opens 180ms (grid rows, out-expo)" },
            },
          },
        },
        asking: {
          on: {
            needs: [
              {
                guard: "asks",
                actions: ["keepWhy", "showNeeds"],
                meta: { motion: "the new reason fades in 120ms (the bar's height animates 180ms)" },
              },
              {
                target: "idle",
                actions: ["keepWhy", "hideNeeds"],
                meta: { motion: "the amber bar closes 180ms" },
              },
            ],
            // the run that waited is gone
            closed: {
              target: "idle",
              actions: ["keepWhy", "hideNeeds"],
              meta: { motion: "the amber bar closes 180ms" },
            },
          },
        },
      },
    },
    signin: {
      initial: "idle",
      on: { "accounts.data": { actions: "keepAccounts", meta: { instant: "data only" } } },
      states: {
        idle: {
          on: {
            signing: {
              guard: "signsLive",
              target: "signing",
              actions: ["keepAs", "showSigning"],
              meta: {
                motion: "the label and a spinner fade in 120ms; the pill's width animates 160ms",
              },
            },
          },
        },
        signing: {
          on: {
            signing: [
              {
                guard: "renames",
                actions: ["keepAs", "showSigning"],
                meta: { motion: "the new name fades in 120ms; the pill's width animates 160ms" },
              },
              {
                guard: not("signs"),
                target: "idle",
                actions: ["keepAs", "showSigning"],
                meta: {
                  motion: "'Sign in' and the key fade in 120ms; the pill's width animates 160ms",
                },
              },
            ],
            closed: {
              target: "idle",
              actions: ["keepAs", "showSigning"],
              meta: { motion: "the account button fades out 160ms with the session" },
            },
          },
        },
      },
    },
    overlay: {
      initial: "none",
      on: {
        // nothing stays over an ended session; a page ask owed a reply gets one
        closed: { target: ".none", meta: { motion: "the overlay fades out with its own exit" } },
      },
      states: {
        none: {
          on: {
            ...PAGE_ASKS,
            ...PERSON,
            suggest: {
              guard: and(["suggestOn", not(ended)]),
              target: "suggest",
              meta: { motion: "the list fades in 120ms and drops 3px into place 140ms" },
            },
          },
        },
        suggest: {
          exit: "closeSuggest",
          on: {
            ...PAGE_ASKS,
            ...PERSON,
            suggest: [
              {
                guard: "suggestOff",
                target: "none",
                meta: { motion: "the list fades out 120ms" },
              },
              { meta: { instant: "new rows redraw in place" } },
            ],
          },
        },
        accounts: {
          entry: "openAccounts",
          exit: "closeAccounts",
          on: {
            ...PAGE_ASKS,
            sheet: PERSON.sheet,
            accounts: { target: "none", meta: { motion: "the list fades out 100ms" } },
            dismiss: { target: "none", meta: { motion: "the list fades out 100ms" } },
            "accounts.data": {
              guard: "accountsGone",
              target: "none",
              actions: "keepAccounts",
              meta: { motion: "the list fades out 100ms" },
            },
            signing: {
              guard: "signs",
              target: "none",
              meta: { motion: "the list fades out 100ms as the button turns busy" },
            },
          },
        },
        sheet: {
          entry: "openSheet",
          exit: "closeSheet",
          on: {
            ...PAGE_ASKS,
            sheet: { target: "none", meta: { motion: "scrim and card fade out 120ms" } },
            dismiss: { target: "none", meta: { motion: "scrim and card fade out 120ms" } },
          },
        },
        // the page's own: modal, the person's overlays wait until it is answered
        menu: {
          entry: "openMenu",
          exit: "closeMenu",
          on: {
            "menu.pick": { target: "none", meta: { motion: "the list fades out 120ms" } },
            menu: {
              target: "menu",
              reenter: true,
              meta: { motion: "the old list fades out 120ms as the new one fades in" },
            },
            dialog: PAGE_ASKS.dialog,
          },
        },
        dialog: {
          entry: ["keepDialog", "openDialog"],
          exit: "closeDialog",
          on: {
            "dialog.answer": { target: "none", meta: { motion: "scrim and card fade out 150ms" } },
            "dialog.gone": {
              guard: "thisDialog",
              target: "none",
              meta: { motion: "scrim and card fade out 150ms" },
            },
            dialog: {
              target: "dialog",
              reenter: true,
              meta: { motion: "the old card fades out 150ms as the new one fades in" },
            },
          },
        },
      },
    },
  },
});
