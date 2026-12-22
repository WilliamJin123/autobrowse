/**
 * Where each local browser leaves from (designs/2026-10-04-egress.md).
 * `EGRESS_SITES=web:mobile,linkedin@research:isp` maps a site (`x`: every x
 * profile) or one profile to a named exit; anything unlisted, or listed as
 * `direct`, goes out on the machine's own line. An exit is
 * `EGRESS_<NAME>=scheme://user:pass@host:port`, with optional
 * `EGRESS_<NAME>_TZ` (its city), `EGRESS_<NAME>_ROTATE` (a URL that gives it
 * a new IP) and `EGRESS_<NAME>_GAP` (seconds between rotations, default 120).
 * A rotating exit never serves a site we sign in to: a signed-in session
 * that hops IPs is its own flag. URLs hold passwords and tokens; nothing
 * here prints them.
 *
 * Escalation (designs/2026-12-20-proxy-escalation.md), off unless `EGRESS_ESCALATE`
 * names an exit whose URL is set: a site that blocked the home line goes out through
 * that exit for `EGRESS_HOT_HOURS`, once per run, inside its day caps. A hand map wins;
 * a site we sign in to never escalates. `EGRESS_<NAME>_STICKY` gives each launch the
 * next port of a range (one sticky IP per run).
 */

import { type EgressState, type EgressStore, type HotMark, memoryStore } from "./blocks.js";

export interface BrowserProxy {
  server: string;
  username?: string;
  password?: string;
}

export interface Exit {
  name: string;
  proxy: BrowserProxy;
  /** The zone a browser behind it says: the exit's city. */
  timezone?: string;
  rotates: boolean;
}

export interface Egress {
  /** The escalation exit's name; null: escalation is off, and nothing looks for blocks. */
  escalation: string | null;
  /** The exit for a profile, or null: it goes out directly. A hot site may get the escalation exit. */
  exitFor(profile: string): Exit | null;
  /**
   * The exit a new browser launches through: `exitFor`, with this launch's sticky port and the
   * exit's city zone. Counts the launch.
   */
  launch(profile: string): Promise<Launch | null>;
  /**
   * A block seen on `profile`'s page, on line `on` (its launch's exit; null = direct): noted, and
   * what comes next. Null when escalation is off or does not apply (a hand map, a sign-in site).
   */
  blocked(profile: string, on: string | null, code: string): BlockAnswer | null;
  /** Wire bytes a browser behind `exit` used. */
  spent(exit: string, bytes: number): void;
  /** `site` blocked on the direct line since `since` and its next launch goes through an exit: the words. */
  movedSince(site: string, since: number): string | null;
  /**
   * A new IP for the profile's exit: true once the rotate URL answered and
   * the line settled. False when the exit does not rotate, rotated less than
   * its gap ago, or the URL failed.
   */
  newIp(profile: string): Promise<boolean>;
  /** One line per mapping, e.g. `web → mobile (rotates)`, then escalation and hot sites: no URLs. */
  describe(): string[];
}

/** A launch behind an exit: the proxy with this launch's port, and its run limits. */
export interface Launch extends Exit {
  /** Images, media and fonts stay off the line (`EGRESS_<NAME>_LEAN`, default on). */
  lean: boolean;
  /** Wire bytes one run may use (`EGRESS_<NAME>_MB_RUN`); 0 = no cap. */
  runCapBytes: number;
  /** Through escalation, not a hand map. */
  escalated?: true;
}

/** What a run does after a block: `retry` relaunches through the exit; `person` is a person's. */
export interface BlockAnswer {
  code: string;
  next: string;
}

export const DIRECT = "direct";
const DEFAULT_GAP_S = 120;
/** A carrier hands out the new address within seconds; pages before that fail. */
const SETTLE_MS = 10_000;
const ROTATE_TIMEOUT_MS = 30_000;

export function proxyOf(url: string, label: string): BrowserProxy {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`${label} is not a URL (scheme://user:pass@host:port)`);
  }
  if (!/^(https?|socks5):$/.test(u.protocol) || !u.hostname)
    throw new Error(`${label} needs http, https or socks5 and a host`);
  if (u.protocol === "socks5:" && (u.username || u.password))
    throw new Error(`${label}: Chrome takes no login on a socks5 proxy; use http`);
  const p: BrowserProxy = { server: `${u.protocol}//${u.host}` };
  if (u.username) p.username = decodeURIComponent(u.username);
  if (u.password) p.password = decodeURIComponent(u.password);
  return p;
}

export interface EgressDeps {
  /** True for a site we sign in to (`auth/sites`): a rotating exit may not serve it, nor escalation. */
  signsIn: (site: string) => boolean;
  /** Hot sites and the day counters (`browser/blocks`); a memory store when absent. */
  state?: EgressStore;
  /** The exit's city zone, asked through the proxy once per launch; null when it cannot tell. */
  lookup?: (proxy: BrowserProxy) => Promise<{ timezone?: string } | null>;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const NO_EGRESS: Egress = {
  escalation: null,
  exitFor: () => null,
  launch: async () => null,
  blocked: () => null,
  spent: () => undefined,
  movedSince: () => null,
  newIp: async () => false,
  describe: () => [],
};

interface ExitConf extends Exit {
  rotateUrl?: string;
  gapMs: number;
  /** Sticky sessions per port (`EGRESS_<NAME>_STICKY=10000-10999`). */
  sticky?: { from: number; to: number };
  lean: boolean;
  runCapBytes: number;
  dayCapBytes: number;
  launchesDay: number;
}

const DEFAULT_GB_DAY = 1;
const DEFAULT_MB_RUN = 50;
const DEFAULT_LAUNCHES_DAY = 5;
const DEFAULT_HOT_HOURS = 6;
const MB = 1024 * 1024;
const LOOKUP_TIMEOUT_MS = 5_000;

const validZone = (tz: string, key: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    throw new Error(`${key}: not an IANA time zone`);
  }
};

/** A number at or above 0 from the env, or the default. */
function amount(env: (n: string) => string | undefined, key: string, dflt: number): number {
  const raw = env(key)?.trim();
  if (!raw) return dflt;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${key}: a number, 0 or more`);
  return n;
}

function exitConf(env: (n: string) => string | undefined, name: string): ExitConf | null {
  const key = `EGRESS_${name.toUpperCase()}`;
  const url = env(key)?.trim();
  if (!url) return null;
  const tz = env(`${key}_TZ`)?.trim();
  if (tz) validZone(tz, `${key}_TZ`);
  const rotateUrl = env(`${key}_ROTATE`)?.trim() || undefined;
  if (rotateUrl && !/^https?:\/\//.test(rotateUrl))
    throw new Error(`${key}_ROTATE needs an http(s) URL`);
  const gap = Number(env(`${key}_GAP`) ?? DEFAULT_GAP_S);
  if (!Number.isFinite(gap) || gap < 0) throw new Error(`${key}_GAP: seconds, 0 or more`);
  const stickyRaw = env(`${key}_STICKY`)?.trim();
  let sticky: ExitConf["sticky"];
  if (stickyRaw) {
    const m = /^(\d{1,5})-(\d{1,5})$/.exec(stickyRaw);
    const from = Number(m?.[1]);
    const to = Number(m?.[2]);
    if (!m || from < 1 || to > 65535 || from > to)
      throw new Error(`${key}_STICKY: a port range, e.g. 10000-10999`);
    sticky = { from, to };
  }
  return {
    name,
    proxy: proxyOf(url, key),
    ...(tz ? { timezone: tz } : {}),
    rotates: Boolean(rotateUrl),
    ...(rotateUrl ? { rotateUrl } : {}),
    gapMs: gap * 1000,
    ...(sticky ? { sticky } : {}),
    lean: env(`${key}_LEAN`)?.trim() !== "0",
    runCapBytes: amount(env, `${key}_MB_RUN`, DEFAULT_MB_RUN) * MB,
    dayCapBytes: amount(env, `${key}_GB_DAY`, DEFAULT_GB_DAY) * 1024 * MB,
    launchesDay: amount(env, `${key}_LAUNCHES_DAY`, DEFAULT_LAUNCHES_DAY),
  };
}

/** The proxy with another port: the server's host stays, its login stays. */
function onPort(proxy: BrowserProxy, port: number): BrowserProxy {
  const u = new URL(proxy.server);
  u.port = String(port);
  return { ...proxy, server: `${u.protocol}//${u.host}` };
}

/** ipinfo through the proxy: the exit's own zone. Socks5 is left out (no undici agent for it). */
async function ipinfoZone(proxy: BrowserProxy): Promise<{ timezone?: string } | null> {
  if (proxy.server.startsWith("socks5:")) return null;
  const { fetchViaProxy } = await import("../reach/fetch.js");
  try {
    const res = await fetchViaProxy(proxy.server, "https://ipinfo.io/json", {
      ...(proxy.username !== undefined
        ? { login: { username: proxy.username, password: proxy.password ?? "" } }
        : {}),
      timeoutMs: LOOKUP_TIMEOUT_MS,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { timezone?: unknown };
    return typeof body.timezone === "string" ? { timezone: body.timezone } : null;
  } catch {
    return null;
  }
}

const gb = (bytes: number) => (bytes / (1024 * MB)).toFixed(2);

export function egressOf(env: (name: string) => string | undefined, deps: EgressDeps): Egress {
  const map = new Map<string, string>();
  for (const entry of (env("EGRESS_SITES") ?? "").split(",")) {
    const e = entry.trim().toLowerCase();
    if (!e) continue;
    const [who, exit, ...rest] = e.split(":").map((s) => s.trim());
    if (!who || !exit || rest.length || !/^[a-z0-9]+$/.test(exit))
      throw new Error(`EGRESS_SITES: "${e}" is not <site or profile>:<exit>`);
    map.set(who, exit);
  }
  const escName = env("EGRESS_ESCALATE")?.trim().toLowerCase() || undefined;
  if (escName && !/^[a-z0-9]+$/.test(escName))
    throw new Error("EGRESS_ESCALATE: the name of an exit (EGRESS_<NAME>)");
  // Off unless a proxy exit is set up and named: no URL, no escalation (doctor says why).
  const esc = escName && escName !== DIRECT ? exitConf(env, escName) : null;
  if (!map.size && !esc) {
    if (!escName) return NO_EGRESS;
    return {
      ...NO_EGRESS,
      describe: () => [`escalate: off (EGRESS_${escName.toUpperCase()} unset)`],
    };
  }

  const exits = new Map<string, ExitConf>();
  if (esc) exits.set(esc.name, esc);
  for (const name of new Set(map.values())) {
    if (name === DIRECT || exits.has(name)) continue;
    const conf = exitConf(env, name);
    if (!conf)
      throw new Error(`EGRESS_SITES names exit ${name}, but EGRESS_${name.toUpperCase()} is unset`);
    exits.set(name, conf);
  }

  for (const [who, name] of map) {
    if (!exits.get(name)?.rotates) continue;
    const base = who.split("@")[0] ?? "";
    if (who === "*" || deps.signsIn(base))
      throw new Error(
        `EGRESS_SITES: ${who} signs in, so it cannot use ${name}, which rotates its IP`,
      );
  }

  const now = deps.now ?? Date.now;
  const state = deps.state ?? memoryStore(now);
  const hotMs = amount(env, "EGRESS_HOT_HOURS", DEFAULT_HOT_HOURS) * 3_600_000;
  const siteOf = (profile: string) => profile.toLowerCase().split("@")[0] ?? "";
  const launchKey = (exit: string, site: string) => `${exit} ${site}`;

  /** The hand map's exit name for a profile; undefined = not mapped. */
  const handName = (profile: string): string | undefined => {
    const name = profile.toLowerCase();
    return map.get(name) ?? map.get(name.split("@")[0] ?? "") ?? map.get("*");
  };
  /** A live mark for the site, or null: expired marks read as none. */
  const markOf = (s: EgressState, site: string): HotMark | null => {
    const m = s.hot[site];
    return m && now() - m.at < hotMs ? m : null;
  };
  /** Why a hot site's escalation is closed today, or null when it may go. */
  const closed = (s: EgressState, e: ExitConf, site: string): string | null => {
    if ((s.bytes[e.name] ?? 0) >= e.dayCapBytes)
      return `${e.name} is at its ${gb(e.dayCapBytes)} GB cap today`;
    if ((s.launches[launchKey(e.name, site)] ?? 0) >= e.launchesDay)
      return `${site} had ${e.launchesDay} launches through ${e.name} today`;
    return null;
  };
  /** Escalation applies to this profile: on, no hand map, a site we do not sign in to. */
  const escalates = (profile: string): ExitConf | null =>
    esc && handName(profile) === undefined && !deps.signsIn(siteOf(profile)) ? esc : null;

  const plain = (e: ExitConf): Exit => ({
    name: e.name,
    proxy: e.proxy,
    rotates: e.rotates,
    ...(e.timezone ? { timezone: e.timezone } : {}),
  });
  const confFor = (profile: string): { conf: ExitConf; escalated: boolean } | null => {
    const hand = handName(profile);
    if (hand !== undefined) {
      const e = exits.get(hand);
      return e ? { conf: e, escalated: false } : null;
    }
    const e = escalates(profile);
    if (!e) return null;
    const s = state.read();
    const site = siteOf(profile);
    const mark = markOf(s, site);
    // one proxy try: a site blocked behind the exit too is a person's until its mark ends
    if (!mark || mark.on !== DIRECT || closed(s, e, site)) return null;
    return { conf: e, escalated: true };
  };
  const exitFor = (profile: string): Exit | null => {
    const c = confFor(profile);
    return c ? plain(c.conf) : null;
  };

  const doFetch = deps.fetch ?? fetch;
  const lookup = deps.lookup ?? ipinfoZone;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const last = new Map<string, number>();
  const busy = new Map<string, Promise<boolean>>();
  /** The zone per proxy server (one per sticky session). */
  const zones = new Map<string, string | undefined>();

  async function rotate(e: ExitConf): Promise<boolean> {
    const at = last.get(e.name);
    if (!e.rotateUrl || (at !== undefined && now() - at < e.gapMs)) return false;
    last.set(e.name, now());
    try {
      const res = await doFetch(e.rotateUrl, { signal: AbortSignal.timeout(ROTATE_TIMEOUT_MS) });
      if (!res.ok) return false;
    } catch {
      return false;
    }
    await sleep(SETTLE_MS);
    return true;
  }

  return {
    escalation: esc?.name ?? null,
    exitFor,
    async launch(profile) {
      const c = confFor(profile);
      if (!c) return null;
      const { conf: e, escalated } = c;
      const site = siteOf(profile);
      // each launch the next port: a run keeps one IP, the next run gets a new one
      let index = 0;
      state.update((s) => {
        const k = launchKey(e.name, site);
        s.launches[k] = (s.launches[k] ?? 0) + 1;
        if (e.sticky) {
          index = ((s.port[e.name] ?? -1) + 1) % (e.sticky.to - e.sticky.from + 1);
          s.port[e.name] = index;
        }
      });
      const proxy = e.sticky ? onPort(e.proxy, e.sticky.from + index) : e.proxy;
      let timezone = e.timezone;
      if (!timezone && zones.has(proxy.server)) timezone = zones.get(proxy.server);
      else if (!timezone) {
        timezone = await lookup(proxy)
          .then((r) => {
            if (!r?.timezone) return undefined;
            validZone(r.timezone, "the exit's zone");
            return r.timezone;
          })
          .catch(() => undefined);
        zones.set(proxy.server, timezone);
      }
      return {
        ...plain(e),
        proxy,
        ...(timezone ? { timezone } : {}),
        lean: e.lean,
        runCapBytes: e.runCapBytes,
        ...(escalated ? { escalated: true as const } : {}),
      };
    },
    blocked(profile, on, code) {
      const e = escalates(profile);
      if (!e) return null;
      const site = siteOf(profile);
      const line = on ?? DIRECT;
      const s = state.update((st) => {
        st.hot[site] = { exit: e.name, code, at: now(), on: line };
      });
      if (line !== DIRECT)
        return {
          code,
          next: `person: ${site} blocks ${line} too; it is not tried on a proxy again`,
        };
      const shut = closed(s, e, site);
      return shut
        ? { code, next: `person: ${shut}` }
        : { code, next: `retry: the next launch goes through ${e.name}` };
    },
    spent(exit, bytes) {
      if (!(bytes > 0) || !exits.has(exit)) return;
      state.update((s) => {
        s.bytes[exit] = (s.bytes[exit] ?? 0) + bytes;
      });
    },
    movedSince(site, since) {
      const name = site.toLowerCase();
      const mark = markOf(state.read(), siteOf(name));
      if (!mark || mark.on !== DIRECT || mark.at < since) return null;
      const via = confFor(name);
      return via?.escalated
        ? `blocked on this machine's line (${mark.code}); the next launch goes through ${via.conf.name}`
        : null;
    },
    async newIp(profile) {
      const e = confFor(profile)?.conf;
      if (!e?.rotates) return false;
      // Two profiles on one exit share its IP: one rotation answers both.
      const running = busy.get(e.name);
      if (running) return running;
      const p = rotate(e).finally(() => busy.delete(e.name));
      busy.set(e.name, p);
      return p;
    },
    describe() {
      const lines = [...map].map(([who, name]) =>
        name === DIRECT
          ? `${who} → direct`
          : `${who} → ${name}${exits.get(name)?.rotates ? " (rotates)" : ""}`,
      );
      if (escName && !esc) lines.push(`escalate: off (EGRESS_${escName.toUpperCase()} unset)`);
      if (!esc) return lines;
      const s = state.read();
      const sticky = esc.sticky ? `, sticky ${esc.sticky.from}-${esc.sticky.to}` : "";
      lines.push(
        `escalate → ${esc.name} (${gb(s.bytes[esc.name] ?? 0)}/${gb(esc.dayCapBytes)} GB today${sticky})`,
      );
      for (const [site, m] of Object.entries(s.hot)) {
        const left = m.at + hotMs - now();
        if (left <= 0) continue;
        const via = m.on !== DIRECT ? "person" : (closed(s, esc, site) ?? esc.name);
        lines.push(`${site} hot (${m.code}, ${Math.ceil(left / 3_600_000)}h left) → ${via}`);
      }
      return lines;
    },
  };
}
