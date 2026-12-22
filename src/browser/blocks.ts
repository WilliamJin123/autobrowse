/**
 * Blocks and the proxy counters (designs/2026-12-20-proxy-escalation.md): which sites
 * blocked us lately (hot), and per exit per day the wire bytes and launches. One JSON
 * file under the state dir, shared by every autobrowse process on the machine: each
 * change is read, changed and renamed into place under a lock dir, so counters from
 * several writers add up. Imports only node builtins (a child test runs it as is).
 */
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** A site that blocked us: where, why, when. `on` is the line it blocked: `desk` or an exit. */
export interface HotMark {
  /** The escalation exit it moves to. */
  exit: string;
  code: string;
  at: number;
  on: string;
}

export interface EgressState {
  hot: Record<string, HotMark>;
  /** Local date (YYYY-MM-DD) the day counters are for. */
  day: string;
  /** Wire bytes (`encodedDataLength`) per exit today. */
  bytes: Record<string, number>;
  /** Proxied launches today, by `<exit> <site>`. */
  launches: Record<string, number>;
  /** The last sticky port index per exit. */
  port: Record<string, number>;
}

export interface EgressStore {
  read(): EgressState;
  /** One change under the lock; answers the state written. */
  update(change: (s: EgressState) => void): EgressState;
}

export const dayOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const empty = (day: string): EgressState => ({
  hot: {},
  day,
  bytes: {},
  launches: {},
  port: {},
});

/** A new day starts its counters at 0; ports and marks carry over. */
function rolled(s: EgressState, day: string): EgressState {
  if (s.day === day) return s;
  return { ...s, day, bytes: {}, launches: {} };
}

/** In memory: tests, and a process with no state dir. */
export function memoryStore(now: () => number = Date.now): EgressStore {
  let s = empty(dayOf(now()));
  return {
    read: () => rolled(s, dayOf(now())),
    update(change) {
      const next = structuredClone(rolled(s, dayOf(now())));
      change(next);
      s = next;
      return next;
    },
  };
}

/** A lock dir older than this belongs to a writer that died mid-change. */
const STALE_MS = 5_000;
const WAIT_MS = 6_000;
const NAP = new Int32Array(new SharedArrayBuffer(4));

/** `fn` under `<file>.lock`; past the wait it runs anyway: a lost count beats a stuck launch. */
function withLock<T>(file: string, fn: () => T): T {
  const lock = `${file}.lock`;
  const until = Date.now() + WAIT_MS;
  let held = false;
  while (!held && Date.now() < until) {
    try {
      mkdirSync(lock);
      held = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      else if (code !== "EEXIST") throw err;
      else {
        try {
          if (Date.now() - statSync(lock).mtimeMs > STALE_MS) rmSync(lock, { recursive: true });
        } catch {
          // gone already
        }
        Atomics.wait(NAP, 0, 0, 3);
      }
    }
  }
  try {
    return fn();
  } finally {
    if (held) rmSync(lock, { recursive: true, force: true });
  }
}

function readFile(file: string, day: string): EgressState {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<EgressState>;
    return rolled(
      {
        // "desk": this line's name before 2026-12-21
        hot: Object.fromEntries(
          Object.entries(raw.hot ?? {}).map(([k, m]) => [
            k,
            m.on === "desk" ? { ...m, on: "direct" } : m,
          ]),
        ),
        day: raw.day ?? day,
        bytes: raw.bytes ?? {},
        launches: raw.launches ?? {},
        port: raw.port ?? {},
      },
      day,
    );
  } catch {
    return empty(day);
  }
}

export function fileStore(file: string, now: () => number = Date.now): EgressStore {
  return {
    read: () => readFile(file, dayOf(now())),
    update: (change) =>
      withLock(file, () => {
        const s = readFile(file, dayOf(now()));
        change(s);
        const tmp = `${file}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
        renameSync(tmp, file);
        return s;
      }),
  };
}

// --- what counts as a block --------------------------------------------------

/** DataDome's ban frame: `t=bv`, no slider. */
const DATADOME_BAN = /captcha-delivery\.com\/captcha\/?\?(?:[^#]*&)?t=bv\b/i;
/** Cloudflare's challenge serves a 403 first, then lets the page through: the Turnstile decides. */
const CF_CHALLENGE = /challenges\.cloudflare\.com/i;
/** A captcha's frame: with `captchaFirst`, its 403 waits for the solver's outcome. */
const CAPTCHA_FRAME =
  /captcha-delivery\.com\/captcha|recaptcha\/(api2|enterprise)|hcaptcha\.com|challenges\.cloudflare\.com/i;
const CF_CHALLENGE_TEXT = /just a moment|performing security verification|checking your browser/i;
const CF_BLOCK =
  /\berror (code:? )?1020\b|sorry, you have been blocked|you have been blocked|access denied.{0,60}(cloudflare|ray id)/i;
const BOT_WALL =
  /unusual activity|automated (queries|requests|traffic|access|bots?|software|tools?)\b/i;
/** A bot wall says little else; a job page that mentions "automated tools" is no wall. */
const THIN = 1_500;

/**
 * The block a page shows, or null. `wall` is `looksLikeWall`'s kind: a login or code wall is
 * no block. A 404, a 5xx or a maintenance page is no block either.
 */
export function blockOfPage(p: {
  status?: number;
  text: string;
  frames: readonly string[];
  wall?: "login" | "challenge" | "captcha" | null;
  /** A solver tries the page's captcha next: a 403 with a captcha frame is its call. */
  captchaFirst?: boolean;
}): string | null {
  if (p.wall === "login" || p.wall === "challenge") return null;
  if (p.frames.some((f) => DATADOME_BAN.test(f))) return "datadome-ban";
  if (CF_BLOCK.test(p.text)) return "cloudflare-block";
  const challenge =
    p.frames.some((f) => CF_CHALLENGE.test(f) || (p.captchaFirst && CAPTCHA_FRAME.test(f))) ||
    CF_CHALLENGE_TEXT.test(p.text);
  if ((p.status === 403 || p.status === 429) && !challenge) return `http-${p.status}`;
  if (p.text.length < THIN && BOT_WALL.test(p.text)) return "bot-wall";
  return null;
}

/**
 * The block a captcha outcome shows, or null: DataDome's ban (`banned`), a DataDome slider
 * still failing with no tries left (or left to a person); a Turnstile likewise.
 */
export function blockOfCaptcha(
  o: { solved: boolean; vendor: string | null; code?: string | null },
  triesLeft: number,
): string | null {
  if (o.solved) return null;
  if (o.code === "banned") return "datadome-ban";
  // a slider is a block once its solves are spent, or when no machine may solve it
  if (o.vendor === "datadome" && o.code !== "none" && (triesLeft <= 0 || o.code !== "unsolved"))
    return "datadome-slider";
  if (o.vendor === "turnstile" && o.code === "unsolved" && triesLeft <= 0) return "turnstile";
  return null;
}
