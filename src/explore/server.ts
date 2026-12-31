/**
 * Explore mode: one browser stays open on a site and takes commands one
 * at a time over loopback, so a flow can be mapped in seconds per step
 * instead of a full run per miss. Every act that succeeds is journaled
 * as a recorder `Action`, so `save` writes a recording the compiler
 * already understands. The person at the keyboard may be a model.
 *
 * The socket drives a signed-in browser, so it is loopback only and every
 * request carries the bearer token the CLI leaves in an owner-only file
 * (`tokenFileFor(port)`) for the session's life. What comes back is
 * masked like a transcript (tokens, keys) unless a command asks for raw.
 */

import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { type CredentialStore, keyId, parseKeyAddress, type SecretAudit } from "credvault";
import type { Locator, Page, Response } from "playwright";
import type { z } from "zod";
import { writeRecords } from "../agent/records.js";
import { pageWords } from "../auth/codes.js";
import { seedInCalls, seedOnPage } from "../auth/enroll.js";
import { SecretLeak, urlWithoutQuery } from "../auth/guard.js";
import { credentialFor } from "../auth/login.js";
import { codeAddress, type SecretValues } from "../auth/signup.js";
import { SITE_LOGINS } from "../auth/sites.js";
import { articleText } from "../browser/article.js";
import { blockOfCaptcha } from "../browser/blocks.js";
import { type CaptchaOutcome, failCode } from "../browser/captcha/index.js";
import { takeShot } from "../browser/capture.js";
import { cardMask, cardShown } from "../browser/card-mask.js";
import { cleanStrings } from "../browser/clean-text.js";
import { CodeFailed, type CodeStore, planScope, runCode } from "../browser/code.js";
import { dialogsOf, watchDialogs } from "../browser/dialogs.js";
import { runInEveryDocument } from "../browser/doc-scripts.js";
import { fetchFile } from "../browser/download.js";
import { watchDownloads } from "../browser/downloads.js";
import { collectWhenIdle, holdCollect } from "../browser/driver-memory.js";
import type { FenceHops } from "../browser/engines.js";
import { extrasOf } from "../browser/extras.js";
import { handsLog } from "../browser/film.js";
import {
  type BrowserFlow,
  chooseForm,
  chooseOption,
  defineFlow,
  type FilePayload,
  type FlowPage,
  type FlowRunner,
  flowRunner,
  type Op,
  pageWide,
  type RunnerOptions,
  seedOf,
} from "../browser/flow.js";
import { ariaWithFrames, captchaInView, withFrame } from "../browser/frames.js";
import { freshSeed, handsFor, seeded, type Typed } from "../browser/human/index.js";
import { layoutText } from "../browser/layout.js";
import type { LiveTerm } from "../browser/live-term.js";
import { liveViewOf } from "../browser/live-view.js";
import { type Hints, locate, locateAll, textOf } from "../browser/locate.js";
import {
  fenceNavigations,
  type HostRule,
  outsideSession,
  urlAllowed,
} from "../browser/nav-fence.js";
import {
  callName,
  diffHtml,
  diffShapes,
  exploreNetworkOn,
  findText,
  groupRows,
  htmlForFile,
  isPersonalProfile,
  MAX_BODY_BYTES,
  MAX_ROWS,
  NETWORK_OFF,
  type NetRow,
  parseRows,
  pickPath,
  redactUrl,
  shapes,
} from "../browser/network.js";
import { pageErrorLog } from "../browser/page-errors.js";
import { compareProofs, type Proof, proofFlags, proofPage } from "../browser/page-proof.js";
import { checkRows, type RecordsOp, type Row, readRecords } from "../browser/records.js";
import { snapshotPage } from "../browser/repair.js";
import { lookAt, type PageLook, urlShape } from "../browser/screens.js";
import { holdsSecret, secret } from "../browser/secrets.js";
import {
  type BrowserOptions,
  blockOn,
  bodyText,
  looksLikeWall,
  NeedsHuman,
  ProxyCapped,
  type Wall,
} from "../browser/session.js";
import { memoryDir, readMemory, recall, rememberCalls } from "../browser/site-memory.js";
import type { KeyKeeper } from "../deps/keys.js";
import type { SendJournal } from "../sites/send-journal.js";
import { actKind, refusedFields, tabWaiter } from "./act-outcome.js";
import { checkFill, checkSelect, kindOf } from "./control-kind.js";
import { ONCE_CLICK, onceEnd, onceStart } from "./once.js";
import { pasteInto, pasteRefusal } from "./paste.js";
import { pageChange, steering } from "./steer.js";
import { AmbiguousTarget, oneTarget } from "./target-matches.js";
import { commandId, onceOf, SENT_KEEP, withRepeat } from "./wire.js";

export { type PageChange, pageChange } from "./steer.js";
export { commandId, withRepeat } from "./wire.js";

import { releasePort } from "../app/ports.js";
import { scrollAndSettle } from "../browser/page-scroll.js";
import { pageCall, pageRunData, pageRunDataOn, pageWait } from "../browser/page-world.js";
import { windowBounds, windowPlace } from "../browser/window-bounds.js";
import { type Held, heldOther, replaceQuestion, type SecretSink, valueMark } from "../deps/sink.js";
import { desktopAnswer } from "../desktop/answer.js";
import { desktopHands } from "../desktop/hands.js";
import { localDesktop } from "../desktop/mac.js";
import type { Desktop } from "../desktop/types.js";
import type { Effects } from "../engine/effects.js";
import { memoryEffects } from "../engine/memory.js";
import {
  advance,
  applyAnswer,
  KEYS,
  nextStep,
  type OpenGate,
  outcomeOf,
  type Results,
  type RunStatus,
} from "../engine/run.js";
import type { AnyWorkflow } from "../engine/workflow.js";
import { errorOf } from "../errors.js";
import {
  describeFile,
  type FileLine,
  type FileRecord,
  type FileStore,
  fileLine,
  filePayload,
  fileRef,
  filesInSets,
} from "../files/store.js";
import {
  type Approval,
  type Approver,
  activates,
  amountNear,
  chargesNow,
  type PaneAsk,
  PaymentFlowYes,
  PaymentGate,
  PendingApprovals,
  paymentAmount,
  paymentFlowOf,
  paymentGate,
  scriptActs,
} from "../gates/payment.js";
import type { Amount } from "../gates/spend.js";
import type { Llm } from "../llm/types.js";
import { bankCodeSecret, codeWindowOpen } from "../money/bank-code.js";
import { type Charge, type Receipt, receiptOutcome, stillAsking } from "../money/charges.js";
import {
  ADDRESS_FIELDS,
  type Address,
  type BillingContacts,
  type BillingKind,
  billingKind,
  type Contacts,
  type DatePart,
  dateForms,
  holdsBilling,
  optionFits,
  type Profile,
  profileField,
  profileSecret,
} from "../money/profile.js";
import {
  type Card,
  cardEnding,
  cardField,
  cardSecret,
  describeCard,
  RECURRING,
} from "../money/wallet.js";
import { type RawAction, redactRaw } from "../recorder/browser.js";
import { OBSERVER_SCRIPT, PAGE_ERRORS_SCRIPT } from "../recorder/observer.js";
import {
  looksLikeSecretField,
  looksLikeSecretValue,
  REDACTED,
  redactAria,
  redactRow,
  redactText,
} from "../recorder/redact.js";
import { isEmpty, keepScript, onlyLooked, scriptDoes } from "../recorder/scripts.js";
import { saveRecording } from "../recorder/store.js";
import type { Action, LocatorHints, Recording } from "../recorder/types.js";
import { type Capture, captureFor } from "../runs/capture.js";
import { type CaptchaRow, machine, type RunLog, type RunOutcome, runLog } from "../runs/log.js";
import { missCause, targetOf } from "../runs/success.js";
import { accountIn, compiledDeps, platformOf } from "../workflows/compiled-deps.js";
import { loginName, loginWorkflows, PAGE_LOGIN } from "../workflows/logins.js";
import {
  findable,
  find as findTools,
  type LoginAccount,
  loginAccounts,
  signature,
  sitesOfHost,
  sitesTree,
  type Tool,
  toolkitFor,
  toolsOf,
} from "../workflows/toolkit.js";
import { originOf, pageFence } from "./boundary.js";
import { codeVersion, skewWatch } from "./code-version.js";
import { readCommand } from "./command-input.js";
import {
  type Command,
  KEEPS_LOAD,
  LOOK_ONLY,
  LOOKED_AT,
  LOOKS,
  ONE_TARGET,
  placeHint,
  type targetSchema,
  toLocatorHints,
  UNBATCHABLE,
  WAITS_FOR_CONTROL,
  WHOLE_PAGE,
} from "./commands.js";
import { compactValue } from "./compact.js";
import { fitText, keepWhole } from "./fit.js";
import { type Journaled, nextShot, readJournal } from "./journal.js";
import { DEFAULT_IDLE_MINUTES, leaseMs } from "./lease.js";
import {
  type Box,
  marksFor,
  missed,
  missText,
  pointHints,
  refHints,
  StaleMark,
  scrollOf,
} from "./marks.js";
import { handColour, type OverlayDeps, overlayFor, scriptOf, traceRow } from "./overlay.js";
import { scanScripts } from "./script-scan.js";
import { pageRead, readSends, watchSends } from "./sends.js";
import {
  applyKeep,
  askLine,
  type HeldSignIn,
  type KeepPlan,
  planKeep,
  signInHolder,
  siteFor,
} from "./sign-in-keep.js";
import { shotDiff, sinceStore } from "./since.js";
import { notesBySite, siteNotesFor } from "./site-notes.js";

export { type Command, commandSchema, placeHint } from "./commands.js";
export { journalFileFor, readJournal, tokenFileFor } from "./journal.js";

/** How long one yes to pay on a host lasts. */
/** A tool as an answer lists it: what to send `flow`. */

const FLOW_MS = 30 * 60_000;
/** A panel approval waits as long as a phone one (`askOverChannel`). */
const PANE_ASK_MS = 30 * 60_000;
/** code_eval answer chars before compaction (~5k tokens). */
const EVAL_LIMIT = 20_000;
/** Page text read whole before compaction; past this a page is not text. */
const WHOLE_TEXT = 2_000_000;

/** A `code` command stops after this long: a loop that never ends. */
const CODE_MS = 30 * 60_000;
/** In Chrome after ⌘⇧O: the idle close waits this long for Bring back. */
const MOVED_IDLE_MS = 8 * 3_600_000;
/** How long a spending click's page gets to say paid or declined before it counts as no charge. */
const SETTLE_MS = Number(process.env.EXPLORE_CHARGE_SETTLE_MS ?? 60_000);
/** How long they look for a control in frames that have not finished loading. */
const FRAME_MS = 5_000;
/** How long the whole-page measure may take before the row goes without it. */
const FULL_MS = 1_500;

const HAND_GRACE_MS = 750;
/** The vault's key at an address; a keep with `key` needs the vault. */
async function vaultKey(keeper: KeyKeeper | undefined, address: string) {
  if (!keeper) throw new Error("keep: no key vault here; keep under an env name alone");
  return keeper.get(address);
}

/**
 * Where an act left the page, short: an OAuth URL runs to 2 KB, and every
 * act and batch step repeats it. The path stays, a long query does not;
 * `{"cmd":"url"}` still answers the whole thing.
 */
export function shortUrl(u: string): string {
  if (u.length <= 160) return u;
  const q = u.indexOf("?");
  return q >= 0 && q <= 150 ? `${u.slice(0, q)}?…` : `${u.slice(0, 150)}…`;
}

/** An answer with its `url` fields short (the top one and each batch step's). */
function leanUrls(answer: unknown): unknown {
  if (!answer || typeof answer !== "object") return answer;
  const a = answer as Record<string, unknown>;
  const step = (d: unknown) =>
    d && typeof d === "object" && typeof (d as { url?: unknown }).url === "string"
      ? { ...d, url: shortUrl((d as { url: string }).url) }
      : d;
  return {
    ...(step(a) as object),
    ...(Array.isArray(a.done) ? { done: a.done.map(step) } : {}),
  };
}

/** Captcha solves a page gets (`open`'s own included) before it goes to a person. */
const CAPTCHA_TRIES = 2;
const TO_PERSON = "a person: say what the step is and wait";
/** Commands that answer their own captcha: no second look after them. */
const CAPTCHA_SELF = new Set<Command["cmd"]>(["open", "captcha", "flow"]);

/** Platforms whose sign-in in a new browser profile asks the owner's phone (Google: "Is it you?"). */
const OWN_PROFILE_ONLY: ReadonlySet<string> = new Set(["google"]);

/**
 * Why `site`'s sign-in as `account` is refused in `session`'s profile, or null.
 * WA-1573: a careers task signed Gmail into the navyfederal profile for a code; Google pushed William's phone.
 */
export function foreignSignIn(session: string, site: string, account?: string): string | null {
  const platform = credentialFor(SITE_LOGINS, site).split("@")[0] ?? site;
  if (!OWN_PROFILE_ONLY.has(platform)) return null;
  const name = account ?? credentialFor(SITE_LOGINS, site);
  const [row] = loginAccounts(session, platform, SITE_LOGINS, [{ name, username: "", roles: [] }]);
  if (row?.profile) return null;
  return `${site}: ${name} signs in only in its own browser profile, never in ${session}: Google sees a new device and asks William's phone. An emailed code: place{"secret":"code"} or "code@<address>"`;
}

/** A wall for the agent: a sign-in wall names the site's `<site>-login` tool (the provider's on its products). */
export function wallAnswer(wall: Wall | null, url: string): (Wall & { signIn?: string }) | null {
  if (!wall || wall.kind === "captcha") return wall;
  const host = URL.canParse(url) ? new URL(url).host : "";
  const site = sitesOfHost(host, SITE_LOGINS, []).find((s) =>
    SITE_LOGINS.some((l) => l.site === s),
  );
  return site ? { ...wall, signIn: loginName(site) } : wall;
}

export interface ExploreOptions {
  site: string;
  browser: BrowserOptions;
  recordingsDir: string;
  port: number;
  /** The runner's login hook: a wall on `open` is signed through with stored credentials. */
  login?: RunnerOptions["login"];
  /**
   * Which walls `open` signs through. `url` (default): only the login page; a wall the text
   * suggests goes back to the driver, who runs `<site>-login`. `any`: a driver with no `flow`
   * command (the headless agent).
   */
  signInOn?: "url" | "any";
  /** Delays around acts; null (the default) answers a console at once, an agent passes human pace. */
  pace?: RunnerOptions["pace"];
  /** How long an act waits for its control before it misses; default 10 s. */
  actTimeoutMs?: number;
  /** Captcha walls: checkboxes by hand, pictures when the eyes see. */
  captcha?: RunnerOptions["captcha"];
  /** The desktop `os` acts run on; this Mac by default, none on a headless host. */
  desktop?: Desktop;
  /** Draw the overlay (ref boxes, the act's target, the agent's goal and thought); default: when headed. */
  overlay?: boolean;
  /** The overlay's window and geometry (tests); default the native host. */
  overlayDeps?: OverlayDeps;
  /** Only commands that read the page or go to a URL (`LOOK_ONLY`); the rest are refused. */
  lookOnly?: boolean;
  /** Hosts the top frame may load (`browser/nav-fence`); any other navigation fails unsent. Absent: any. */
  allowHosts?: HostRule;
  /** This session's hop mode off Chromium (`--fence-hops`); absent: the browser's (`FENCE_HOPS`). */
  fenceHops?: FenceHops;
  /**
   * Compiled workflows the `flow` command may run on this page: by name, the plan with its saved
   * defaults under what the command gives, the key vault a key-minting flow keeps into. Absent: refused.
   */
  workflows?: {
    get(name: string): Promise<AnyWorkflow | null>;
    /** What `tools` and each new site's answer list; absent: legs only. */
    list?(): Promise<readonly AnyWorkflow[]>;
    plan(name: string, given: Record<string, unknown>): Promise<Record<string, unknown>>;
    keys?: KeyKeeper;
  };
  /**
   * The stored accounts on a login's platform (names, users, roles; never a secret): a sign-in
   * wall and a `<site>-login` tool list them, so the agent picks one. Absent: not listed.
   */
  accounts?: (
    platform: string,
  ) => Promise<readonly { name: string; username: string; roles: readonly string[] }[]>;
  /** Writes `records` code when the command sends none; absent: `records` needs `code`. */
  llm?: Llm | null;
  /** Where `keep` puts a secret read off the page (.env locally, SSM in prod). */
  sink?: SecretSink;
  /** The login store `seed` seals an authenticator seed into. Absent: refused. */
  credentials?: Pick<CredentialStore, "get" | "put"> & Partial<Pick<CredentialStore, "list">>;
  /** What `place` may fill by name; without it `place` is refused. */
  secrets?: SecretValues;
  /** Hosts a placed secret (by name) may land on; any other host refuses the `place`. Absent: any. */
  secretHosts?: (host: string, secret: string) => boolean;
  /**
   * The wallet, where there is one (the Mac): `place{secret:"card.<field>"}`
   * (or `card@<label>.<field>`) picks the card for this host, and a person says
   * yes once per card and host before any of it lands. Absent: refused.
   */
  cards?: (o: {
    host: string;
    label: string | null;
    subscription: boolean;
  }) => Promise<Card & { billing?: Address; tell?: Contacts; taxId?: string }>;
  /**
   * The code the card's bank texted to confirm a payment (3-D Secure), newest
   * numeric text received at or after `since`, from the paired phone (the Mac).
   * `place{secret:"card.code"}` uses it, only on a flow a person said yes to
   * and within 10 min of the card landing. Absent: refused.
   */
  cardCode?: (since: Date) => Promise<string | null>;
  /**
   * A yes given ahead (`spend --grant <site>`) that covers this site's payments
   * now: counts as the payment yes for `card.code`, as it answers the card's ask.
   */
  grantedAhead?: (site: string) => boolean;
  /**
   * The owner's profiles, where they live (the Mac): `place{secret:"profile.<field>"}`
   * (or `profile@<id>.<field>`) fills one of its fields, such as `taxId` on a
   * billing page. Id null: the only profile. Absent: refused.
   */
  profiles?: (id: string | null) => Promise<Profile | null>;
  /**
   * Stored files, where they live (the Mac): `upload{files:["file:<name>"]}` puts one on the
   * page from memory (a paper after a person says yes once per file and host), `read_file`
   * gives a doc's text. Absent: refused.
   */
  files?: Pick<FileStore, "list" | "get" | "sets">;
  /** Named sets (`--files <set>`) the session starts with; any file may still be used by name. */
  fileSets?: string[];
  /**
   * Which card each host was given: written when a card is placed, read when a
   * site charges the card it keeps, so every charge names its card's ending.
   */
  cardsOnFile?: {
    placed(row: { at: string; site: string; host: string; card: string }): Promise<unknown>;
    on(host: string): Promise<string | null>;
  };
  /** Each spending click a person said yes to, with its receipt page: texted, emailed, written down. */
  charges?: (c: Charge, r: Receipt, tell?: Contacts) => Promise<string[]>;
  /** Where every `place` is recorded (allowed or refused); never the value. */
  audit?: SecretAudit;
  /**
   * Who says yes to a billing field or a button that spends. Without one
   * such acts are refused: money is never a session's own call.
   */
  approve?: Approver;
  /** A money act a flow's yes covers: false refuses it (the hard ceiling); asks nobody (`coveredSpend`). */
  covered?: (a: Approval) => Promise<boolean>;
  /** Where payment-flow yeses are kept across restarts; tests pass their own. */
  yesFile?: string;
  /**
   * Where the bearer token is written (owner-only) for the session's life, so a
   * shell beside the process reads it instead of a log: see `tokenFileFor`.
   */
  tokenFile?: string;
  /**
   * Minutes with no command (and no page load) before the session closes
   * itself, browser and all; four times that while paused. 0 = never.
   * A session nobody closed held its browser open for days.
   */
  idleMinutes?: number;
  /**
   * Bring back (`explore` from the CLI): after ⌘⇧O the server stays, holds the hub's
   * "In Chrome" row and refuses acts; `start` runs `autobrowse bring-back <port>`, which reruns
   * `argv` (this command line) live on the same port.
   */
  bringBack?: { argv: string[]; start: () => void };
  /**
   * Bring back: tabs to open behind the first page, in order. A person's tabs: never closed
   * as a step's tab.
   */
  tabs?: string[];
  /**
   * Every journaled act is appended here as it lands. A session that dies
   * (a crash, the browser gone, idle) loses nothing: the next one given the
   * same file starts with that journal and knows the page it ended on
   * (`resumedFrom`). Only `close` removes it.
   */
  journalFile?: string;
  /**
   * One-time acts (designs/2026-12-10-task-resume.md R3): a command with an id and `"once": true`
   * is kept here (start, submitted on disk before the act, the verdict after), so a later session
   * never repeats it unchecked. Set: a click that reads submit, send or pay without the mark is refused.
   */
  once?: SendJournal;
  /**
   * The Claude Code session that started it. `session` goes in the info file: `autobrowse stop`
   * with no port finds its own. `alive` false (that Claude exited): nobody is left to drive, so
   * the lease drops to `TAKE_IDLE_MINUTES`; a person at the window keeps it by loading pages.
   */
  owner?: { session?: string; alive?: () => boolean };
  /**
   * Where run history goes (`runs/<site>/<run>.jsonl`, src/runs/log.ts): every
   * command with what its answer cost the caller, every act with the page it
   * was done on, how it ended. Kept for good; walks are built from it.
   * Absent: no history.
   */
  runs?: string;
  /** Who drives, for the history: `console` (the default: a CLI or Claude Code over the socket), `agent:<model>`. */
  driver?: string;
  /** The first run's goal, when the caller knows it at the start. */
  goal?: string;
  /**
   * A run a person acted in by hand ended (not a `teach` session, not failed, not resumable):
   * teach on by default builds a draft walk from it (designs/2026-10-05-teach-mode.md).
   */
  onHandRun?: (r: { site: string; run: string; outcome: RunOutcome; acts: number }) => void;
  /** JS source strings run in every document via runInEveryDocument (presets). */
  initScripts?: string[];
  now?: () => number;
}

/** After a sign-in's submit and load: time for the site to show the next page or its error. */
const SIGN_IN_SETTLE_MS = 2500;

export { DEFAULT_IDLE_MINUTES };

/** Beside a token file, `explore-<port>.json`: who serves the port. Its mtime is the last command. */
export interface ExploreInfo {
  port: number;
  /** The process serving it (the browser is its child). */
  pid: number;
  site: string;
  /** `console`, `person` (teach), `agent:<model>`. */
  driver: string;
  /** No idle close (`--hold`, teach): someone must stop it. */
  held: boolean;
  startedAt: string;
  /** Its journal: where `stop` leaves the verdict of a session it had to kill. */
  journal?: string;
  /** The Claude Code session that started it (`ExploreOptions.owner`). */
  session?: string;
  /** The code it runs (`codeVersion`): a HEAD sha, or `v<version>` from npm. */
  version?: string;
  /** ⌘⇧O moved it to Chrome; `autobrowse bring-back <port>` reruns `argv` live. */
  moved?: { profileDir: string; urls: string[]; argv: string[] };
}

export interface Explorer {
  port: number;
  /** Every request carries this as `Authorization: Bearer …`; the socket drives a signed-in browser. */
  token: string;
  /** The same commands, in process: what an agent in this process calls; it waits on a payment gate. */
  exec(command: Command): Promise<unknown>;
  /** True between `pause` and `resume`; an agent waits on `resumed()` before its next step. */
  paused(): boolean;
  resumed(): Promise<void>;
  /** Resolves when `close` arrives or the browser goes away. */
  done: Promise<void>;
  /** What a dead session's journal carried in: its acts and the page it ended on. */
  resumedFrom: { acts: number; url: string | null } | null;
  /** The run the history is writing now; null without `runs` or between `done` and the next command. */
  runId(): string | null;
  /** The files the session started with (`fileSets`). */
  files: FileLine[];
  /** The driver's open `human` ask, till its next command; null when none. */
  humanAsk(): { why: string; at: number } | null;
  /** The live view's Claude terminal (`browser/live-term`): a task's tmux session; null takes it away. No live view: nothing. */
  terminal(t: LiveTerm | null): void;
  /** Sign-ins typed by hand nobody answered for yet (no overlay): where each would go. Never the value. */
  heldSignIns(): Promise<KeepPlan[]>;
  /** Store one of those, by its planned name (a person said yes at a terminal). */
  keepSignIn(name: string): Promise<boolean>;
}
export type ExploreCommand = Command;

/**
 * After an act: a page it navigated to loads, then the network goes quiet or the
 * DOM stops changing for 500 ms, whichever comes first, at most 1.5 s. Live apps
 * (LinkedIn, Facebook, X) poll forever and never reach networkidle, but stop
 * redrawing; the next command's locator waits for its own control anyway.
 */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => undefined);
  const idle = page.waitForLoadState("networkidle", { timeout: 1_500 }).catch(() => undefined);
  // A navigation mid-wait kills the evaluate: the network wait goes on alone.
  const still = pageCall(page, "explore.quiet", { still: 500, cap: 1_500 }).catch(() => idle);
  await Promise.race([idle, still]);
}

/** How long a close waits for a command it cut off. */
const LAST_COMMAND_MS = 5_000;
/** How long it waits for the browser to close. */
const BROWSER_CLOSE_MS = 15_000;
/** What the end of a run waits for the page: a busy one answers nothing. */
const PAGE_MS = 5_000;

/**
 * Explore runs as one long flow: the runner owns the session, so a login
 * wall on `open` is signed through, popups are tracked, and the profile
 * is the same one the compiled flow will use.
 */
export async function startExplore(opts: ExploreOptions): Promise<Explorer> {
  // An unknown set fails before a browser opens.
  if (opts.fileSets?.length && !opts.files)
    throw new Error("--files: no files here (they live on the Mac: autobrowse files add)");
  const files =
    opts.fileSets?.length && opts.files ? await filesInSets(opts.files, opts.fileSets) : [];
  // A leg run here signs in as its own site (plan.account re-sites it); with `stop` set, not at all.
  const leg: LegLogin = { site: null, stop: null };
  const login = opts.login;
  let done: Promise<void> = Promise.resolve();
  const ready = new Promise<{ fp: FlowPage; finish: () => void }>((resolve, reject) => {
    const flow = defineFlow<undefined, void>({
      site: opts.site,
      name: "explore",
      // the journal, the run history and the observations record the session
      trace: false,
      run: (fp) =>
        new Promise<void>((finish) => {
          resolve({ fp, finish });
        }),
    });
    const fenced = { ...opts.browser, fenced: true, fenceHops: hopsOf(opts) };
    const runner = flowRunner(opts.allowHosts ? fenced : opts.browser, {
      pace: opts.pace ?? null,
      network: { maxRows: MAX_ROWS, maxBodyBytes: MAX_BODY_BYTES, on: exploreNetworkOn() },
      ...(login
        ? {
            // the session's site = no site named (a wall): the leg's; a named one (OAuth) stays
            login: async (lfp: FlowPage, site: string, account?: string) => {
              const to = site !== opts.site ? site : (leg.site ?? site);
              if (site === opts.site && leg.stop) throw new Error(leg.stop);
              const refused = foreignSignIn(opts.site, to, account);
              if (refused) throw new Error(refused);
              return login(lfp, to, account);
            },
          }
        : {}),
      ...(opts.captcha ? { captcha: opts.captcha } : {}),
    });
    // A run that fails before the flow starts (the profile held elsewhere) is the opener's
    // error; once started, `ready` has settled and the rejection is a no-op.
    done = runner.run(flow, undefined).then(
      () => undefined,
      (err) => reject(err),
    );
  });
  const { fp, finish } = await ready;
  const finishFlow = () => {
    finish();
    return done;
  };
  try {
    return await serve(opts, fp, finishFlow, files, leg);
  } catch (err) {
    // a start that fails after the browser opened (a bad or taken port): close it, live view too
    await finishFlow();
    throw err;
  }
}

/** Command ids kept per session: a resend this far back still gets its first answer. */
/** The browser or its page closed under the act. */
export const browserGone = (err: unknown): boolean =>
  /Target (?:page, context or browser )?(?:has been )?closed|browser has been closed|Browser closed|Session closed/i.test(
    err instanceof Error ? err.message : String(err),
  );

/** The leg running now: whose sign-in a wall gets, or why it gets none. */
interface LegLogin {
  site: string | null;
  stop: string | null;
}

const hopsOf = (opts: ExploreOptions): FenceHops =>
  opts.fenceHops ?? opts.browser.fenceHops ?? "blank";

async function serve(
  opts: ExploreOptions,
  fp: FlowPage,
  /** Ends the flow; settles once its browser is closed. */
  finishFlow: () => Promise<void>,
  sessionFiles: FileRecord[],
  leg: LegLogin = { site: null, stop: null },
): Promise<Explorer> {
  const now = opts.now ?? Date.now;
  const actMs = opts.actTimeoutMs ?? 10_000;
  const t0 = now();
  const startedAt = new Date(t0).toISOString();
  const infoFile = opts.tokenFile ? `${opts.tokenFile.replace(/\.token$/, "")}.json` : null;
  const actions: Action[] = opts.journalFile ? readJournal(opts.journalFile) : [];
  const carried = actions.at(-1);
  const resumedFrom = carried ? { acts: actions.length, url: carried.url ?? null } : null;
  /** A resumed journal's times run on from where it stopped. */
  const tBase = carried ? carried.t + 1 : 0;
  const shotsDir = join(opts.recordingsDir, `.explore-${opts.site}`);
  mkdirSync(shotsDir, { recursive: true });
  const desktop = opts.desktop ?? localDesktop();
  // A resumed journal points at the earlier shots: number on past them. A fresh
  // session writes over them, so the folder stays one session's size.
  let shotN = carried ? nextShot(shotsDir, /^(?:proof-)?(\d{4,})[.-]/) : 0;
  let finish: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  /** The active page: it moves when a popup opens (OAuth) and comes back after; re-read per command. */
  let page: Page = fp.page;
  /** Outside pages that loaded past the fence, then were blanked (`browser/nav-fence`). */
  let landings = 0;
  // Popups share the context: one watcher sees every tab's dialogs.
  const dialogs = dialogsOf(fp.page) ?? watchDialogs(fp.page.context());
  const downloads = watchDownloads(fp.page.context(), join(shotsDir, "downloads"));
  // uncaught errors in every tab, from the observer: `errors`, and new throws on an act
  const pageErrors = pageErrorLog();
  // the live view (`browser/live-view`): headless, the viewer app is the window
  const live = liveViewOf(fp.page.context());
  const inWindow = opts.browser.headless === false && !live;
  // A film stays clean: its rows go to the pane json.
  const overlay = overlayFor(opts.overlay ?? ((inWindow || live !== null) && !opts.browser.film), {
    tray: inWindow,
    // the panel draws in the viewer, over the stream
    ...(live ? { host: (why) => live.overlayHost(why), geometry: (p) => live.geometry(p) } : {}),
    ...opts.overlayDeps,
  });
  // A new document wipes the layer: the panel comes back on it.
  page.on("load", (p) => void overlay.loaded(p));
  overlay.who(opts.site, handColour(opts.port));
  const steer = steering({
    scene: {
      where: () => page.url(),
      rows: () => rows(),
      short: shortUrl,
      key: "url",
      noun: "page",
    },
    journal: (row) => journal(row),
    held: (h) => overlay.held(page, h),
    takeNotes: () => overlay.takeNotes(),
    busy: () => busy,
    now,
    change: pageChange,
    redact: redactText,
  });
  /**
   * Help without a pause: a person at a headed browser types the code the
   * agent could not get, or clicks past the screen it was stuck on, between
   * two commands. Those acts are journaled like paused ones and counted here
   * until the next command, whose answer says so (`helped`).
   */
  let helpedActs = 0;
  /** Hand acts in the run being written: one or more, and its end builds a draft walk. */
  let runHandActs = 0;
  /** Sign-ins typed by hand, in memory only (WA-1307). */
  const signIns = signInHolder();
  /** Commands in flight, and when the last one's own late DOM events stop counting as a person's. */
  let busy = 0;
  /** The command in flight carries `"once": true` (R3): its submit click is allowed. */
  let onceNow = false;
  let quietAt = 0;
  /** Tabs a command opened (a `target=_blank` link, a popup). A person's own tabs are never in it. */
  const stepTabs = new Set<Page>();
  /** The agent moved on: each tab it left holds a renderer (100 to 300 MB) until the browser closes. */
  const closeStepTabs = async (): Promise<number> => {
    const left = [...stepTabs].filter((p) => p !== page && !p.isClosed());
    await Promise.all(left.map((p) => p.close().catch(() => undefined)));
    return left.length;
  };
  /** Where the agent last left the page: the url, and the rows when its last act diffed them. */
  let left: { url: string; rows: string[] | null } | null = null;
  const byHand = () => steer.paused() || (busy === 0 && now() >= quietAt);

  // Run history: the journal is resume state and goes on `close`; the run stays.
  // A resumed session goes on writing the run its journal's sidecar names.
  const runSide = opts.journalFile ? `${opts.journalFile}.run` : null;
  let history: RunLog | null = null;
  let carriedRun =
    resumedFrom && runSide && existsSync(runSide) ? readFileSync(runSide, "utf8").trim() : null;
  let firstGoal = opts.goal ?? null;
  /** A recording was saved this run: the close that follows ends it `saved`. */
  let saved = false;
  /** How the session ended when no `done` said: an idle close, else closed. */
  let endedBy: RunOutcome | null = null;
  /** What a `close` with `why` said: the run's summary. */
  let closedWhy: string | null = null;
  /** `close` was sent: nothing of this run is left to resume. */
  let closing = false;
  // keep's first phase: the name asked about → the mark of the value that would be written.
  const keepAsked = new Map<string, string>();
  /** Logins whose held authenticator seed `seed` asked about replacing. */
  const seedAsked = new Set<string>();
  /** The page the command in flight acts on, as it was before the act. */
  let lookBefore: PageLook | null = null;
  /**
   * The page as it last went quiet: the look a person's next act is done on.
   * Taken after every act, command and load; one that lands after the next
   * act came in is dropped (a fill's change event fires as the next click lands).
   */
  let handLook: PageLook | null = null;
  let lookGen = 0;
  const lookWhenQuiet = () => {
    if (!opts.runs) return;
    const gen = ++lookGen;
    const p = page;
    void (async () => {
      await p.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => undefined);
      await pageCall(p, "explore.quiet", { still: 300, cap: 3_000 }).catch(() => undefined);
      const look = p.isClosed() ? null : await lookAt(p).catch(() => null);
      if (gen === lookGen && look) handLook = look;
    })();
  };
  /** The history never fails a command: a full disk loses rows, not acts. */
  const logged = (f: (h: RunLog) => void) => {
    const h = history;
    if (!h || h.ended()) return;
    try {
      f(h);
    } catch {
      // not written
    }
  };
  /**
   * What the model saw, for training (designs/2026-10-26-run-observations.md); none on a
   * personal profile. A command's pictures and marks boxes wait here for its row.
   */
  let capture: Capture | null = null;
  let stepPics: string[] = [];
  let stepBoxes: Array<[number, number, number, number]> | null = null;
  /** The command's typing, planned against real time: for its run row. */
  let stepTyped: Typed | null = null;
  /** The command's captcha: what it saw or solved, for its run row. */
  let stepCaptcha: CaptchaRow | null = null;
  /** The screen last pictured (URL shape and landmarks): a new one takes a picture. */
  let lastScreen = "";
  /** The Claude Code session that last sent a command: rows name a change. */
  let lastSession: string | null = process.env.CLAUDE_CODE_SESSION_ID ?? null;
  const picture = async (): Promise<string | null> => {
    const c = capture;
    if (!c || page.isClosed() || secretFlow) return null;
    try {
      const shot = await takeShot(page, {
        type: "jpeg",
        quality: 80,
        scale: "css",
        mask: cardMask(page),
      });
      return c.picture(shot);
    } catch {
      return null;
    }
  };
  const openRun = () => {
    if (!opts.runs || closing || (history && !history.ended())) return;
    const was = carriedRun;
    carriedRun = null;
    try {
      history = runLog(opts.runs, opts.site, was ? { id: was } : {});
    } catch {
      // A sidecar naming no run (hand-edited, cut): a new one.
      history = runLog(opts.runs, opts.site);
    }
    if (runSide) writeFileSync(runSide, history.id, { mode: 0o600 });
    const runs = opts.runs;
    const id = history.id;
    try {
      capture = isPersonalProfile(opts.site) ? null : captureFor(runs, opts.site, id);
    } catch {
      capture = null;
    }
    lastScreen = "";
    const vp = page.viewportSize();
    logged((h) =>
      h.start({
        run: id,
        site: opts.site,
        driver: opts.driver ?? "console",
        goal: firstGoal,
        machine: machine(),
        resumed: was !== null,
        viewport: vp ? { width: vp.width, height: vp.height } : null,
        ...(lastSession ? { session: lastSession } : {}),
        ...(opts.pace ? { seed } : {}),
      }),
    );
    firstGoal = null;
    saved = false;
    runHandActs = 0;
  };
  /** `p`, or null past `ms`: a page busy in a script answers nothing, and an end never waits on it. */
  const capped = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
    Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms).unref())]);
  /** Observation packs still at work. */
  const packs: Promise<void>[] = [];
  /** `resumable`: an idle close or a lost browser, whose next life goes on writing this run. */
  const endRun = async (outcome: RunOutcome, summary: string | null, resumable = false) => {
    const h = history;
    if (!h || h.ended()) return;
    // A person who closed the browser ended on the page they last saw.
    const look = page.isClosed() ? handLook : await capped(lookAt(page), PAGE_MS).catch(() => null);
    const pic = await capped(picture(), PAGE_MS);
    // a close with a verdict ended it meanwhile
    if (h.ended()) return;
    logged((l) => l.end({ outcome, summary, look, ...(pic ? { pic } : {}) }));
    // not awaited: `done` answers at once; the close waits for it (`packs`). A pack that fails is the next ship's (`packStale`).
    if (capture) packs.push(capture.close().catch(() => undefined));
    capture = null;
    if (runSide && !resumable) rmSync(runSide, { force: true });
    const acts = runHandActs;
    runHandActs = 0;
    if (
      opts.onHandRun &&
      acts > 0 &&
      !resumable &&
      opts.driver !== "person" &&
      outcome !== "failed" &&
      outcome !== "idle"
    )
      try {
        opts.onHandRun({ site: opts.site, run: h.id, outcome, acts });
      } catch (err) {
        console.error(
          `draft walk for ${h.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
  };
  /** The whole accessibility tree: what a full answer would have cost; null when it takes too long. */
  const wholePage = async (): Promise<string | null> => {
    const p = page;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), FULL_MS);
    });
    const tree = await Promise.race([ariaWithFrames(p).catch(() => null), late]);
    clearTimeout(timer);
    return tree;
  };
  /**
   * One command's row: how long, what its answer cost the caller in chars,
   * and (for acts and looks) what the whole page would have. The whole page
   * is measured beside the next command, never in its way.
   */
  const counted = (
    c: Command,
    t0: number,
    error: string | null,
    /** The answer as the caller got it: its length is the cost, its masked text the observation. */
    answer: string,
    /** The whole error, call log included: why a locator missed. */
    detail?: string,
    /** The Claude Code session that sent it (`x-claude-session`). */
    session?: string,
  ) => {
    // The overlay is for a person who watches; a run's rows never count it.
    if (c.cmd === "overlay" || c.cmd === "window" || c.cmd === "waitNote" || c.cmd === "human")
      return;
    // A session control answers mid-command: the pictures wait for the command they belong to.
    const own = !IMMEDIATE.has(c.cmd);
    const pics = own ? stepPics : [];
    const boxes = own ? stepBoxes : null;
    const typed = own ? stepTyped : null;
    const captchaRow = own ? stepCaptcha : null;
    if (own) {
      stepPics = [];
      stepBoxes = null;
      stepTyped = null;
      stepCaptcha = null;
    }
    const h = history;
    if (!h || h.ended()) return;
    const ms = now() - t0;
    const host = URL.canParse(page.url()) ? new URL(page.url()).host : "";
    const missed =
      error !== null &&
      "hints" in c &&
      c.hints &&
      /^(locator\.\w+: (Timeout|Error: strict mode violation)|ambiguous: )/.test(error)
        ? { target: redactText(targetOf(c.hints)), miss: missCause(detail ?? error) }
        : {};
    const cap = capture;
    const stored = (text: string): string | null => {
      try {
        return cap ? cap.text(text) : null;
      } catch {
        return null;
      }
    };
    const obs = stored(answer);
    const by = session && session !== lastSession ? session : null;
    if (session) lastSession = session;
    const write = (tree: string | null) => {
      const after = tree === null ? null : stored(tree);
      logged((l) =>
        l.cmd({
          cmd: c.cmd,
          ok: error === null,
          error: error === null ? null : redactText(error).slice(0, 200),
          ms,
          chars: answer.length,
          full: tree === null ? null : tree.length,
          host,
          ...missed,
          ...(obs ? { obs } : {}),
          ...(after ? { after } : {}),
          ...(pics.length ? { pics } : {}),
          ...(boxes ? { boxes } : {}),
          ...(typed ? { typed } : {}),
          ...(captchaRow ? { captcha: captchaRow } : {}),
          ...(by ? { session: by } : {}),
        }),
      );
    };
    if (error !== null || !WHOLE_PAGE.has(c.cmd)) return write(null);
    void wholePage().then(write);
  };

  // This session's page calls and saved pages, beside its shots; kept for good, shipped like them.
  const netStamp = startedAt.replace(/[:.]/g, "-");
  const netFile = join(shotsDir, `network-${netStamp}.jsonl`);
  const htmlDir = join(shotsDir, "html");
  const htmlIndex = join(htmlDir, "index.jsonl");
  let htmlN = 0;
  const writeNet = () => {
    const text = fp.network?.jsonl();
    if (text) writeFileSync(netFile, text);
  };
  /** The newest log an earlier session of this site wrote. */
  const lastNet = (): NetRow[] | null => {
    const prev = readdirSync(shotsDir)
      .filter((f) => /^network-.*\.jsonl$/.test(f) && join(shotsDir, f) !== netFile)
      .sort()
      .at(-1);
    return prev ? parseRows(readFileSync(join(shotsDir, prev), "utf8")) : null;
  };
  const waitFor = async (c: Extract<Command, { cmd: "wait" }>) => {
    const asked = (["text", "gone", "url", "hints", "idle", "download", "ms"] as const).filter(
      (k) => c[k] !== undefined,
    );
    if (asked.length !== 1)
      throw new Error("wait: give one of text, gone, url, hints, idle, download, ms");
    const ms = c.timeout ?? 15_000;
    const t0 = Date.now();
    if (c.ms !== undefined) {
      await new Promise((r) => setTimeout(r, c.ms));
      return { waited: Date.now() - t0, url: page.url() };
    }
    const n = downloads.count();
    try {
      if (c.text !== undefined)
        await page.getByText(c.text).first().waitFor({ state: "visible", timeout: ms });
      else if (c.gone !== undefined)
        await pageWait(page, "explore.textGone", c.gone, { timeout: ms });
      else if (c.url !== undefined) {
        const part = c.url;
        await page.waitForURL((u) => u.href.includes(part), { timeout: ms });
      } else if (c.hints)
        await locate(page, c.hints).waitFor({
          state: c.hidden ? "hidden" : "visible",
          timeout: ms,
        });
      else if (c.idle) await page.waitForLoadState("networkidle", { timeout: ms });
      else {
        while (downloads.count() === n) {
          if (Date.now() - t0 > ms)
            throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
          await new Promise((r) => setTimeout(r, 200));
        }
        await downloads.settled();
        return { waited: Date.now() - t0, download: downloads.since(n)[0] };
      }
    } catch (err) {
      if (err instanceof Error && err.name === "TimeoutError")
        throw new Error(`wait: ${asked[0]} not met after ${Math.round(ms / 1000)} s`);
      throw err;
    }
    return { waited: Date.now() - t0, url: page.url() };
  };
  const network = async (c: Extract<Command, { cmd: "network" }>) => {
    if (c.scripts)
      return {
        url: redactUrl(page.url()),
        ...scanScripts(await pageCall(page, "explore.scripts")),
      };
    const log = fp.network;
    if (!log) throw new Error(NETWORK_OFF);
    writeNet();
    const rows = log.rows();
    if (c.id !== undefined) {
      const r = log.row(c.id);
      if (!r) throw new Error(`no call ${c.id} (the log keeps the newest ${MAX_ROWS})`);
      if (r.body === undefined) return r;
      const body = c.pick ? pickPath(r.body, c.pick) : r.body;
      if (body === undefined) throw new Error(`call ${c.id} has nothing at ${c.pick}`);
      const v = compactValue(body, c.limit ?? 20_000);
      if (v.kind === "json") return { ...r, body: JSON.stringify(body, null, 1) };
      const json = JSON.stringify(body);
      return {
        ...r,
        body: v.text,
        format: "toon",
        ...(v.even
          ? { whole: { chars: json.length, file: keepWhole(shotsDir, "network", json, "json") } }
          : {}),
      };
    }
    if (c.diff) {
      const prev = lastNet();
      if (!prev) return { diff: null, reason: "no earlier session of this site" };
      return { diff: diffShapes(shapes(prev), shapes(rows)) };
    }
    if (c.find) return { found: findText(rows, c.find), file: netFile };
    const hits = c.filter
      ? rows.filter((r) => r.url.includes(c.filter ?? "") || callName(r)?.includes(c.filter ?? ""))
      : rows;
    const groups = groupRows(hits, c.all);
    const shown = groups.slice(-(c.last ?? 40));
    return {
      calls: shown,
      ...(groups.length > shown.length ? { more: groups.length - shown.length } : {}),
      ...(log.personal ? { personal: true } : {}),
      file: netFile,
    };
  };
  const html = async (c: Extract<Command, { cmd: "html" }>) => {
    if (!fp.network) throw new Error(NETWORK_OFF);
    if (fp.network.personal) throw new Error("a personal profile keeps no HTML");
    const url = page.url();
    const text = htmlForFile(await page.content());
    mkdirSync(htmlDir, { recursive: true });
    const name = `${netStamp}-${String(htmlN++).padStart(3, "0")}.html`;
    const shape = urlShape(url);
    const before = existsSync(htmlIndex)
      ? readFileSync(htmlIndex, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l) as { file: string; shape: string })
          .filter((e) => e.shape === shape && existsSync(join(htmlDir, e.file)))
          .at(-1)
      : undefined;
    writeFileSync(join(htmlDir, name), text);
    appendFileSync(
      htmlIndex,
      `${JSON.stringify({ file: name, url: redactUrl(url), shape, at: new Date(now()).toISOString() })}\n`,
    );
    const saved = { file: join(htmlDir, name), bytes: text.length };
    if (!c.diff) return saved;
    if (!before) return { ...saved, diff: null, reason: "no earlier save of this page" };
    const d = diffHtml(readFileSync(join(htmlDir, before.file), "utf8"), text);
    return {
      ...saved,
      diff: {
        against: before.file,
        added: d.added.slice(0, 40),
        removed: d.removed.slice(0, 40),
        addedCount: d.added.length,
        removedCount: d.removed.length,
      },
    };
  };

  const shoot = async (): Promise<string> => {
    const file = join(shotsDir, `${String(shotN++).padStart(4, "0")}.png`);
    // A failed shot is an error, never a path to a file that is not there.
    await takeShot(page, { path: file, mask: cardMask(page) });
    return file;
  };
  const journal = (a: Journaled) => {
    const act = { ...a, t: tBase + now() - t0, url: page.url() } as Action;
    actions.push(act);
    // a queued command that lands after the close: nothing is left to resume
    if (opts.journalFile && !closing) appendFileSync(opts.journalFile, `${JSON.stringify(act)}\n`);
    // A person's act between commands: the page as it last went quiet, before this act changed it.
    const hand = byHand();
    if (hand) lookGen++;
    const look = hand ? handLook : lookBefore;
    logged((h) => h.act(act, look, hand));
    lookBefore = null;
    if (hand) lookWhenQuiet();
  };
  /** A sign-in typed by hand: asked once on the panel; a yes stores it sealed (WA-1307). */
  const offerSignIn = async (p: Page, h: HeldSignIn & { username: string }) => {
    const store = opts.credentials;
    if (!store) return;
    const today = new Date().toISOString().slice(0, 10);
    const plan = await planKeep(store, siteFor(h.host), h, today);
    if (plan.outcome === "same") return;
    const yes = await overlay.ask(p, askLine(plan));
    if (yes === null) {
      signIns.park(h);
      return;
    }
    if (!yes) return signIns.decline(h.host);
    const kept = await applyKeep(store, siteFor(h.host), h, today);
    console.error(`kept the sign-in typed by hand as ${kept.name}`);
  };
  /** After the submit settles: the password field gone means it signed in. */
  const checkSignIn = async (p: Page) => {
    await p.waitForLoadState("load", { timeout: 10_000 }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, SIGN_IN_SETTLE_MS));
    if (p.isClosed()) return;
    const form = await p
      .locator('input[type="password"]:visible')
      .count()
      .catch(() => 1);
    if (form > 0) return signIns.disarm();
    const h = signIns.take();
    if (h?.username) await offerSignIn(p, { ...h, username: h.username }).catch(() => undefined);
  };
  const heldFrom = (raw: Exclude<RawAction, { kind: "pageerror" }>, p: Page) => {
    if (!opts.credentials) return;
    if (raw.kind === "input") {
      // the site filled the name itself: read its field once, in code
      if (signIns.typed(raw.target, raw.value, p.url()))
        void pageCall(p, "explore.username")
          .then((v) => signIns.named(p.url(), v))
          .catch(() => undefined);
      return;
    }
    if (
      raw.kind === "submit" ||
      raw.kind === "click" ||
      (raw.kind === "press" && raw.key === "Enter")
    )
      if (signIns.acted()) void checkSignIn(p);
  };
  // While paused, the page reports what a person does (the recorder's
  // observer), so hand-done steps sit in the same journal as the
  // commands. Un-paused, commands journal themselves and the DOM is quiet.
  await runInEveryDocument(page.context(), {
    isolated: OBSERVER_SCRIPT,
    main: PAGE_ERRORS_SCRIPT,
    onReport: (value, from) => {
      const raw = value as RawAction;
      if (raw.kind === "pageerror") return pageErrors.push(raw, from.url());
      if (!byHand()) return;
      // the agent's own late events (a fill's change) are not the person's
      if (steer.paused()) {
        if (now() >= quietAt) steer.handAct();
      } else helpedActs++;
      runHandActs++;
      // before the redaction: the held value goes nowhere but the store
      heldFrom(raw, from);
      journal(redactRaw(raw));
    },
  }).catch(() => undefined);
  // preset init scripts: anti-blur, fullscreen fakes, etc.
  for (const src of opts.initScripts ?? [])
    await runInEveryDocument(page.context(), { isolated: "", main: src }).catch(() => undefined);
  /** A value typed on this page since it loaded: `proof` reloads, so it would lose it. */
  let typedOnPage = false;
  // A load between commands is a person's only when they also acted (a slow redirect is not).
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    typedOnPage = false;
    if (steer.paused() || ((helpedActs || opts.driver === "person") && byHand()))
      journal({ kind: "navigate" });
    if (opts.credentials && signIns.acted()) void checkSignIn(page);
    lookWhenQuiet();
  });

  type Target = z.infer<typeof targetSchema>;
  const find = (t: Target) => locate(page, t.hints as Hints);
  /** Every match of vague hints, redacted and marked as page data: the agent picks one. */
  const matchesAnswer = (err: AmbiguousTarget) => ({
    matches: err.matches.map((m) => ({
      ...m,
      aria: redactText(m.aria),
      row: m.row && redactText(m.row),
      html: redactText(m.html),
    })),
    ...(err.visible > err.matches.length ? { more: err.visible - err.matches.length } : {}),
    page: originOf(page.url()),
    hint: 'pick one: "hints":{"ref":"<ref>"}, or the same hints with its "nth"',
  });
  const marks = marksFor();
  // page text in answers sits inside markers with this nonce: the page never sees it
  const fence = pageFence(randomBytes(6).toString("hex"));
  const looks = sinceStore(pageChange);
  let lastShot: string | null = null;
  /** The marks picture, names masked as `aria` masks them. */
  const takeMarks = async () => {
    const { boxes, ...taken } = await marks.take(page, shoot, async () => {
      const pic = await picture();
      if (pic) stepPics.push(pic);
    });
    await overlay.marked(
      page,
      taken.marks.map((m, i) => ({ n: m.n, box: boxes[i] as Box })),
    );
    if (capture)
      stepBoxes = boxes.map((b) => [
        Math.round(b.x),
        Math.round(b.y),
        Math.round(b.w),
        Math.round(b.h),
      ]);
    return {
      ...taken,
      marks: taken.marks.map((m) => ({ ...m, name: m.name && redactText(m.name) })),
    };
  };
  /**
   * Billing fields and spending buttons wait for the person; refused when
   * nobody can be asked. Over the socket the question is asked once and the
   * same command is sent again after the reply (`reason: "asked"`); in
   * process the caller waits.
   */
  /** Questions on the panel now, oldest first: the hub row says Needs you with the first. */
  const paneWhys: string[] = [];
  /** A person step the driver asked for (`human`): shown after the panel's own asks, till its next command. */
  let humanAsk: { why: string; at: number } | null = null;
  const showNeeds = () => live?.person(paneWhys[0] ?? humanAsk?.why ?? null);
  /** The panel as one more answer channel, raced with the phone (`askOverChannel`). */
  const pane: PaneAsk = async (text, signal) => {
    if (!overlay.enabled) return null;
    const why = `Approve: ${text.split("\n")[0]}`;
    paneWhys.push(why);
    showNeeds();
    try {
      return await overlay.ask(page, text, {
        yes: "Approve",
        no: "Reject",
        whole: true,
        ms: PANE_ASK_MS,
        signal,
      });
    } finally {
      paneWhys.splice(paneWhys.indexOf(why), 1);
      showNeeds();
    }
  };
  const approvals = opts.approve ? new PendingApprovals(opts.approve, { pane }) : null;
  /**
   * One yes per payment flow (William, 2026-09-25: "only ask one yes or no
   * for whether you want to start the payment flow and pay, not repeated
   * questions"): a yes on a site (www. and my. alike) covers every money act there (billing
   * fields, the card, checkout, pay) for FLOW_MS, across session restarts. A no is asked again.
   * Covered acts still meet the hard ceiling and the spend ledger (`opts.covered`). A yes no
   * person gave (auto, given ahead) does not cover a charge: each one meets the policy again.
   */
  const flowYes = new PaymentFlowYes(
    opts.yesFile ?? join(tmpdir(), "autobrowse", "payment-flows.json"),
  );
  const decide = async (
    _key: string,
    what: string,
    url: string,
    wait: boolean,
    amount: Amount | null = null,
    charges?: boolean,
  ) => {
    if (!approvals) throw new PaymentGate(what, "no-approver");
    // The flow is the site (my. and www. are one checkout); the yes survives a session restart.
    const flow = paymentFlowOf(url);
    const spend = {
      url,
      site: opts.site,
      ...(amount ? { amount } : {}),
      ...(charges === undefined ? {} : { charges }),
    };
    if (flowYes.covers(flow, charges !== false)) {
      if ((await opts.covered?.({ what, ...spend })) === false)
        throw new PaymentGate(`${what}: over the spend ceiling`, "denied");
      return;
    }
    const by = await approvals.decide(
      `pay ${flow}`,
      {
        what: `start paying on ${flow.length > 60 ? "this page" : flow}: ${what} (one yes covers the card and the pay clicks here for ${FLOW_MS / 60_000} min)`,
        ...spend,
      },
      wait,
    );
    flowYes.grant(flow, FLOW_MS, by);
  };
  /** Instant for a console; a person's hands when an agent drives (`pace`), on the session's seed. */
  const seed = seedOf() ?? freshSeed();
  if (opts.pace) overlay.tag(`seed ${seed}`);
  const hands = handsFor(opts.pace ?? null, seeded(seed), handsLog, holdsSecret);
  /** A point in CSS px: "device" px (a screenshot at devicePixelRatio 2) divided down. */
  const cssPoint = async (p: { x: number; y: number }, unit: "css" | "device" | undefined) => {
    if (unit !== "device") return p;
    const r = (await pageCall(page, "doc.view").catch(() => null))?.dpr || 1;
    return { x: Math.round((p.x / r) * 100) / 100, y: Math.round((p.y / r) * 100) / 100 };
  };
  const gate = async (act: "fill" | "select" | "click", t: Target, wait: boolean) => {
    // A click is judged by what the button says too: `#checkout` or `.btn` alone names nothing.
    const said =
      act === "click"
        ? await pageCall(find(t).first(), "explore.pressText", undefined, {
            timeout: actMs,
          }).catch(() => "")
        : "";
    const hints = {
      ...(t.hints as Hints),
      ...(said.trim() ? { text: `${t.hints.text ?? ""} ${said.trim().slice(0, 200)}` } : {}),
    };
    const what = paymentGate(act, hints);
    if (!what) return null;
    // A miss is a miss, not a question: the element must be there before anyone is asked.
    await find(t).first().waitFor({ state: "visible", timeout: actMs });
    // The button's own amount, else the order total next to it, else a question with no amount.
    const amount =
      act === "click"
        ? (paymentAmount(t.hints as Hints) ?? (await amountNear(find(t).first())))
        : null;
    const charges = act === "click" && chargesNow(hints);
    await decide(`${act} ${JSON.stringify(t.hints)}`, what, page.url(), wait, amount, charges);
    return { what, amount, charges };
  };
  /** The address this session last typed or placed into a page: a bare `code` is that address's (WA-1572). */
  let typedAddress: string | null = null;
  const noteAddress = (value: string) => {
    const a = value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(a)) return;
    typedAddress = a;
  };
  /** A secret this session holds by name (a code, a minted password, a stored login). */
  const sessionSecret = async (name: string): Promise<string> => {
    if (!opts.secrets) throw new Error(`place: no secrets in this session; ${placeHint(name)}`);
    const title = await page.title().catch(() => "");
    const value = await opts.secrets(name, {
      ...(typedAddress ? { address: typedAddress } : {}),
      prefer: pageWords(title, new URL(page.url()).host),
    });
    if (!value) {
      const code = name === "code" || name.endsWith(".code") || codeAddress(name) !== null;
      throw new Error(
        code
          ? `place: ${name}: no new code arrived in 90 s${name === "code" && !typedAddress ? ", or this session knows no address for it" : ""}. Check the page sent one (a "send code" button, a resend link), then place again. ${placeHint(name)}`
          : `place: ${name} is not available now; ${placeHint(name)}`,
      );
    }
    return secret(value);
  };
  /** A field of the owner's profile. */
  const profileValue = async (
    name: string,
    want: { id: string | null; field: string },
  ): Promise<string> => {
    if (!opts.profiles)
      throw new Error("place: no profiles here (they live on the Mac: autobrowse profile set)");
    const p = await opts.profiles(want.id);
    if (!p) throw new Error(`place: ${name}: no profile ${want.id ?? "(name one: profile@<id>.)"}`);
    const value = profileField(p, want.field);
    if (!value)
      throw new Error(
        `place: ${name}: profile ${p.id} has no ${want.field} (fields: taxId, name, firstName, lastName, email, phone, gender, birthday (a part: birthday#month, #day, #year), ${ADDRESS_FIELDS.join(", ")})`,
      );
    return value;
  };
  /**
   * A profile field into its control, the value never in a message: a native select gets the option that fits it
   * (a gender, a birth month); a part (`profile.birthday#month`) also picks from a custom list, trying each form
   * (April, 4, 04, Apr); any other box takes it pasted, as before.
   */
  const placeOwn = async (name: string, loc: Locator, value: string, part?: DatePart) => {
    const forms = part ? dateForms(value, part) : { text: value, options: [value] };
    if (!forms) throw new Error(`place: ${name}: the profile's value is not a YYYY-MM-DD date`);
    // a control that is not there says so, never "no option fits" (t4wotc, 12-17)
    await loc.waitFor({ state: "attached", timeout: actMs });
    const k = await kindOf(loc, actMs).catch(() => null);
    const hidden = (what: string) => () => {
      throw new Error(`place: ${name}: ${what}`); // never the act's own error: it would name the value
    };
    if (k?.options) {
      const o = optionFits(k.options, forms.options);
      if (!o)
        throw new Error(
          `place: ${name}: no option fits; options: ${k.options
            .slice(0, 15)
            .map((x) => JSON.stringify(x.label || x.value))
            .join(", ")}`,
        );
      return chooseOption(loc, o.value, actMs, hands).catch(hidden("the option did not take"));
    }
    if (!part || (k && (k.tag === "input" || k.tag === "textarea") && !k.listy))
      return hands.paste(loc, forms.text, { timeout: actMs });
    // a custom dropdown: opened once, the first form it shows pressed
    if (await chooseForm(loc, forms.options, actMs, hands).catch(() => false)) return;
    await page.keyboard.press("Escape").catch(() => undefined);
    hidden("no option in the list fits (tried its name, number and short name)")();
  };
  /** File-and-host pairs a person said yes to this session (papers only). */
  const filesYes = new Set<string>();
  /** One file use in the audit: never its bytes or text. */
  const auditFile = (name: string, by: string, allowed: boolean) =>
    opts.audit?.record({
      at: new Date().toISOString(),
      credential: `file:${name}`,
      field: "secret",
      site: opts.site,
      url: urlWithoutQuery(page.url()),
      by,
      allowed,
    });
  /**
   * An upload's files: paths as given, or every `file:<name>` as bytes from memory, audited
   * either way. A paper first needs a person's yes for that file on this host; a doc does not.
   * Stored files and paths don't mix.
   */
  const uploadFiles = async (files: string[], wait: boolean) => {
    const old = files.find((f) => f.startsWith("paper:"));
    if (old) throw new Error(`upload: ${old} is now file:${old.slice(6)} (autobrowse files list)`);
    const names = files.map(fileRef);
    if (names.every((n) => n === null)) return files;
    if (names.some((n) => n === null))
      throw new Error("upload: stored files (file:<name>) and paths in separate uploads");
    if (!opts.files)
      throw new Error("upload: no files here (they live on the Mac: autobrowse files add)");
    const host = new URL(page.url()).host;
    const out: FilePayload[] = [];
    for (const name of names as string[]) {
      const by = `upload file:${name}`;
      const got = await opts.files.get(name);
      if (!got) {
        await auditFile(name, by, false);
        throw new Error(`upload: no file ${name} (autobrowse files list)`);
      }
      const key = `${name}@${host}`;
      if (got.file.kind === "paper" && !filesYes.has(key)) {
        const what = `upload ${describeFile(got.file)} to ${host || "this page"}`;
        try {
          if (!approvals) throw new PaymentGate(what, "no-approver");
          await approvals.decide(`file ${key}`, { what, url: page.url(), site: opts.site }, wait);
        } catch (err) {
          await auditFile(name, by, false);
          throw err;
        }
        filesYes.add(key);
      }
      await auditFile(name, by, true);
      out.push(filePayload(got.file, got.data));
    }
    return out;
  };
  /** Card-and-host pairs a person said yes to this session; the card last placed, for the receipt. */
  const cardsYes = new Set<string>();
  let placedCard: {
    line: string;
    recurring: boolean;
    tell?: Contacts;
    contacts: BillingContacts;
  } | null = null;
  /** When and where the card last landed: the bank's code is only for the payment it confirms. */
  let cardLanded: { at: number; flow: string; label: string } | null = null;
  const pageText = async () => (await page.innerText("body").catch(() => "")).slice(0, 20_000);
  /**
   * William (2026-10-04): a billing form's email, phone and tax id are always the
   * card owner's (the placed card's contacts, else the only profile's), never the
   * login email a site prefilled. Run when a card lands and before a spend click,
   * in every frame (Stripe's fields live in iframes). Names the kinds it set.
   */
  const fillBilling = async (): Promise<BillingKind[]> => {
    const p = placedCard ? null : await opts.profiles?.(null).catch(() => null);
    const want: BillingContacts =
      placedCard?.contacts ??
      (p
        ? {
            ...(p.email ? { email: p.email } : {}),
            ...(p.phone ? { phone: p.phone } : {}),
            ...(p.taxId ? { taxId: p.taxId } : {}),
          }
        : {});
    if (!Object.keys(want).length) return [];
    const set: BillingKind[] = [];
    for (const frame of page.frames()) {
      const fields = await pageCall(frame, "explore.billingFields").catch(() => []);
      for (const f of fields) {
        const kind = billingKind(f.label);
        const value = kind ? want[kind] : undefined;
        if (!kind || !value || holdsBilling(kind, f.value, value)) continue;
        await hands.paste(frame.locator(`[data-ab-billing="${f.i}"]`), value, { timeout: actMs });
        set.push(kind);
      }
    }
    return set;
  };
  const placeCard = async (
    c: Extract<Command, { cmd: "place" }>,
    want: { label: string | null; field: string },
    wait: boolean,
  ) => {
    if (!opts.cards)
      throw new Error("place: no wallet here (cards live on the Mac: autobrowse wallet add)");
    const host = new URL(page.url()).host;
    const recurring = RECURRING.test(await pageText());
    const audit = (allowed: boolean) =>
      opts.audit?.record({
        at: new Date().toISOString(),
        credential: "wallet",
        field: "secret",
        site: opts.site,
        url: urlWithoutQuery(page.url()),
        by: `place ${c.secret}`,
        allowed,
      });
    let card: Card & { billing?: Address; tell?: Contacts; taxId?: string };
    try {
      card = await opts.cards({ host, label: want.label, subscription: recurring });
    } catch (err) {
      await audit(false);
      throw err;
    }
    const value = cardField(card, want.field, card.billing);
    if (!value)
      throw new Error(
        `place: ${c.secret}: ${card.label} has no ${want.field} (fields: number, exp, expMonth, expYear, expYY, cvc, name, postal; from its owner's profile: ${ADDRESS_FIELDS.join(", ")})`,
      );
    // The number and code are the card's secrets; a name or postal code is plain text.
    if (want.field === "number" || want.field === "cvc") secret(value);
    const key = `${card.label}@${host}`;
    if (!cardsYes.has(key)) {
      await decide(
        `card ${key}`,
        `put ${describeCard(card)} on ${host}${card.kind === "debit" ? " (a DEBIT card)" : ""}${recurring ? " for a recurring charge" : ""}`,
        page.url(),
        wait,
        null,
        false,
      );
      cardsYes.add(key);
    }
    await audit(true);
    await hands.think(page);
    await hands.paste(find(c), value, { timeout: actMs });
    journalAct(c, (target) => ({
      kind: "input",
      target,
      value: REDACTED,
      redacted: true,
      secret: c.secret,
    }));
    if (placedCard?.line !== cardEnding(card))
      await opts.cardsOnFile
        ?.placed({ at: new Date().toISOString(), site: opts.site, host, card: cardEnding(card) })
        .catch(() => undefined);
    cardLanded = { at: now(), flow: paymentFlowOf(page.url()), label: card.label };
    placedCard = {
      line: cardEnding(card),
      recurring,
      ...(card.tell ? { tell: card.tell } : {}),
      contacts: { ...card.tell, ...(card.taxId ? { taxId: card.taxId } : {}) },
    };
    const billing = await fillBilling();
    // A card form often holds a captcha (Instacart's Add Payment): `looked` names it after `place`.
    return { ok: true, secret: c.secret, ...(billing.length ? { billing } : {}) };
  };
  /**
   * The bank's confirmation code (3-D Secure, often in an iframe on the bank's
   * domain): any host and frame, but only for a card this session placed, on a
   * flow that still has a payment yes (the session's, or a `spend --grant`),
   * within the code window of the card landing, and only a text that came after.
   */
  const placeBankCode = async (
    c: Extract<Command, { cmd: "place" }>,
    want: { label: string | null },
  ) => {
    const audit = (allowed: boolean) =>
      opts.audit?.record({
        at: new Date().toISOString(),
        credential: "wallet",
        field: "secret",
        site: opts.site,
        url: urlWithoutQuery(page.url()),
        by: `place ${c.secret}`,
        allowed,
      });
    const refuse = async (why: string): Promise<never> => {
      await audit(false);
      throw new Error(`place: ${c.secret}: ${why}`);
    };
    if (!opts.cardCode)
      throw new Error(
        "place: no phone here to read the bank's code (it lives on the Mac: PHONE_NUMBER, Text Message Forwarding)",
      );
    const landed = cardLanded;
    if (!landed) return refuse("no card was placed in this session; place the card first");
    if (want.label && want.label !== landed.label)
      return refuse(`the card placed here is ${landed.label}, not ${want.label}`);
    if (!codeWindowOpen(landed.at, now()))
      return refuse("the card landed over 10 min ago; place it again for a new payment");
    const yes =
      flowYes.covers(landed.flow) ||
      [opts.site, landed.flow].some((site) => opts.grantedAhead?.(site) === true);
    if (!yes)
      return refuse(
        `no payment yes for ${landed.flow} is live; a person must say yes to the payment first (press the pay button, or spend --grant)`,
      );
    const code = await opts.cardCode(new Date(landed.at));
    if (!code)
      throw new Error(
        `place: ${c.secret} is not available now (the bank's text has not arrived on the phone yet, wait and retry)`,
      );
    await audit(true);
    await hands.think(page);
    await hands.paste(find(c), secret(code), { timeout: actMs });
    journalAct(c, (target) => ({
      kind: "input",
      target,
      value: REDACTED,
      redacted: true,
      secret: c.secret,
    }));
    return { ok: true, secret: c.secret };
  };
  /** After a yes and the click: the page it landed on is the receipt. A failed report never fails the click. */
  const reportSpend = async (spent: { what: string; amount: Amount | null }) => {
    if (!opts.charges) return [];
    // Told only once the page says paid or declined: a click that opened a form, or a
    // payment still processing (a captcha, a bank check), is not a charge (five false texts, 2026-09-25).
    let whole = await pageText();
    for (
      let waited = 0;
      receiptOutcome(whole) === "unclear" && waited < SETTLE_MS;
      waited += 3_000
    ) {
      if (stillAsking(whole)) return [];
      await page.waitForTimeout(3_000);
      whole = await pageText();
    }
    if (receiptOutcome(whole) === "unclear" || stillAsking(whole)) return [];
    const text = redactText(whole).slice(0, 6_000);
    const png = await takeShot(page, {
      fullPage: true,
      timeout: 15_000,
      mask: cardMask(page),
    }).catch(() => undefined);
    const host = new URL(page.url()).host;
    const kept = placedCard
      ? null
      : await (opts.cardsOnFile?.on(host) ?? Promise.resolve(null)).catch(() => null);
    return opts
      .charges(
        {
          at: new Date().toISOString(),
          site: opts.site,
          host,
          url: urlWithoutQuery(page.url()),
          what: spent.what,
          ...(spent.amount ? { amount: spent.amount } : {}),
          card:
            placedCard?.line ??
            (kept
              ? `${kept}, the one put on ${host} before`
              : "the card the site keeps (ending not known here)"),
          recurring: placedCard?.recurring ?? RECURRING.test(whole),
          outcome: receiptOutcome(whole),
        },
        { text, ...(png ? { png } : {}) },
        placedCard?.tell,
      )
      .catch(() => []);
  };
  /** The `wait` of the `os` command running now: a gate holds or answers pending by it. */
  let osWait = false;
  /** Desktop acts; a click that spends (an App Store "Buy") waits for the person; "url" is the app. */
  const osHands = desktopHands(desktop, {
    secret: sessionSecret,
    looksSecret: looksLikeSecretValue,
    shotsDir,
    resumed: carried !== undefined,
    async gateClick(app, control) {
      const hints = { name: control.name, role: control.role };
      const what = paymentGate("click", hints);
      if (what)
        await decide(
          `os click ${JSON.stringify(control)}`,
          `${what} in ${app}`,
          `app:${app}`,
          osWait,
          paymentAmount(hints),
          chargesNow(hints),
        );
    },
  });
  /** The output name of a `read` sent with none: `read1`, `read2`…, never one the journal holds. */
  let reads = 0;
  const freeReadName = (): string => {
    do reads++;
    while (actions.some((a) => a.kind === "read" && a.as === `read${reads}`));
    return `read${reads}`;
  };
  const journalAct = (t: Target, act: (target: LocatorHints) => Journaled) => {
    const j = act(toLocatorHints(t.hints));
    if (j.kind !== "click") {
      if (j.kind !== "input") lastClick = null;
      return journal(j);
    }
    // A stepper's second press: the first one changed the page, so it is no retry.
    const again =
      lastClick !== null &&
      JSON.stringify(lastClick.hints) === JSON.stringify(t.hints) &&
      lastChanged;
    lastClick = t;
    journal(again ? { ...j, again } : j);
  };
  /** The control last clicked: a `type` after it is journaled as its input. */
  let lastClick: Target | null = null;
  /** The start page (the session's first `open`) with nothing done since: an `open` to it again is a no-op. */
  let asLoaded = false;
  let openedOnce = false;
  /** Whether the last looked-at command changed the page's controls. */
  let lastChanged = false;
  /** What leaves the socket: masked like a transcript, unless the caller asks for raw. */
  const out = (text: string, raw: boolean | undefined) => (raw ? text : redactText(text));

  /**
   * One browser, one hand: page commands run one after another, whoever
   * sends them (two clicks in flight would race the same page). Session
   * controls (pause, resume, journal, url, pages, close) answer at once,
   * so a person can stop a long act instead of queueing behind it.
   */
  const IMMEDIATE = new Set<Command["cmd"]>([
    "pause",
    "resume",
    "journal",
    "url",
    "pages",
    "errors",
    "close",
    "goal",
    // Drawing is no page work: it never waits behind an act or opens a run.
    "overlay",
    "window",
    // waits on the person, not the page: a queued act never blocks it
    "waitNote",
    "human",
  ]);
  let chain: Promise<unknown> = Promise.resolve();
  let lastTouch = now();
  /** The info file's mtime is the last touch: `browsers` reads idle time from it. */
  const touch = () => {
    lastTouch = now();
    try {
      if (infoFile) utimesSync(infoFile, new Date(), new Date());
    } catch {
      // not written yet, or removed: idle shows from the start
    }
  };
  /** Commands that leave a `human` ask up: the wait for a note, drawing. Any other means the driver moved on. */
  const KEEPS_ASK = new Set<Command["cmd"]>(["human", "waitNote", "overlay", "window"]);
  const run = (c: Command, wait = false): Promise<unknown> => {
    touch();
    const arrived = now();
    if (humanAsk && !KEEPS_ASK.has(c.cmd)) {
      humanAsk = null;
      showNeeds();
    }
    // After a `done`, the next command that works the page (or names a goal) starts the next run.
    if (c.cmd === "goal" || !IMMEDIATE.has(c.cmd)) openRun();
    if (IMMEDIATE.has(c.cmd)) return runOne(c, wait);
    const next = chain.then(() => runOne(c, wait, arrived));
    chain = next.catch(() => undefined);
    return next;
  };
  /** The page's interactive elements, masked: what a diff compares. */
  const rows = async () =>
    (await snapshotPage(page, 150))
      .split("\n")
      .filter(Boolean)
      .map((r) => redactRow(r));
  const runOne = async (c: Command, wait: boolean, arrived = now()): Promise<unknown> => {
    page = fp.page;
    if (IMMEDIATE.has(c.cmd)) return act(c, wait);
    // the person's Pause holds it before it starts: the panel never says Running while held
    const held = await steer.heldAnswer(arrived);
    if (held) return held;
    busy++;
    holdCollect();
    const began = now();
    let failed: unknown = null;
    let answer: unknown;
    const from = page.url();
    await overlay.begin(page, c.cmd, scriptOf(c));
    try {
      const helped = await helpedSince();
      if (history && LOOKED_AT.has(c.cmd)) lookBefore = await lookAt(page).catch(() => null);
      // A new screen before an act: the picture of the state the act was chosen on.
      const screen = lookBefore
        ? `${urlShape(lookBefore.url)}\t${lookBefore.landmarks.join("|")}`
        : "";
      if (capture && screen && screen !== lastScreen) {
        lastScreen = screen;
        const pic = await picture();
        if (pic) stepPics.push(pic);
      }
      const out = await looked(c, wait);
      left = { url: page.url(), rows: out.rows ?? left?.rows ?? null };
      answer = out.answer;
      const plain = out.answer && typeof out.answer === "object" && !Array.isArray(out.answer);
      // only an object answer can carry it: the next one gets it otherwise
      const tools = plain ? await newSiteTools().catch(() => null) : null;
      const siteNotes = plain && c.cmd !== "siteNotes" ? newSiteNotes() : null;
      const notes = plain ? overlay.takeNotes() : [];
      return plain && (helped || tools || siteNotes || notes.length)
        ? {
            ...(helped ? { helped } : {}),
            ...(notes.length ? { notes } : {}),
            ...(out.answer as object),
            ...(tools ? { tools } : {}),
            ...(siteNotes ? { siteNotes } : {}),
          }
        : out.answer;
    } catch (err) {
      failed = err;
      throw err;
    } finally {
      await overlay.end(
        fp.page,
        traceRow(c, failed, now() - began, { from, to: fp.page.url(), answer }),
      );
      busy--;
      if (busy === 0) collectWhenIdle();
      // Pause pressed mid-command takes hold now, before the next one starts.
      await steer.afterCommand();
      // Idle counts from a command's end: a long one is someone driving.
      touch();
      quietAt = now() + HAND_GRACE_MS;
      lookBefore = null;
      lookWhenQuiet();
    }
  };
  // A site's notes ride the first answer on its host, once per session per site.
  const notesSent = new Set<string>();
  const newSiteNotes = () => {
    const host = URL.canParse(page.url()) ? new URL(page.url()).host : "";
    const fresh = siteNotesFor({ host }).filter((n) => !notesSent.has(n.site));
    for (const n of fresh) notesSent.add(n.site);
    return fresh.length ? notesBySite(fresh) : null;
  };
  // The toolkit: the page's site's workflows, sent once per site (a host with no site clears it).
  const toolsNow = async () =>
    toolsOf(opts.workflows ? ((await opts.workflows.list?.()) ?? []) : []);
  let toolsSent = "";
  let toolsHost = "";
  const newSiteTools = async () => {
    if (!opts.workflows) return null;
    const host = URL.canParse(page.url()) ? new URL(page.url()).host : "";
    if (host === toolsHost) return null;
    const all = await toolsNow().catch(() => null);
    // a catalog that failed to load: the next answer tries again
    if (!all) return null;
    toolsHost = host;
    const kit = toolkitFor(host, SITE_LOGINS, all);
    const key = kit?.sites.join(",") ?? "";
    if (key === toolsSent) return null;
    toolsSent = key;
    if (!kit) return kit;
    const byName = new Map(all.map((t) => [t.name, t]));
    const tools = await Promise.all(
      kit.tools.map((t) => {
        const full = byName.get(t.name);
        return full ? shown(full) : t;
      }),
    );
    return { ...kit, tools };
  };
  /**
   * A tool as this session would run it, defaults shown as code shows them: the schema's, the
   * saved plan's, the profile's own account. A login lists every account it can sign in as.
   */
  const shown = async (t: Tool) => {
    const saved = await (opts.workflows?.plan(t.name, {}) ?? Promise.resolve({})).catch(() => ({}));
    const login = t.name.endsWith("-login") && loginWorkflows().has(t.name);
    const takes = t.fields.some((f) => f.name === "account");
    const platform = login
      ? loginPlatform(t.name, {})
      : takes && t.site
        ? platformOf(t.site)
        : null;
    const accounts = platform ? await accountsOf(platform) : [];
    const own = accounts.find((a) => a.profile)?.account;
    const given = { ...saved, ...(own && !accountIn(saved) ? { account: own } : {}) };
    return {
      name: t.name,
      aim: t.aim,
      inputs: redactText(signature(t.fields, given)),
      ...(login && accounts.length ? { accounts } : {}),
    };
  };
  // Each login's stored accounts, read once a session: what a wall and a login tool list.
  const accountCache = new Map<string, Promise<LoginAccount[]>>();
  const accountsOf = (site: string): Promise<LoginAccount[]> => {
    const platform = credentialFor(SITE_LOGINS, site).split("@")[0] ?? site;
    const got =
      accountCache.get(platform) ??
      (opts.accounts?.(platform) ?? Promise.resolve([])).then(
        (rows) => loginAccounts(opts.site, platform, SITE_LOGINS, rows),
        () => [],
      );
    accountCache.set(platform, got);
    return got;
  };
  /**
   * plan.account when none is given or saved: the profile's own account on the workflow's
   * platform. A login with none must name one; another workflow runs bare (guarded at walls).
   */
  const accountDefault = async (
    name: string,
    site: string | undefined,
    given: Record<string, unknown>,
  ): Promise<{ account?: string }> => {
    if (accountIn(given)) return {};
    const login = name.endsWith("-login") && loginWorkflows().has(name);
    const platform = login ? loginPlatform(name, given) : site ? platformOf(site) : null;
    if (!platform) return {};
    const accounts = await accountsOf(platform);
    const own = accounts.find((a) => a.profile);
    if (own) return { account: own.account };
    if (login && accounts.length)
      throw new Error(
        `flow ${name}: name an account in plan.account, one of: ${accounts.map((a) => `${a.account} (${a.roles.join(", ") || a.user})`).join("; ")}`,
      );
    return {};
  };
  /** The platform a login tool signs in to; `page-login`'s is its plan's site, else the session's. */
  const loginPlatform = (name: string, given: Record<string, unknown>) =>
    name === PAGE_LOGIN
      ? platformOf(typeof given.site === "string" ? given.site : opts.site)
      : name.slice(0, -"-login".length);
  const withAccounts = async <W extends (Wall & { signIn?: string }) | null>(wall: W) => {
    if (!wall || wall.kind === "captcha") return wall;
    // no `<site>-login`: the page's own boxes, when the session's site has a stored account
    const signIn = wall.signIn ?? PAGE_LOGIN;
    const accounts = await accountsOf(loginPlatform(signIn, {}));
    if (!accounts.length) return wall;
    return { ...wall, signIn, accounts };
  };
  /** Solves tried per page (origin + path), `open`'s own try included. */
  const captchaTries = new Map<string, number>();
  const pageKey = (url: string) =>
    URL.canParse(url) ? new URL(url).origin + new URL(url).pathname : url;
  const triesLeft = (key = pageKey(page.url())) =>
    Math.max(0, CAPTCHA_TRIES - (captchaTries.get(key) ?? 0));
  const captchaNext = (left: number, code: string | null, widget: boolean) =>
    code === "no-eyes"
      ? `${TO_PERSON} (no model that sees: only checkboxes solve)`
      : code === "person"
        ? `${TO_PERSON} (this captcha is never solved by machine)`
        : code === "banned"
          ? "the site's anti-bot blocked this IP: a new IP (another egress), not another solve"
          : left
            ? widget
              ? '{"cmd":"captcha"} before you submit'
              : '{"cmd":"captcha"}'
            : TO_PERSON;
  /**
   * One solve, counted against the page. The flow note replays it only when it worked.
   * Answers the outcome with `wallStill` (ticked, the wall's words stay), `triesLeft` and `next`.
   */
  const solveHere = async () => {
    const key = pageKey(page.url());
    captchaTries.set(key, (captchaTries.get(key) ?? 0) + 1);
    const got: CaptchaOutcome = await fp.captcha();
    page = fp.page;
    if (got.solved) {
      journal({ kind: "note", text: "solved a captcha here: `await fp.captcha()`" });
      // Cloudflare reloads the page once the box is ticked
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
    }
    let wall = await looksLikeWall(page).catch(() => null);
    // ticked: the wall's words go on the page's own time (Cloudflare reloads)
    for (let t = 0; got.solved && wall?.kind === "captcha" && t < 5_000; t += 500) {
      await page.waitForTimeout(500);
      wall = await looksLikeWall(page).catch(() => null);
    }
    const code = failCode(got);
    const still = wall?.kind === "captcha";
    const left = triesLeft(key);
    stepCaptcha = {
      solved: got.solved,
      kind: got.kind,
      vendor: got.vendor,
      ...(code ? { code } : {}),
      ...(still ? { wallStill: true } : {}),
      triesLeft: left,
    };
    const answer = {
      ...got,
      ...(code ? { code } : {}),
      ...(got.solved && still ? { wallStill: true } : {}),
      triesLeft: left,
      // nothing found and no wall words: the page is past it
      ...((got.solved && !still) || (code === "none" && !still)
        ? {}
        : { next: captchaNext(left, code, false) }),
    };
    return { answer, wall };
  };
  /** After a load: a captcha wall solved once while tries are left, then the wall and any captcha still there. */
  const wallAndCaptcha = async () => {
    let wall = await looksLikeWall(page);
    let solved: Awaited<ReturnType<typeof solveHere>>["answer"] | null = null;
    if (wall?.kind === "captcha" && triesLeft() > 0) {
      // the widget's frame comes after the wall's words: a solve before it finds nothing
      await page.waitForLoadState("load", { timeout: 5_000 }).catch(() => undefined);
      ({ answer: solved, wall } = await solveHere());
    }
    const captcha = solved ?? (await captchaSeen(wall));
    return {
      ...(captcha ? { captcha } : {}),
      wall: await withAccounts(wallAnswer(wall, page.url())),
    };
  };
  /** Code fields already named in an answer, by page and label: said once. */
  const codeShown = new Set<string>();
  /** An empty one-time-code field after a command, once: the exact `place` that fills it (WA-1572). */
  const codeSeen = async () => {
    const f = await pageCall(page, "explore.codeField").catch(() => null);
    if (!f) return null;
    const secret = typedAddress ? "code" : "code@<the address the site sent it to>";
    // said again only when the advice changes (an address typed since)
    const key = `${page.url().split(/[?#]/)[0]} ${f.label} ${secret}`;
    if (codeShown.has(key)) return null;
    codeShown.add(key);
    const hints = Object.fromEntries(
      Object.entries(f.hints).filter(([, v]) => v !== null && v !== "" && v !== undefined),
    );
    return {
      seen: f.label,
      next: `{"cmd":"place","hints":${JSON.stringify(hints)},"secret":"${secret}"}: the code is read from that inbox for you; never open the mail`,
    };
  };
  /** A captcha the page shows after a command: a wall (its words) or a widget (its frame), with what to do. */
  const captchaSeen = async (known?: Wall | null) => {
    const [wall, frame] = await Promise.all([
      known === undefined ? looksLikeWall(page).catch(() => null) : known,
      captchaInView(page).catch(() => null),
    ]);
    const seen = wall?.kind === "captcha" ? "wall" : frame ? "widget" : null;
    if (!seen) return null;
    const left = triesLeft();
    stepCaptcha ??= { seen, triesLeft: left };
    return {
      seen,
      ...(frame ? { frame } : {}),
      triesLeft: left,
      next: captchaNext(left, null, seen === "widget"),
    };
  };
  /**
   * A block the page or its captcha shows, noted for escalation (`browser/egress`): the
   * answer's `blocked` ({code, next}); nothing when there is none or escalation is off.
   */
  const blockedAt = async (status = 0, captcha?: unknown) => {
    if (!fp.blocked) return {};
    const c = captcha as
      | { solved?: unknown; vendor?: string | null; code?: string; triesLeft?: number }
      | undefined;
    const code =
      (c && typeof c.solved === "boolean"
        ? blockOfCaptcha(
            { solved: c.solved, vendor: c.vendor ?? null, code: c.code ?? null },
            c.triesLeft ?? 0,
          )
        : null) ??
      // a captcha not tried yet is the agent's next step (`next`), not a block
      (await blockOn(page, status, { captchaFirst: true }).catch(() => null));
    const said = code ? fp.blocked(code) : null;
    return said ? { blocked: said } : {};
  };
  const looked = async (c: Command, wait: boolean) => {
    if (!LOOKS.has(c.cmd)) return { answer: await act(c, wait), rows: null };
    const before = await rows();
    const seen = dialogs.count();
    const files = downloads.count();
    const errs = pageErrors.count();
    const hadTabs = new Set(stepTabs);
    const out = await act(c, wait).finally(() => overlay.after(fp.page));
    page = fp.page;
    const after = await rows();
    const diff = pageChange(before, after);
    // a placed secret's own row shows its choice: masked, as the value never comes back
    const seal = (r: string) =>
      r
        .replace(/\[value=[^\]]*\]/g, `[value=${REDACTED}]`)
        .replace(/ text=.*$/, ` text=${REDACTED}`);
    const changed =
      c.cmd === "place"
        ? {
            ...diff,
            added: diff.added.map(seal),
            ...(diff.changed ? { changed: diff.changed.map(seal) } : {}),
          }
        : diff;
    lastChanged = changed.added.length + changed.gone + (changed.more ?? 0) > 0;
    const opened = dialogs.since(seen);
    if (downloads.count() > files)
      await Promise.race([downloads.settled(), new Promise((r) => setTimeout(r, 30_000))]);
    const got = downloads.since(files);
    // the page threw during the act: the reason a click seems to do nothing
    const thrown = pageErrors.since(errs);
    // a tab the act opened: `page` with its index goes there; the next `open` closes it
    const all = page.context().pages();
    const tabs = [...stepTabs]
      .filter((p) => !hadTabs.has(p) && !p.isClosed())
      .map((p) => ({ index: all.indexOf(p), url: p.url() }));
    const captcha =
      CAPTCHA_SELF.has(c.cmd) || (out && typeof out === "object" && "captcha" in out)
        ? null
        : await captchaSeen();
    const oneTimeCode = c.cmd === "place" ? null : await codeSeen();
    return {
      answer: {
        ...(out as object),
        ...(captcha ? { captcha } : {}),
        ...(oneTimeCode ? { oneTimeCode } : {}),
        changed,
        ...(tabs.length ? { tabs } : {}),
        ...(opened.length ? { dialogs: opened } : {}),
        ...(thrown.length ? { pageErrors: thrown.slice(-5).map((e) => e.message) } : {}),
        ...(got.length ? { downloads: got } : {}),
      },
      rows: after,
    };
  };
  /**
   * What a person did since the agent's last command, once: the count, where
   * the page was and is, and what changed on it. The agent reads this as
   * "someone got me past it": it re-reads the page instead of redoing the step.
   */
  const helpedSince = async () => {
    if (!helpedActs || steer.paused()) return null;
    const acts = helpedActs;
    helpedActs = 0;
    journal({ kind: "note", text: `a person did ${acts} act(s) by hand here, unpaused` });
    const now_ = await rows();
    const out = {
      acts,
      ...(left ? { from: shortUrl(left.url) } : {}),
      url: shortUrl(page.url()),
      ...(left?.rows ? { changed: pageChange(left.rows, now_) } : {}),
      note: "A person acted in the browser since your last command. The page is where they left it: read it, do not redo their step.",
    };
    left = { url: page.url(), rows: now_ };
    return out;
  };
  overlay.onSteer((st) => steer.onSteer(st));
  /** A script that clicks, on a page that shows a spending button, needs the click's yes first. */
  const scriptGate = async (js: string, wait: boolean) => {
    if (!scriptActs(js)) return;
    const labels = await pageCall(page, "explore.buttonLabels").catch(() => [] as string[]);
    const spend = labels
      .map((text) => paymentGate("click", { text: text.trim().slice(0, 200) }))
      .find((w) => w !== null);
    if (spend)
      await decide(
        `code_eval ${js.slice(0, 80)}`,
        `run a script on a page where it can ${spend.replace(/^press /, "press ")}`,
        page.url(),
        wait,
      );
  };

  /**
   * `flow`: a compiled workflow on this page (designs/2026-10-29-explore-flow.md). Its browser
   * legs run on the session's own FlowPage; each money act passes this session's gate first.
   */
  const flowRuns = new Map<string, { fx: Effects; gate: OpenGate | null }>();
  /** A secret flow runs: no pictures, rows or flat journal. */
  let secretFlow = false;
  // legs of another site a workflow ran on this profile: said in its answer
  const crossSite = new Set<string>();
  /** The payment refusal a flow's act met: the command answers with it, not with a failed step. */
  let flowGated: PaymentGate | null = null;
  const unpaused = steer.unpaused;
  /** A flow's acts journaled flat, as the same commands would be: a mixed session saves as one recording. */
  const journalOp = (op: Op, hints: Hints) => {
    const t = { hints } as Target;
    if (op.kind === "click") journalAct(t, (target) => ({ kind: "click", target }));
    else if (op.kind === "fill") {
      const secret =
        looksLikeSecretField(toLocatorHints(t.hints)) ||
        looksLikeSecretValue(op.value) ||
        holdsSecret(op.value);
      journalAct(t, (target) => ({
        kind: "input",
        target,
        value: secret ? REDACTED : op.value,
        redacted: secret,
      }));
    } else if (op.kind === "select")
      journalAct(t, (target) => ({ kind: "select", target, value: op.value }));
    else if (op.kind === "press")
      journalAct(t, (target) => ({ kind: "press", target, key: op.key }));
    else if (op.kind === "hover") journalAct(t, (target) => ({ kind: "hover", target }));
    else if (op.kind === "script")
      journal({
        kind: "code_eval",
        target: pageWide(hints) ? null : toLocatorHints(t.hints),
        ...keepScript(op.js, holdsSecret),
        does: scriptDoes(op.js),
      });
    // upload: the flow's own paths or bytes; a recording names stored files, so none
  };
  const flowPage = (
    flow: BrowserFlow<unknown, unknown>,
    wait: boolean,
    o: { journal?: boolean } = {},
  ): FlowPage => {
    const quiet = flow.secret === true;
    // `code` journals itself as one row: its inner ops are not replayed on their own.
    const journals = !quiet && o.journal !== false;
    /** One row per step, as a flow draws its own; a pause holds the next step. */
    const step = async <T>(
      s: { cmd: string; goal: string; hints?: Hints; url?: string },
      run: () => Promise<T>,
      answer?: (r: T) => unknown,
    ): Promise<T> => {
      await unpaused();
      page = fp.page;
      if (quiet) return run();
      const from = page.url();
      const began = now();
      await overlay.begin(page, s.cmd);
      if (s.hints) await overlay.flash(page, s.hints, `${s.cmd}: ${s.goal}`);
      let failed: unknown = null;
      let got: T | undefined;
      try {
        got = await run();
        return got;
      } catch (err) {
        failed = err;
        throw err;
      } finally {
        page = fp.page;
        await overlay.after(page);
        // An open's goal holds the whole URL: the row shows its host and path only.
        const c = { cmd: s.cmd, hints: s.hints, url: s.url, ...(s.url ? {} : { goal: s.goal }) };
        await overlay.end(
          page,
          traceRow(c as unknown as Command, failed, now() - began, {
            from,
            to: page.url(),
            ...(answer && got !== undefined ? { answer: answer(got) } : {}),
          }),
        );
      }
    };
    const money = (op: Op) =>
      op.kind === "click" || (op.kind === "press" && activates(op.key))
        ? "click"
        : op.kind === "fill" || op.kind === "select"
          ? op.kind
          : null;
    return {
      ...fp,
      // Live, not copied: after `switchTo` (a popup) it is the page acted on now.
      get page() {
        return fp.page;
      },
      // An agent at the console is the person here: the flow answers at once with why, no
      // silent 5-minute hold for a hand in the window (12-03: it looked like a hang)
      ...(opts.driver === "person"
        ? {}
        : {
            person: async (reason: string) => {
              const err = new NeedsHuman(
                `${flow.site}: ${reason} (at ${fp.page.url().replace(/\?.*/, "")})`,
              );
              err.person = true;
              throw err;
            },
          }),
      open: (url, o) =>
        step({ cmd: "open", goal: `open ${url}`, url }, async () => {
          await fp.open(url, o);
          if (journals) journal({ kind: "navigate" });
        }),
      read: (hints) =>
        step(
          { cmd: "read", goal: "read", hints },
          () => fp.read(hints),
          (text) => ({ as: "text", text }),
        ),
      act: (op, hints, o) =>
        step({ cmd: op.kind, goal: o.goal, hints }, async () => {
          const kind = money(op);
          let spent: Awaited<ReturnType<typeof gate>> = null;
          try {
            if (kind) spent = await gate(kind, { hints } as Target, wait);
            if (op.kind === "script") await scriptGate(op.js, wait);
          } catch (err) {
            if (err instanceof PaymentGate) flowGated = err;
            throw err;
          }
          await fp.act(op, hints, o);
          page = fp.page;
          if (journals) journalOp(op, hints);
          if (spent?.charges) await reportSpend(spent);
        }),
    };
  };
  /**
   * Explore as the workflow's browser: its legs run here, any site's (a guide, not a lock). A wall
   * signs in as the leg's site: labelled by plan.account or the profile's own account. A bare leg
   * of another platform has neither: it stops at the wall, which names the login and its accounts.
   */
  const onPage = (wait: boolean): FlowRunner => ({
    run: async <I, O>(flow: BrowserFlow<I, O>, input: I): Promise<O> => {
      const platform = platformOf(flow.site);
      const other = !flow.site.includes("@") && platform !== platformOf(opts.site);
      if (other) crossSite.add(`${flow.site}/${flow.name}`);
      leg.site = flow.site;
      leg.stop = other
        ? `${flow.site}/${flow.name} met a sign-in wall; this profile has no ${platform} account: run flow ${loginName(platform)} or this one with plan.account`
        : null;
      secretFlow = flow.secret === true;
      const mark = fp.network?.last() ?? 0;
      try {
        return await flow.run(flowPage(flow as BrowserFlow<unknown, unknown>, wait), input);
      } finally {
        leg.site = null;
        leg.stop = null;
        if (secretFlow) {
          await settle(fp.page).catch(() => undefined);
          fp.network?.forget(mark);
        }
        secretFlow = false;
      }
    },
  });
  const runWorkflow = async (c: Extract<Command, { cmd: "flow" }>, wait: boolean) => {
    const from = opts.workflows;
    if (!from) throw new Error("flow: no workflows in this session (the CLI's explore has them)");
    const workflow = await from.get(c.name);
    if (!workflow)
      throw new Error(`flow: no compiled workflow ${c.name}; see: autobrowse workflows`);
    const given = await from.plan(c.name, c.plan ?? {});
    const raw = {
      ...(await accountDefault(c.name, workflow.site, given)),
      ...(c.name === PAGE_LOGIN ? { site: opts.site } : {}),
      ...given,
    };
    const plan = workflow.plan.parse({ dryRun: false, ...raw });
    crossSite.clear();
    if (c.fresh) flowRuns.delete(c.name);
    const run = flowRuns.get(c.name) ?? { fx: memoryEffects().fx, gate: null };
    flowRuns.set(c.name, run);
    const deps = compiledDeps(onPage(wait), {
      account: accountIn(raw),
      ...(opts.audit ? { audit: opts.audit } : {}),
      ...(opts.sink ? { sink: opts.sink } : {}),
      ...(from.keys ? { keys: from.keys } : {}),
    });
    const at = () => new Date().toISOString();
    // The gate it stopped on: the same command sent again answers it.
    if (run.gate?.name === "human")
      await applyAnswer(run.fx, run.gate, {
        approved: true,
        note: "explore: sent again",
        at: at(),
      });
    else if (run.gate?.name === "choose" && c.choice)
      await applyAnswer(run.fx, run.gate, { approved: true, note: c.choice, at: at() });
    run.gate = null;
    journal({ kind: "note", text: `flow ${c.name} start` });
    /** The hub row's step line: the step about to run, from the run state. */
    const stepOut = async () => {
      const results = (await run.fx.get<Results>(KEYS.results)) ?? {};
      const name = nextStep(workflow, results);
      const k = name ? workflow.steps.findIndex((s) => s.name === name) + 1 : 0;
      if (name && k)
        live?.flow({
          type: "workflow",
          name: c.name,
          step: k,
          of: workflow.steps.length,
          at: name,
        });
    };
    const answer = async (status: RunStatus) => {
      // waiting at a gate keeps the line; any other end takes it away
      if (status !== "waiting") live?.flow(null);
      const o = await outcomeOf(run.fx, workflow, status);
      // Done or refused: nothing to go on from. Failed or waiting: the next call goes on.
      if (status === "done" || status === "rejected") flowRuns.delete(c.name);
      journal({ kind: "note", text: `flow ${c.name} ${status}` });
      page = fp.page;
      const g = run.gate;
      const account = accountIn(raw);
      // a guarded leg stopped at a sign-in: the wall, its login and accounts, as `open` answers
      const shown = status === "failed" ? await looksLikeWall(page).catch(() => null) : null;
      const wall = shown ? await withAccounts(wallAnswer(shown, page.url())) : null;
      const captcha = status === "failed" ? await captchaSeen(shown) : null;
      return JSON.parse(
        redactText(
          JSON.stringify({
            flow: c.name,
            status,
            steps: o.results,
            ...(g ? { gate: { name: g.name, step: g.step, prompt: g.prompt } } : {}),
            ...(account ? { account } : {}),
            ...(crossSite.size ? { otherSite: [...crossSite] } : {}),
            ...(wall ? { wall } : {}),
            ...(captcha ? { captcha } : {}),
            url: page.url(),
          }),
        ),
      ) as unknown;
    };
    try {
      for (;;) {
        flowGated = null;
        await stepOut();
        const a = await advance(run.fx, workflow, deps, plan);
        // Kept: the step that met the gate runs again on the next call.
        if (flowGated) throw flowGated;
        if (a.kind === "continue") continue;
        if (a.kind === "finished") return answer(a.status);
        const g = a.gate;
        if (g.name === "human" || g.name === "choose") {
          run.gate = g;
          return answer("waiting");
        }
        try {
          if (!approvals) throw new PaymentGate(g.prompt, "no-approver");
          await approvals.decide(
            // the question in the key: a changed draft is a new ask
            `flow ${c.name} ${g.step} ${g.name} ${g.prompt}`,
            { what: `${c.name}: ${g.prompt}`, url: page.url(), site: opts.site },
            wait,
          );
        } catch (err) {
          if (!(err instanceof PaymentGate) || err.reason !== "denied") throw err;
          await applyAnswer(run.fx, g, {
            approved: false,
            note: "explore: a person said no",
            at: at(),
          });
          return answer("rejected");
        }
        await applyAnswer(run.fx, g, {
          approved: true,
          note: "explore: a person said yes",
          at: at(),
        });
      }
    } catch (err) {
      // An ask or a refusal: the run is kept, the journal says where it stopped.
      journal({ kind: "note", text: `flow ${c.name} stopped` });
      // an ask out over the socket still waits at its gate; anything else ends the line
      if (!(err instanceof PaymentGate && err.reason === "asked")) live?.flow(null);
      throw err;
    }
  };

  /**
   * Saved call results of `code`, by its `as` and plan, beside the journal: a resend after a fix
   * goes on from the call that failed, across a kept close. Gone with the journal.
   */
  const codeFile = opts.journalFile ? `${opts.journalFile}.code` : null;
  let codeSaved: Map<string, Map<string, { value: unknown }>> | null = null;
  const codeScopes = () => {
    if (codeSaved) return codeSaved;
    codeSaved = new Map();
    if (codeFile && existsSync(codeFile))
      for (const line of readFileSync(codeFile, "utf8").split("\n")) {
        if (!line.trim()) continue;
        try {
          const r = JSON.parse(line) as { scope: string; key?: string; value?: unknown };
          if (r.key === undefined) codeSaved.delete(r.scope);
          else
            codeSaved.set(
              r.scope,
              (codeSaved.get(r.scope) ?? new Map()).set(r.key, { value: r.value }),
            );
        } catch {
          // cut by a crash
        }
      }
    return codeSaved;
  };
  const codeWrite = (row: object) => {
    if (codeFile) appendFileSync(codeFile, `${JSON.stringify(row)}\n`, { mode: 0o600 });
  };
  const codeStore = (scope: string, fresh: boolean): CodeStore => {
    const all = codeScopes();
    if (fresh && all.delete(scope)) codeWrite({ scope });
    const mine = all.get(scope) ?? new Map<string, { value: unknown }>();
    all.set(scope, mine);
    return {
      get: (key) => mine.get(key),
      set: (key, value) => {
        mine.set(key, { value });
        codeWrite({ scope, key, value });
      },
    };
  };
  const runCodeHere = async (c: Extract<Command, { cmd: "code" }>, wait: boolean) => {
    const plan = c.plan ?? {};
    for (const text of [c.code, ...Object.values(plan)])
      if (holdsSecret(text) || redactText(text) !== text)
        throw new Error("code: it holds a secret; `place` it on the page, never in code or plan");
    const store = codeStore(planScope({ as: c.as, plan }), c.fresh === true);
    const here = flowPage(
      { site: opts.site, name: "code" } as BrowserFlow<unknown, unknown>,
      wait,
      {
        journal: false,
      },
    );
    const shown = (o: object) => JSON.parse(redactText(JSON.stringify(o))) as unknown;
    try {
      const r = await runCode(
        here,
        { code: c.code, plan },
        {
          store,
          trace: (row) => logged((h) => h.call(row)),
          deadline: now() + CODE_MS,
          passThrough: (err) => err instanceof PaymentGate,
          ...(c.started ? { started: c.started } : {}),
        },
      );
      page = fp.page;
      journal({ kind: "code", code: c.code, as: c.as, plan });
      return shown({
        as: c.as,
        rows: r.rows.length,
        calls: r.calls,
        stored: r.stored,
        first: r.rows.slice(0, 5),
        ...(r.log === undefined ? {} : { log: r.log }),
        url: page.url(),
      });
    } catch (err) {
      if (!(err instanceof CodeFailed)) throw err;
      page = fp.page;
      const r = err.result;
      return shown({
        as: c.as,
        rows: r.rows.length,
        calls: r.calls,
        stored: r.stored,
        failed: r.failed,
        url: page.url(),
      });
    }
  };

  /** Every command, batch steps too: the look-only refusal, then the answer's page text fenced. */
  const act = async (given: Command, wait: boolean): Promise<unknown> => {
    if (opts.lookOnly && !LOOK_ONLY.has(given.cmd))
      throw new Error(`${given.cmd}: refused, this session is look-only (explore --look-only)`);
    const allow = opts.allowHosts;
    const outside = (u: string) => !!allow && !urlAllowed(u, allow);
    const seen = landings;
    // an outside page not yet blanked: a read now holds its text (`open` replaces it)
    const before = given.cmd === "open" ? "about:blank" : fp.page.url();
    const raw = await actRaw(given, wait);
    // barrier: the reply comes after every earlier navigation event, so `landings` is current
    const href = allow ? await pageCall(fp.page, "doc.href").catch(() => fp.page.url()) : "";
    // a hop's outside page loaded mid-command: what it read may hold that page's text
    if (landings !== seen || outside(before) || outside(href) || outside(fp.page.url())) {
      // the error names the page's URL: wait out the blank
      if (allow)
        await fp.page
          .waitForURL((u) => urlAllowed(u.href, allow), { timeout: 3000 })
          .catch(() => undefined);
      throw new Error(
        `${given.cmd}: the page left this session's sites mid-command and was blanked; its answer is dropped`,
      );
    }
    return fence.answer(given.cmd, raw, originOf(fp.page.url()));
  };
  const actRaw = async (given: Command, wait: boolean): Promise<unknown> => {
    // ⌘⇧O closed this browser; the person's Chrome has the profile now. A close still ends it.
    if (live?.moved && given.cmd !== "close")
      throw new Error(
        opts.bringBack
          ? `the session moved to a Chrome window: \`autobrowse bring-back ${port}\` brings it back, or stop it`
          : "the session moved to a window: stop it, the person finishes there",
      );
    // past the proxy byte cap every request is refused: the session is a person's now
    if (fp.capped?.() && given.cmd !== "close")
      throw new ProxyCapped(
        "the session used its proxy byte cap: a person's (it is not tried on the proxy again)",
      );
    page = fp.page;
    // A mark from the last picture, or a ref from the last aria, acts and journals as the control's own hints.
    const h = "hints" in given ? given.hints : undefined;
    const cmd = h?.mark
      ? ({ ...given, hints: await marks.hints(page, h.mark) } as Command)
      : h?.ref
        ? ({ ...given, hints: await refHints(page, h.ref) } as Command)
        : given;
    // A target on no frame that the page lacks is looked for in its iframes (card fields, a
    // bank's challenge). A fill or place gives frames still loading a moment.
    const framed =
      "hints" in cmd && cmd.hints && !cmd.hints.frame
        ? ({
            ...cmd,
            hints: await withFrame(
              page,
              cmd.hints as Hints,
              WAITS_FOR_CONTROL.has(cmd.cmd) ? FRAME_MS : 0,
            ),
          } as Command)
        : cmd;
    // Plain hints that match two or more on screen: no act; the matches answer (target-matches.ts).
    const c =
      !h?.mark && !h?.ref && ONE_TARGET.has(framed.cmd) && "hints" in framed && framed.hints
        ? ({ ...framed, hints: await oneTarget(page, framed.hints as Hints) } as Command)
        : framed;
    if (overlay.enabled && LOOKED_AT.has(c.cmd) && "hints" in c && c.hints)
      await overlay.flash(
        page,
        c.hints as Hints,
        c.cmd,
        "goal" in c && c.goal ? String(c.goal) : undefined,
      );
    if (c.cmd !== "open" && !KEEPS_LOAD.has(c.cmd)) asLoaded = false;
    if (
      c.cmd === "fill" ||
      c.cmd === "place" ||
      c.cmd === "select" ||
      c.cmd === "type" ||
      c.cmd === "paste"
    )
      typedOnPage = true;
    switch (c.cmd) {
      case "window": {
        // headless Chrome still answers bounds: a placed window nobody sees
        if (!inWindow)
          throw new Error(
            live
              ? "this session shows in the live view: no window to place"
              : "this session is headless: no window to place. Stop it, then start it again with --headed",
          );
        const { cmd: _, place, ...want } = c;
        // a preset or notation, as `explore --window` takes it
        return {
          window: await windowBounds(
            page,
            place ? { ...(await windowPlace(place)), ...want } : want,
          ),
        };
      }
      case "overlay": {
        const { cmd: _, refs, on, name, color, person, ...fields } = c;
        if (person) return { person: await overlay.person(person) };
        if (name !== undefined || color !== undefined) overlay.who(name, color);
        if (on !== undefined) await overlay.toggle(page, on);
        if (on === false) return { drawn: false };
        return overlay.set(page, {
          ...fields,
          ...(refs ? { refs: refs.map((r) => ({ n: r.n, hints: r.hints as Hints })) } : {}),
        });
      }
      case "open": {
        // Through the runner: a wall its URL shows (the login page) is signed through. One only
        // the text suggests comes back as the wall, with the site's sign-in tool: the agent judges.
        // A captcha wall: solved here once (a checkbox by a human click, a picture by the eyes); unsolved, it comes back.
        if (opts.allowHosts && !urlAllowed(c.url, opts.allowHosts)) throw outsideSession(c.url);
        // start.sh <site> <url> loaded it; a second load is a flash on a film. Later opens always load (a reopen re-reads a page).
        if (!c.reload && asLoaded && samePage(page.url(), c.url)) {
          const here = await wallAndCaptcha();
          return {
            url: page.url(),
            stayed: true,
            ...here,
            ...(await blockedAt(0, here.captcha)),
          };
        }
        // the main frame's last document answer: a 404 or 401 page reads like any other
        let status = 0;
        const onDoc = (r: Response) => {
          if (r.request().isNavigationRequest() && r.frame() === r.frame().page().mainFrame())
            status = r.status();
        };
        page.context().on("response", onDoc);
        try {
          // An agent at the console picks the account: open never signs in; the wall lists them.
          await fp.open(c.url, { allowWall: opts.signInOn !== "any" || !opts.login });
        } catch (err) {
          if (!(err instanceof NeedsHuman) || (await looksLikeWall(page))?.kind !== "captcha")
            throw err;
        } finally {
          page.context().off("response", onDoc);
        }
        journal({ kind: "navigate" });
        asLoaded = !openedOnce;
        openedOnce = true;
        // `open` goes to the main page: the tabs earlier steps opened are behind it now.
        page = fp.page;
        const closedTabs = await closeStepTabs();
        const after = await wallAndCaptcha();
        return {
          url: page.url(),
          ...(status >= 400 ? { status } : {}),
          ...(closedTabs ? { closedTabs } : {}),
          ...after,
          ...(await blockedAt(status, after.captcha)),
        };
      }
      case "click": {
        const press = {
          ...(c.count && c.count > 1 ? { count: c.count } : {}),
          ...(c.button && c.button !== "left" ? { button: c.button } : {}),
          ...(c.modifiers?.length ? { modifiers: c.modifiers } : {}),
        };
        const given = c.at ? await cssPoint(c.at, c.unit) : undefined;
        // no hints: `at` is a page point (a canvas board); gated and journaled as the element under it
        const point = c.hints ? undefined : given;
        const under = point ? await pointHints(page, point) : null;
        if (point && !under)
          throw new Error(
            `click: nothing at ${point.x},${point.y}: a page point is viewport CSS px (unit "device" for a screenshot's px)`,
          );
        const t = (under ? { hints: under.hints } : c) as Target;
        const at = under ? under.at : given;
        const reads = `${t.hints?.name ?? ""} ${t.hints?.text ?? ""}`;
        if (opts.once && !onceNow && ONCE_CLICK.test(reads))
          throw new Error(
            `click: "${reads.trim()}" may send, apply or pay: give it an id and "once": true ({"cmd":"click",…,"id":"submit-1","once":true}), so a retry never sends it twice`,
          );
        const spent = await gate("click", t, wait);
        const billing = spent ? await fillBilling() : [];
        await hands.think(page);
        const kind = await actKind(find(t));
        const tab = kind.tab ? tabWaiter(page, actMs) : null;
        if (point) await hands.clickAt(page, point, press);
        else await hands.click(find(t), { timeout: actMs, ...press, ...(at ? { at } : {}) });
        await settle(page);
        await tab?.();
        journalAct(t, (target) => ({
          kind: "click",
          target,
          ...(at ? { at } : {}),
          ...(point ? { point } : {}),
          ...press,
        }));
        const invalid = kind.submits ? await refusedFields(find(t)) : [];
        // A receipt only for the click that takes money; checkout or "add a card" only led there.
        const set = {
          ...(billing.length ? { billing } : {}),
          ...(invalid.length ? { invalid } : {}),
        };
        if (spent?.charges) return { url: page.url(), ...set, told: await reportSpend(spent) };
        return { url: page.url(), ...set };
      }
      case "hover": {
        await hands.think(page);
        await hands.hover(find(c), { timeout: actMs });
        await settle(page);
        journalAct(c, (target) => ({ kind: "hover", target }));
        return { url: page.url() };
      }
      case "drag": {
        await hands.think(page);
        await hands.drag(find(c), c.from, c.to, { timeout: actMs });
        await settle(page);
        return { url: page.url() };
      }
      case "fill": {
        await checkFill(find(c), c.value, actMs);
        await gate("fill", c, wait);
        await hands.think(page);
        stepTyped = await hands.type(find(c), c.value, { timeout: actMs });
        noteAddress(c.value);
        const secret =
          looksLikeSecretField(toLocatorHints(c.hints)) || looksLikeSecretValue(c.value);
        journalAct(c, (target) => ({
          kind: "input",
          target,
          value: secret ? REDACTED : c.value,
          redacted: secret,
        }));
        return { ok: true };
      }
      case "place": {
        const bank = bankCodeSecret(c.secret);
        if (bank) return placeBankCode(c, bank);
        const card = cardSecret(c.secret);
        if (card) return placeCard(c, card, wait);
        const own = profileSecret(c.secret);
        // a mailed or texted code is spent once read: the box must be there first (BAE 12-26: a wrong
        // hint used up the only passcode, and every later ask found none)
        if (/(^|\.)code$/.test(c.secret) || codeAddress(c.secret) !== null)
          await find(c).waitFor({ state: "attached", timeout: actMs });
        const value = own ? await profileValue(c.secret, own) : await sessionSecret(c.secret);
        const host = new URL(page.url()).host;
        // profile field: the person's own. mailed code: minutes-long, good only where it was sent
        // (William 12-05). Logins, passwords and authenticator codes keep the host guard.
        const mailed = c.secret === "code" || codeAddress(c.secret) !== null;
        const allowed = !!own || mailed || !opts.secretHosts || opts.secretHosts(host, c.secret);
        await opts.audit?.record({
          at: new Date().toISOString(),
          credential: opts.site,
          field: "secret",
          site: opts.site,
          url: urlWithoutQuery(page.url()),
          by: `place ${c.secret}`,
          allowed,
        });
        if (!allowed)
          throw new SecretLeak(
            opts.site,
            host,
            `${c.secret}`,
            "a signup that moves to a parent's identity host lists it in SIGNUP_ALSO_HOSTS",
          );
        await gate("fill", c, wait);
        await hands.think(page);
        // A secret arrives whole, as autofill or a password manager puts it; nobody types a minted password.
        if (own) await placeOwn(c.secret, find(c), value, own.part);
        else await hands.paste(find(c), value, { timeout: actMs });
        if (/(^|\.)(email|username)$/.test(c.secret)) noteAddress(value);
        journalAct(c, (target) => ({
          kind: "input",
          target,
          value: REDACTED,
          redacted: true,
          secret: c.secret,
        }));
        return { ok: true, secret: c.secret };
      }
      case "select": {
        await checkSelect(find(c), c.value, actMs);
        await gate("select", c, wait);
        await hands.think(page);
        await chooseOption(find(c), c.value, actMs, hands);
        journalAct(c, (target) => ({ kind: "select", target, value: c.value }));
        return { ok: true };
      }
      case "upload": {
        await fp.act(
          { kind: "upload", files: await uploadFiles(c.files, wait) },
          c.hints as Hints,
          {
            goal: c.goal ?? "upload",
            timeoutMs: actMs,
          },
        );
        await settle(page);
        journalAct(c, (target) => ({ kind: "upload", target, files: c.files }));
        return { url: page.url() };
      }
      case "press": {
        // Enter or Space on a button is a click: the same gate, the same receipt.
        const spent = activates(c.key) ? await gate("click", c, wait) : null;
        const billing = spent ? await fillBilling() : [];
        await hands.think(page);
        const kind = activates(c.key) ? await actKind(find(c)) : null;
        const tab = kind?.tab ? tabWaiter(page, actMs) : null;
        await hands.press(find(c), c.key, { timeout: actMs });
        await settle(page);
        await tab?.();
        journalAct(c, (target) => ({ kind: "press", target, key: c.key }));
        const sent = kind?.submits || (kind?.field && c.key === "Enter");
        const invalid = sent ? await refusedFields(find(c)) : [];
        const set = {
          ...(billing.length ? { billing } : {}),
          ...(invalid.length ? { invalid } : {}),
        };
        if (spent?.charges) return { url: page.url(), ...set, told: await reportSpend(spent) };
        return { url: page.url(), ...set };
      }
      case "type": {
        // `hints`: click it first, so the keys land there and journal as its input.
        if (c.hints) {
          const t = c as Target;
          await gate("fill", t, wait);
          await hands.think(page);
          await hands.click(find(t), { timeout: actMs });
          await settle(page);
          journalAct(t, (target) => ({ kind: "click", target }));
        }
        // Into the control just clicked: journaled as its input, so the flow types it too.
        const into = lastClick;
        const held = into
          ? await pageCall(find(into), "explore.holdsFocus", undefined, { timeout: 2_000 }).catch(
              () => false,
            )
          : false;
        stepTyped = await hands.type(page, c.text, {
          timeout: actMs,
          ...(c.speed ? { speed: c.speed } : {}),
        });
        noteAddress(c.text);
        if (!into || !held)
          return {
            ok: true,
            journaled: false,
            note: "typed into a focus no clicked control holds: the recording lacks it; use fill",
          };
        const secret =
          looksLikeSecretField(toLocatorHints(into.hints)) || looksLikeSecretValue(c.text);
        journalAct(into, (target) => ({
          kind: "input",
          target,
          value: secret ? REDACTED : c.text,
          redacted: secret,
        }));
        return { ok: true };
      }
      case "paste": {
        // refused where anti-bot checks watch: a test, a sign-in, a captcha (paste.ts)
        const [wall, frame] = await Promise.all([
          looksLikeWall(page).catch(() => null),
          captchaInView(page).catch(() => null),
        ]);
        const refused = pasteRefusal({
          url: page.url(),
          preset: Boolean(opts.initScripts?.length),
          wall,
          captcha:
            wall?.kind === "captcha" || Boolean(frame) || captchaTries.has(pageKey(page.url())),
        });
        if (refused) throw new Error(refused);
        if (c.hints) {
          const t = c as Target;
          await gate("fill", t, wait);
          await hands.think(page);
          await hands.click(find(t), { timeout: actMs });
          await settle(page);
          journalAct(t, (target) => ({ kind: "click", target }));
        }
        const into = lastClick;
        const by = await pasteInto(page, into ? find(into) : page.locator(":root"), c.text);
        await settle(page);
        noteAddress(c.text);
        if (!into)
          return {
            ok: true,
            by,
            journaled: false,
            note: "pasted into a focus no clicked control holds: the recording lacks it",
          };
        const secret =
          looksLikeSecretField(toLocatorHints(into.hints)) || looksLikeSecretValue(c.text);
        journalAct(into, (target) => ({
          kind: "input",
          target,
          value: secret ? REDACTED : c.text,
          redacted: secret,
        }));
        return { ok: true, by };
      }
      case "key": {
        // Enter or Space presses whatever has focus: judged as a click on it.
        const focused = { ...c, hints: { css: "*:focus" } } as unknown as Target;
        const spent = activates(c.key) ? await gate("click", focused, wait) : null;
        await hands.press(page, c.key, { timeout: actMs });
        await settle(page);
        if (spent?.charges) return { url: page.url(), told: await reportSpend(spent) };
        return { url: page.url() };
      }
      case "scroll": {
        if (!c.dy && !c.dx && c.hints) {
          // only a look: an act scrolls to its control itself, so no flow needs this
          await find({ hints: c.hints }).scrollIntoViewIfNeeded({ timeout: actMs });
          await settle(page);
          return { url: page.url(), shown: true, scroll: (await scrollOf(page)) ?? null };
        }
        // the hands aim the pointer (the pane, else the page's content), then wheel or swipe
        const over = c.hints ? find({ hints: c.hints }) : undefined;
        const at = c.at ? await cssPoint(c.at, c.unit) : undefined;
        const way = {
          ...(c.dx ? { dx: c.dx } : {}),
          ...(at ? { at } : {}),
          ...(c.modifiers?.length ? { modifiers: c.modifiers } : {}),
        };
        const s = await scrollAndSettle(
          page,
          () => hands.scroll(page, c.dy ?? 0, { over, ...way }),
          {
            over,
            settle: () => settle(page),
          },
        );
        const row = {
          dy: c.dy ?? 0,
          ...way,
          ...(s.moved !== null ? { moved: s.moved } : {}),
          ...(s.loaded ? { loaded: true } : {}),
        };
        if (c.hints)
          journalAct({ hints: c.hints }, (target) => ({ kind: "scroll", ...row, target }));
        else journal({ kind: "scroll", ...row });
        return { url: page.url(), ...row, scroll: (await scrollOf(page)) ?? null };
      }
      case "aria": {
        // refs: `[ref=e12]` per line, iframes inline (`f1e3`), for `hints:{ref}`
        const ai = c.refs !== false;
        const tree = await (c.hints
          ? locate(page, c.hints as Hints).ariaSnapshot(ai ? { mode: "ai" } : {})
          : ai
            ? page.ariaSnapshot({ mode: "ai" })
            : ariaWithFrames(page)
        ).catch((e: Error) => `error: ${e.message}`);
        // Even raw: a password typed into a field is never something a caller may read back.
        const shown_ = out(redactAria(tree), c.raw);
        if (!tree.startsWith("error:")) {
          const key = `aria|${JSON.stringify(c.hints ?? null)}|${ai}|${!!c.raw}`;
          const delta = looks.look(key, page.url(), shown_.split("\n"), c.since);
          if (delta) return { since: delta };
        }
        const fit = fitText(shotsDir, "aria", shown_, c.limit ?? 12_000);
        const aria = fit.text;
        const whole = fit.whole ? { whole: fit.whole } : {};
        if (c.hints && tree.startsWith("error:"))
          return { aria, hint: 'see the page: {"cmd":"marks"}' };
        if (!c.extras || c.hints) return { aria, ...whole };
        const extras = (await extrasOf(page)).map((e) => ({ ...e, name: out(e.name, c.raw) }));
        return { aria, extras, ...whole };
      }
      case "snapshot": {
        const rows_ = (await snapshotPage(page, c.limit ?? 120))
          .split("\n")
          .map((r) => redactRow(r));
        const delta = looks.look(`snapshot|${c.limit ?? 120}`, page.url(), rows_, c.since);
        return delta ? { since: delta } : { rows: rows_.join("\n") };
      }
      case "text": {
        if (c.article) {
          const a = await articleText(page);
          if (a.article) {
            const fit = fitText(shotsDir, "text", out(a.text, c.raw), c.limit ?? 4_000);
            return {
              article: true,
              title: a.title,
              byline: a.byline,
              site: a.site,
              text: fit.text,
              ...(fit.whole ? { whole: fit.whole } : {}),
            };
          }
          const fit = fitText(
            shotsDir,
            "text",
            out(await layoutText(page, WHOLE_TEXT, { coords: false }), c.raw),
            c.limit ?? 4_000,
          );
          return {
            article: false,
            why: a.why,
            text: fit.text,
            ...(fit.whole ? { whole: fit.whole } : {}),
          };
        }
        const all = out(
          c.layout === false
            ? await bodyText(page, WHOLE_TEXT)
            : await layoutText(page, WHOLE_TEXT, { coords: c.coords === true }),
          c.raw,
        );
        const fit = fitText(shotsDir, "text", all, c.limit ?? 4_000);
        return { text: fit.text, ...(fit.whole ? { whole: fit.whole } : {}) };
      }
      case "url":
        return { url: page.url() };
      case "reload": {
        // no journal row: a recording replays the steps, not the looks between them
        const reloaded = await page.reload({ waitUntil: "domcontentloaded" });
        const after = await wallAndCaptcha();
        return {
          url: page.url(),
          ...after,
          ...(await blockedAt(reloaded?.status() ?? 0, after.captcha)),
        };
      }
      case "errors": {
        const errors = pageErrors.log.slice(-(c.last ?? 30));
        const total = pageErrors.count();
        if (c.clear) pageErrors.clear();
        return { errors, total };
      }
      case "wait":
        return waitFor(c);
      case "dialog": {
        if (c.accept === undefined) return { dialogs: dialogs.log.slice(-20) };
        dialogs.answerNext({ accept: c.accept, ...(c.text !== undefined ? { text: c.text } : {}) });
        journal({
          kind: "note",
          text: `the next confirm or prompt is answered ${c.accept ? "yes" : "no"}: \`fp.page.once("dialog", (d) => d.${c.accept ? "accept()" : "dismiss()"})\``,
        });
        return { ok: true, next: c.accept ? "accept" : "dismiss" };
      }
      case "logins": {
        if (!opts.credentials?.list) throw new Error("logins: no login store in this session");
        // the host's labels (pg.wd5.myworkdayjobs.com → pg, wd5, myworkdayjobs) against a login's name parts
        const words = new URL(page.url()).hostname
          .toLowerCase()
          .split(/[.-]/)
          .filter((w) => w.length > 1 && !["www", "com", "net", "org", "io"].includes(w));
        const q = c.q?.toLowerCase().trim() ?? "";
        const score = (n: string) =>
          n
            .toLowerCase()
            .split(/[@.-]/)
            .filter((w) => words.includes(w)).length;
        const names = (await opts.credentials.list())
          .filter((n) => !q || n.toLowerCase().includes(q))
          .sort((a, b) => score(b) - score(a) || a.localeCompare(b));
        return {
          logins: names.slice(0, 50).map((n) => ({ name: n, match: score(n) > 0 })),
          ...(names.length > 50 ? { more: names.length - 50 } : {}),
          use: '{"cmd":"flow","name":"page-login","plan":{"site":"<name>"}}; none fits: q to search',
        };
      }
      case "files": {
        if (!opts.files)
          throw new Error("files: none here (they live on the Mac: autobrowse files add)");
        // A session without sets, or `all`, sees every file: sets are a convenience, not a fence.
        const files = c.all || !opts.fileSets?.length ? await opts.files.list() : sessionFiles;
        return {
          files: files.map(fileLine),
          sets: Object.keys(await opts.files.sets()),
          use: 'upload{files:["file:<name>"]}; read_file{name} for a doc\'s text',
        };
      }
      case "read_file": {
        const by = "read_file";
        if (!opts.files)
          throw new Error("read_file: no files here (they live on the Mac: autobrowse files add)");
        const got = await opts.files.get(c.name);
        if (!got) {
          await auditFile(c.name, by, false);
          throw new Error(`read_file: no file ${c.name} (autobrowse files list)`);
        }
        await auditFile(c.name, by, true);
        const f = got.file;
        if (f.kind === "paper") return { name: f.name, text: null, why: "no text: an ID document" };
        if (!f.text) return { name: f.name, text: null, why: "no text: an image or a scan" };
        const fit = fitText(shotsDir, "file", f.text, c.limit ?? 40_000);
        return {
          name: f.name,
          note: f.note,
          text: fit.text,
          ...(fit.whole ? { whole: fit.whole } : {}),
        };
      }
      case "pages":
        return {
          pages: page
            .context()
            .pages()
            .map((p, i) => ({ index: i, url: p.url(), active: p === page })),
        };
      case "page": {
        const all = page.context().pages();
        const next = c.index === "main" ? all[0] : all[c.index];
        if (!next || next.isClosed()) throw new Error(`no open page ${c.index}`);
        fp.switchTo(next);
        page = next;
        // A popup that closes (OAuth done) hands control back to the main page.
        if (c.index !== "main") next.once("close", () => fp.switchTo(all[0] as Page));
        const closedTabs = c.index === "main" ? await closeStepTabs() : 0;
        return { url: next.url(), ...(closedTabs ? { closedTabs } : {}) };
      }
      case "screenshot": {
        const file = await shoot();
        const prev = lastShot;
        lastShot = file;
        if (!c.ifChanged || !prev || !existsSync(prev)) return { file };
        const diff = shotDiff(readFileSync(prev), readFileSync(file));
        if (diff >= (c.threshold ?? 0.01)) return { file, diff: Math.round(diff * 1e4) / 1e4 };
        // same picture: the earlier file stands, this one goes
        rmSync(file, { force: true });
        lastShot = prev;
        return { file: prev, unchanged: true, diff: Math.round(diff * 1e4) / 1e4 };
      }
      case "proof": {
        if (typedOnPage && !c.force)
          throw new Error(
            "proof reloads the page and would lose what was typed on it: submit first, or force:true",
          );
        const n = String(shotN++).padStart(4, "0");
        const proof = await proofPage(page, {
          url: c.url ?? page.url(),
          ...(c.widths ? { widths: c.widths } : {}),
          errors: pageErrors,
          shotPath: (w) => join(shotsDir, `proof-${n}-${w}.png`),
        });
        const file = join(shotsDir, `proof-${n}.json`);
        writeFileSync(file, JSON.stringify(proof, null, 1));
        const before = c.against ? (JSON.parse(readFileSync(c.against, "utf8")) as Proof) : null;
        return {
          file,
          flags: proofFlags(proof),
          shots: proof.widths.map((w) => w.shot),
          ...(before ? { drift: compareProofs(before, proof) } : {}),
        };
      }
      case "marks":
        return takeMarks();
      case "network":
        return network(c);
      case "memory":
        return {
          ...recall(readMemory(opts.site), c.find),
          dir: memoryDir(opts.site),
          ...(fp.network?.personal ? { personal: "this profile adds nothing to it" } : {}),
        };
      case "html":
        return html(c);
      case "code_eval": {
        // A click by script never meets the click's gate.
        await scriptGate(c.js, wait);
        const result: unknown = c.hints
          ? await pageRunDataOn(locate(page, c.hints as Hints).first(), c.js, { timeout: actMs })
          : await pageRunData(page, c.js);
        // Every script is kept, its answer's size only: `pickReads` says which a replay runs.
        journal({
          kind: "code_eval",
          target: c.hints ? toLocatorHints(c.hints) : null,
          ...keepScript(c.js, holdsSecret),
          does: scriptDoes(c.js),
          ...(c.as ? { as: c.as } : {}),
          ...(c.goal ? { goal: redactText(c.goal) } : {}),
          got: {
            chars: (typeof result === "string" ? result : (JSON.stringify(result) ?? "")).length,
            empty: isEmpty(result),
          },
        });
        const shown = typeof result === "string" ? out(result, c.raw) : result;
        const budget = c.limit ?? EVAL_LIMIT;
        if (typeof shown === "string") {
          const t = fitText(shotsDir, "code_eval", shown, budget);
          return { result: t.text, ...(t.whole ? { whole: t.whole } : {}) };
        }
        // 10 answers of 100k-1.6M tokens were 96% of code_eval's (WA-1093): TOON, then an even cut.
        const v = compactValue(shown, budget);
        if (v.kind === "json") return { result: v.value };
        const json = out(JSON.stringify(shown), c.raw);
        return {
          result: v.text,
          format: "toon",
          ...(v.even
            ? {
                whole: { chars: json.length, file: keepWhole(shotsDir, "code_eval", json, "json") },
              }
            : {}),
        };
      }
      case "count":
        return { count: await locateAll(page, c.hints as Hints).count() };
      case "read": {
        const text = (await find(c).first().innerText({ timeout: actMs })).trim();
        const fit = fitText(shotsDir, "read", out(text, false), 2_000);
        const shown = fit.text;
        journalAct(c, (target) => ({ kind: "read", target, as: c.as, value: shown }));
        return { as: c.as, text: shown };
      }
      case "records": {
        const key = c.key ?? (c.fields[0] as { key: string }).key;
        if (!c.fields.some((f) => f.key === key))
          throw new Error(`records: key ${key} is not a field`);
        const base = {
          as: c.as,
          goal: c.goal,
          fields: c.fields,
          key,
          ...(c.max ? { max: c.max } : {}),
        };
        let op: RecordsOp;
        let rows: Row[];
        if (c.code) {
          op = { kind: "records", ...base, code: c.code, min: 0, sample: [] };
          ({ rows } = await readRecords(fp, op));
          const problem = checkRows(rows, { fields: c.fields, min: c.min === 0 ? 0 : 1 });
          if (problem) throw new Error(`records: ${problem}`);
          op.sample = rows.slice(0, 3);
        } else {
          if (!opts.llm)
            throw new Error("records: send `code`, or set LLM_PROVIDER for a model to write it");
          const w = await writeRecords({ fp, llm: opts.llm, ...base });
          if ("error" in w) throw new Error(`records: ${w.error}`);
          ({ op, rows } = w);
        }
        op.min = c.min ?? Math.max(1, Math.floor(rows.length / 2));
        journal({ kind: "records", op });
        return {
          as: c.as,
          rows: rows.length,
          min: op.min,
          first: out(JSON.stringify(rows.slice(0, 5)), c.raw),
        };
      }
      case "keep": {
        if (!opts.sink) throw new Error("keep needs a secret sink (SECRET_SINK / .env)");
        const keeper = opts.workflows?.keys;
        const value = await textOf(find(c));
        if (!value) throw new Error("keep: the element is empty");
        const there = c.key ? await vaultKey(keeper, c.key) : null;
        if (!c.key) {
          const filled = (await keeper?.filledBy?.(c.env)) ?? null;
          if (filled)
            throw new Error(
              `keep: ${c.env} is filled by the vault key ${filled}. A second key takes its own address and env name: add "key":"${filled.split("@")[0]}@<label>". A new value for ${filled} is a person's call: autobrowse creds key rotate ${filled}`,
            );
        } else if (there && there.secret !== value)
          throw new Error(
            `keep: ${c.key} already holds another key (id ${keyId(there.secret)}). A second key takes its own label; a new value for this one is a person's call: autobrowse creds key rotate ${c.key}`,
          );
        // Two phases (WA-1126): phase one asks and writes nothing; a yes counts only for a
        // question this session asked about this name and this value.
        const held = await heldOther(opts.sink, c.env, value);
        if (held !== null) {
          const mark = valueMark(value);
          if (!(c.confirm === true && keepAsked.get(c.env) === mark)) {
            keepAsked.set(c.env, mark);
            const row: Held = { name: c.env, length: held.length, where: "the store" };
            return {
              ok: false,
              kept: false,
              held: { env: c.env, length: held.length },
              question: replaceQuestion([row], 'send the same command with "confirm":true'),
            };
          }
        }
        keepAsked.delete(c.env);
        if (c.key) {
          if (!keeper) throw new Error("keep: no key vault here; keep under an env name alone");
          const { site, account } = parseKeyAddress(c.key);
          if (!there)
            await keeper.put({
              site,
              account,
              owner: keeper.owner,
              secret: value,
              status: "live",
              madeAt: new Date().toISOString(),
              via: await keeper.login(site),
              env: [c.env],
            });
          else if (!there.env.includes(c.env))
            await keeper.put({ ...there, env: [...there.env, c.env] });
          // The projection writes the env name; not journaled: a compiled mint is the vendor's own workflow.
          await keeper.project([site], { replace: held !== null });
          return {
            key: c.key,
            id: keyId(value),
            env: c.env,
            length: value.length,
            ...(held !== null ? { replaced: true } : {}),
          };
        }
        await opts.sink.put(c.env, value, { replace: held !== null });
        journalAct(c, (target) => ({ kind: "keep", target, env: c.env }));
        return {
          env: c.env,
          length: value.length,
          ...(held !== null ? { replaced: true } : {}),
        };
      }
      case "seed": {
        if (!opts.credentials) throw new Error("seed: no login store in this session");
        const name = credentialFor(SITE_LOGINS, opts.site);
        const cred = await opts.credentials.get(name);
        if (!cred)
          throw new Error(`seed: no login stored for ${name}; sign up or \`creds add\` first`);
        const seed =
          seedInCalls(fp.network?.rows().map((r) => r.body) ?? []) ?? (await seedOnPage(page));
        if (!seed)
          throw new Error(
            "seed: no authenticator seed on the page; open the step that shows its QR or setup key (often 'another authenticator app' or 'can't scan')",
          );
        // two phases: a held seed is replaced only on a yes to this session's question
        if (
          cred.totpSecret &&
          cred.totpSecret !== seed &&
          !(c.confirm === true && seedAsked.has(name))
        ) {
          seedAsked.add(name);
          return {
            ok: false,
            sealed: false,
            question: `${name} already holds another authenticator seed. Is that intended? Yes: the same command with "confirm":true. No: stop here; the held seed keeps working.`,
          };
        }
        seedAsked.delete(name);
        await opts.credentials.put(name, { ...cred, totpSecret: seed });
        return {
          ok: true,
          sealed: name,
          next: `place {"secret":"${name}.code"} into the code box`,
        };
      }
      case "captcha": {
        const { answer } = await solveHere();
        return { ...answer, ...(await blockedAt(0, answer)) };
      }
      case "note":
        journal({ kind: "note", text: c.text });
        return { ok: true };
      case "cut":
        journal({ kind: "cut", name: c.name });
        return { ok: true };
      case "download": {
        if (!c.url && !c.hints) throw new Error("download: give url or hints");
        const got = await fetchFile(page, {
          url: c.url ?? null,
          hints: (c.hints as Hints) ?? null,
        });
        const dir = join(shotsDir, "downloads");
        mkdirSync(dir, { recursive: true });
        const file = join(dir, `${c.as}-${got.name}`);
        writeFileSync(file, got.buffer);
        journal({
          kind: "download",
          target: c.hints ? toLocatorHints(c.hints) : null,
          href: c.url ?? null,
          as: c.as,
        });
        return { as: c.as, file, bytes: got.buffer.length, type: got.mimeType };
      }
      case "waitNote": {
        const got = await overlay.nextNote((c.timeoutS ?? 60) * 1000);
        return { notes: got ? overlay.takeNotes() : [] };
      }
      case "human":
        humanAsk = { why: c.why, at: now() };
        showNeeds();
        return {
          ok: true,
          asked: c.why,
          next: "run `autobrowse cmd wait` in the background (run_in_background) and end your turn: a panel note wakes you; a terminal answer starts your next turn. Never poll waitNote in the foreground",
        };
      case "goal":
        logged((h) => h.goal(c.text));
        return { ok: true, run: history?.id ?? null };
      case "done": {
        const id = history && !history.ended() ? history.id : null;
        await endRun(c.outcome, c.summary ?? null);
        // The browser stays open for a next goal: say how it goes.
        return { ok: true, run: id, close: `autobrowse stop ${port}` };
      }
      case "os": {
        const a = c.act;
        // the OS picture cannot be masked: a card on this session's page stops it
        if (a.op === "shot" && !page.isClosed() && (await cardShown(page)))
          throw new Error(
            "os shot: a card field on this page holds a value; the screen picture would print it. Use `screenshot` (card fields are covered)",
          );
        osWait = wait;
        const r = await osHands.act(a);
        // Looking (windows, snapshot, shot) journals nothing; a secret is kept by name only.
        if (r.op)
          journal({
            kind: "desktop",
            op: r.op,
            redacted: r.op.op === "type" && r.op.secret !== undefined,
          });
        return desktopAnswer(r, shotsDir);
      }
      case "pause": {
        const held = steer.agentPause();
        if (held) return held;
        if (history) lookBefore = await lookAt(page).catch(() => null);
        return { paused: true };
      }
      case "resume":
        return steer.agentResume();
      case "tools": {
        const all = await toolsNow();
        if (c.find)
          return { tools: await Promise.all(findTools(all.map(findable), c.find).map(shown)) };
        if (c.site)
          return { tools: await Promise.all(all.filter((t) => t.site === c.site).map(shown)) };
        return { sites: sitesTree(all) };
      }
      case "siteNotes": {
        const host = URL.canParse(page.url()) ? new URL(page.url()).host : "";
        const got = siteNotesFor(c.site ? { site: c.site } : { host });
        return got.length
          ? { siteNotes: notesBySite(got) }
          : { siteNotes: {}, note: `no notes for ${c.site ?? (host || "this page")}` };
      }
      case "journal": {
        const acts = actions.filter((a) => !onlyLooked(a));
        return { total: acts.length, actions: c.last ? acts.slice(-c.last) : acts };
      }
      case "save": {
        const rec: Recording = {
          name: c.name,
          site: opts.site,
          startedAt,
          finishedAt: new Date(now()).toISOString(),
          actions: actions.map((a) =>
            a.screenshot ? { ...a, screenshot: relative(opts.recordingsDir, a.screenshot) } : a,
          ),
          trace: null,
          terminal: null,
          commands: [],
        };
        const dir = await saveRecording(opts.recordingsDir, rec);
        saved = true;
        return { dir, actions: actions.filter((a) => !onlyLooked(a)).length };
      }
      case "batch": {
        const cmds = c.cmds.map((raw, i) => {
          let one: Command;
          try {
            one = readCommand(raw, freeReadName);
          } catch (err) {
            throw new Error(`batch[${i}] ${err instanceof Error ? err.message : err}`);
          }
          if (UNBATCHABLE.has(one.cmd))
            throw new Error(`batch[${i}]: ${one.cmd} cannot be batched`);
          return one;
        });
        const before = await rows();
        const done: unknown[] = [];
        const answer = async (extra: object) => {
          page = fp.page;
          return { done, ...extra, url: page.url(), changed: pageChange(before, await rows()) };
        };
        for (const [i, one] of cmds.entries()) {
          try {
            if (history && LOOKED_AT.has(one.cmd))
              lookBefore = await lookAt(page).catch(() => null);
            done.push(await act(one, wait));
          } catch (err) {
            // A payment gate answers the whole call, as it does a single act.
            if (err instanceof PaymentGate) throw err;
            const error = missText(err, "hints" in one ? one.hints : undefined);
            const shot = "hints" in one && missed(err) ? await takeMarks().catch(() => null) : null;
            return answer({
              failed: { at: i, cmd: one.cmd, error },
              ...(err instanceof AmbiguousTarget ? matchesAnswer(err) : {}),
              ...(shot ? { marks: shot } : {}),
            });
          }
        }
        return answer({});
      }
      case "flow":
        return runWorkflow(c, wait);
      case "code":
        return runCodeHere(c, wait);
      case "close":
        // An agent that ended at a wall paused first: the session waits on a person.
        if (c.unlessPaused && steer.paused()) return { ok: false, paused: true };
        // Closed on purpose: nothing left to resume, unless asked to keep it.
        closing = !c.keep;
        if (c.why) {
          endedBy = "idle";
          closedWhy = c.why;
        }
        if (opts.journalFile && closing) rmSync(opts.journalFile, { force: true });
        if (codeFile && closing) rmSync(codeFile, { force: true });
        // `stop` sends it here when a long command or a Pause holds `done` back.
        if (c.outcome) await endRun(c.outcome, c.summary ?? null);
        if (!live?.moved) await capped(overlay.remove(page), PAGE_MS);
        queueMicrotask(() => finish());
        // A run still open ends with no verdict: `autobrowse stop` says so.
        return { ok: true, ...(history && !history.ended() && !saved ? { verdict: false } : {}) };
    }
  };

  const token = randomBytes(16).toString("hex");
  // Answers by command id, newest last; the oldest go past SENT_KEEP.
  const sent = new Map<string, Promise<{ status: number; body: string }>>();
  const remember = (id: string, p: Promise<{ status: number; body: string }>) => {
    sent.set(id, p);
    if (sent.size > SENT_KEEP) sent.delete(sent.keys().next().value as string);
  };
  const startedCode = codeVersion();
  const skewOf = skewWatch(startedCode);
  /** A reply object gains `skew` once the checkout moved past this session's code. */
  const withSkew = (body: string): string => {
    const skew = skewOf();
    return skew && body.startsWith("{") && body !== "{}"
      ? `${body.slice(0, -1)},${JSON.stringify({ skew }).slice(1)}`
      : body;
  };
  const server: Server = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.statusCode = 401;
      res.end('{"error":"bad or missing bearer token"}');
      return;
    }
    let body = "";
    // decoded as one stream: a character can be cut between two chunks
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", async () => {
      res.setHeader("content-type", "application/json");
      let parsed: Command;
      let id: string | null = null;
      let mark = { once: false, resend: false };
      try {
        const raw = JSON.parse(body || "{}") as Record<string, unknown>;
        id = commandId(raw);
        mark = onceOf(raw);
        parsed = readCommand(raw, freeReadName);
      } catch (err) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        return;
      }
      // `?wait=1`: a payment gate holds the request until the person answers (one request, not a
      // resend loop); without it the gate answers 202 at once and the same command re-asks.
      const wait = new URL(req.url ?? "/", "http://x").searchParams.get("wait") === "1";
      const t = now();
      const by = req.headers["x-claude-session"];
      const session = typeof by === "string" && /^[\w-]{8,64}$/.test(by) ? by : undefined;
      // A resend with the same id gets the first answer, never a second act (U6).
      const first = id ? sent.get(id) : undefined;
      if (first) {
        const got = await first;
        res.statusCode = got.status;
        res.end(withRepeat(got.body));
        return;
      }
      // A one-time act: on disk as submitted before it runs; a record from an earlier session holds it (R3).
      const onceId = opts.once && mark.once ? id : null;
      if (opts.once && mark.once) {
        const held = onceStart(opts.once, id, parsed, { site: opts.site, resend: mark.resend });
        if (held) {
          res.statusCode = held.status;
          res.end(JSON.stringify(held.body));
          return;
        }
      }
      let settle: (v: { status: number; body: string }) => void = () => undefined;
      if (id) remember(id, new Promise((r) => (settle = r)));
      const reply = (body: string) => {
        settle({ status: res.statusCode, body });
        // A gate that asked waits on the person: the same command, same id, asks again.
        if (id && res.statusCode === 202) sent.delete(id);
        res.end(withSkew(body));
      };
      try {
        onceNow = onceId !== null;
        const watch = onceId ? watchSends(page.context()) : null;
        let answer: unknown;
        try {
          const before = watch ? await pageRead(page) : null;
          answer = await run(parsed, wait);
          if (opts.once && onceId && watch) {
            const a = (answer ?? {}) as { invalid?: unknown[] };
            const went = await watch.settle();
            const after = await pageRead(page);
            const read = readSends(went, before === null || after === null || before !== after);
            const invalid = (a.invalid ?? []).length;
            onceEnd(opts.once, onceId, { ok: true, url: page.url(), invalid, read });
            const not = invalid
              ? `${invalid} field(s) refused`
              : read.verdict === "not_sent"
                ? read.reason
                : null;
            // not sent: the same id may act again, in this session too
            if (not && id) sent.delete(id);
            answer = {
              ...a,
              send: not ? { verdict: "not_sent", reason: not } : { verdict: "sent" },
            };
          }
        } finally {
          onceNow = false;
          watch?.end();
        }
        // page text to the agent: no bidi, zero-width or tag characters
        const body = JSON.stringify(parsed.cmd === "url" ? answer : leanUrls(answer), cleanStrings);
        counted(parsed, t, null, body, undefined, session);
        reply(body);
      } catch (err) {
        res.statusCode = err instanceof PaymentGate ? (err.reason === "asked" ? 202 : 403) : 500;
        const detail = err instanceof Error ? err.message : String(err);
        if (opts.once && onceId)
          onceEnd(opts.once, onceId, {
            ok: false,
            // a gate holds the act before it runs: not sent, the same command asks again
            missed: missed(err) || err instanceof PaymentGate,
            error: detail,
          });
        const error = missText(err, "hints" in parsed ? parsed.hints : undefined);
        // A target the page lacks as named: the picture of what it has, numbered to act on.
        const shot =
          "hints" in parsed && parsed.hints && missed(err)
            ? await run({ cmd: "marks" }).catch(() => null)
            : null;
        const e = errorOf(err);
        // a failed command still carries the person's notes: else they wait for a success
        const notes = overlay.takeNotes();
        // The browser went mid-act: the click or submit may have landed.
        const outcome = e.outcome ?? (LOOKS.has(parsed.cmd) && browserGone(err) ? "unknown" : null);
        // an act that failed on a captcha: the click that "did nothing" behind a challenge
        const captcha =
          LOOKS.has(parsed.cmd) && !CAPTCHA_SELF.has(parsed.cmd) && !browserGone(err)
            ? await captchaSeen().catch(() => null)
            : null;
        const body = JSON.stringify(
          {
            error,
            code: e.code,
            retryable: e.retryable,
            ...(outcome ? { outcome } : {}),
            ...(notes.length ? { notes } : {}),
            ...(captcha ? { captcha } : {}),
            url: shortUrl(page.url()),
            ...(err instanceof PaymentGate ? { gate: err.gate, reason: err.reason } : {}),
            ...(err instanceof AmbiguousTarget
              ? matchesAnswer(err)
              : shot
                ? {
                    marks: shot,
                    hint:
                      err instanceof StaleMark && "hints" in parsed && parsed.hints?.ref
                        ? 'take aria again ({"cmd":"aria"}) for a fresh ref, or act on a mark: "hints":{"mark":n}'
                        : 'act on a mark: "hints":{"mark":n}',
                  }
                : e.code !== "failed"
                  ? { hint: e.hint }
                  : {}),
          },
          cleanStrings,
        );
        counted(parsed, t, error ?? "", body, detail, session);
        reply(body);
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject); // a taken port fails the start, never hangs
    server.listen(opts.port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port; // opts.port 0: the OS picks
  if (opts.tokenFile) {
    mkdirSync(dirname(opts.tokenFile), { recursive: true, mode: 0o700 });
    writeFileSync(opts.tokenFile, token, { mode: 0o600 });
    releasePort(port, dirname(opts.tokenFile)); // listening now: the OS holds the port
  }
  const idleMs = (opts.idleMinutes ?? DEFAULT_IDLE_MINUTES) * 60_000;
  let info: ExploreInfo | null = null;
  if (infoFile) {
    // No secret in it: who serves this port, for `autobrowse browsers`. Never idle-closed = held.
    info = {
      port,
      pid: process.pid,
      site: opts.site,
      driver: opts.driver ?? "console",
      held: idleMs === 0,
      startedAt,
      ...(opts.journalFile ? { journal: resolve(opts.journalFile) } : {}),
      ...(opts.owner?.session ? { session: opts.owner.session } : {}),
      version: startedCode,
    };
    writeFileSync(infoFile, JSON.stringify(info), { mode: 0o600 });
  }
  // start.sh prints `warning:` blocks: the agent learns before its first captcha
  if (!opts.captcha?.eyes || (Array.isArray(opts.captcha.eyes) && !opts.captcha.eyes.length))
    console.error(
      "warning: captcha: no model that sees (eyesProvider, eyesPanel or ANTHROPIC_API_KEY); only checkbox captchas solve\n",
    );
  if (opts.allowHosts) {
    const held = await fenceNavigations(page.context(), opts.allowHosts, {
      hops: hopsOf(opts),
      onLanded: (url) => {
        landings++;
        journal({
          kind: "note",
          text: `left this session's sites: ${URL.canParse(url) ? new URL(url).hostname : url} loaded, then blanked`,
        });
      },
    });
    console.error(
      held === "cdp"
        ? "nav fence: every top-frame request off the sites stops unsent"
        : "nav fence: by route (no CDP); a redirect hop that gets past it is blanked, its answer dropped",
    );
  }
  // Bring back: the person's tabs, opened before the step-tab watch, so never closed as one
  for (const url of opts.tabs ?? [])
    void page
      .context()
      .newPage()
      .then((p) => p.goto(url))
      .catch(() => undefined);
  const back = live && opts.bringBack ? opts.bringBack : null;
  if (live && back) live.onBack(() => back.start());
  page.context().on("close", () => {
    // ⌘⇧O with Bring back: the person's Chrome has the profile; this server waits for Bring back
    if (live?.moved && back && live.profileDir) {
      journal({ kind: "note", text: "moved to a Chrome window" });
      if (infoFile && info) {
        info.moved = { profileDir: live.profileDir, urls: [...live.movedUrls], argv: back.argv };
        writeFileSync(infoFile, JSON.stringify(info), { mode: 0o600 });
      }
      return;
    }
    finish();
  });
  // A page load is a person (or a popup) still at work.
  page.context().on("page", (p) => {
    p.on("framenavigated", touch);
    if (byHand()) return;
    stepTabs.add(p);
    p.once("close", () => stepTabs.delete(p));
  });
  fp.page.on("framenavigated", touch);
  const idleCheck =
    idleMs > 0
      ? setInterval(
          () => {
            const paused = steer.paused();
            const gone = !paused && opts.owner?.alive?.() === false;
            // in Chrome: the person works there, not through commands
            const lease = live?.moved
              ? MOVED_IDLE_MS
              : leaseMs(idleMs, { paused, ownerGone: gone });
            if (busy === 0 && now() - lastTouch >= lease) {
              endedBy = "idle";
              if (gone) closedWhy = "its Claude session ended";
              finish();
            }
          },
          Math.min(60_000, idleMs),
        )
      : null;
  idleCheck?.unref();
  const ended = done.then(async () => {
    if (idleCheck) clearInterval(idleCheck);
    try {
      writeNet();
      if (fp.network && !fp.network.personal) rememberCalls(opts.site, fp.network.rows());
    } catch {
      // A full disk loses the log, never the close.
    }
    server.close();
    // a row kept for Bring back goes
    await live?.close().catch(() => undefined);
    if (opts.tokenFile) rmSync(opts.tokenFile, { force: true });
    if (infoFile) rmSync(infoFile, { force: true });
    // A recording saved and then closed is a run that did its job; an idle close or a lost browser resumes.
    // A person teaching ends by closing the browser: that run did its job too.
    const closedAs = saved ? "saved" : opts.driver === "person" ? "achieved" : "closed";
    await endRun(endedBy ?? closedAs, closedWhy, !closing).catch(() => undefined);
    await Promise.all(packs);
    // `done` settles with the browser closed: the process leaves right after it.
    await capped(finishFlow(), BROWSER_CLOSE_MS);
    // A command the close cut off may still save what it did (a sign-in kept).
    for (const until = Date.now() + LAST_COMMAND_MS; busy > 0 && Date.now() < until; )
      await new Promise((r) => setTimeout(r, 50));
  });
  openRun();
  return {
    port,
    token,
    exec: async (c) => {
      const t = now();
      try {
        const answer = await run(c, true);
        counted(c, t, null, JSON.stringify(answer ?? null));
        return answer;
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        const error = detail.split("\n")[0] ?? "";
        counted(c, t, error, error, detail);
        throw err;
      }
    },
    paused: steer.paused,
    resumed: steer.resumed,
    done: ended,
    resumedFrom,
    runId: () => (history && !history.ended() ? history.id : null),
    humanAsk: () => humanAsk,
    terminal: (t) => live?.terminal(t),
    heldSignIns: async () => {
      const store = opts.credentials;
      if (!store) return [];
      const today = new Date().toISOString().slice(0, 10);
      const out: KeepPlan[] = [];
      for (const h of signIns.parked())
        if (h.username)
          out.push(await planKeep(store, siteFor(h.host), { ...h, username: h.username }, today));
      return out;
    },
    keepSignIn: async (name) => {
      const store = opts.credentials;
      if (!store) return false;
      const today = new Date().toISOString().slice(0, 10);
      for (const h of signIns.parked()) {
        if (!h.username) continue;
        const held = { ...h, username: h.username };
        const plan = await planKeep(store, siteFor(h.host), held, today);
        if (plan.name !== name) continue;
        await applyKeep(store, siteFor(h.host), held, today);
        signIns.unpark(h.host);
        return true;
      }
      return false;
    },
    files: sessionFiles.map(fileLine),
  };
}

/** One page: same origin, path (a trailing slash aside) and query; the hash is ignored. */
export function samePage(a: string, b: string): boolean {
  const key = (u: string) => {
    try {
      const x = new URL(u);
      return `${x.origin}${x.pathname.replace(/\/+$/, "")}${x.search}`;
    } catch {
      return u;
    }
  };
  return key(a) === key(b);
}
