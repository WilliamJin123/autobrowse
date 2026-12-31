/**
 * The facade over every site: match the official path, validate the
 * request as the official API would, answer through the API leg when a
 * token is in hand, else through the browser leg. Setup: which keys the
 * site still lacks and the step that makes each.
 *
 * Arming (wren designs/2026-10-12-push-everywhere.md): `arm` runs a browser leg's `prepare` (the
 * post open, the reply box found) in its own tab before anyone says yes, and answers an arm id.
 * The next call to the same path on the same browser runs the leg in that tab (or the call that
 * carries its id), so only the typing and the click remain.
 * An API leg, a spending route or a flow with no `prepare` arms nothing. An arm lapses after
 * `ARM_MS`; a lapsed or unknown id just runs the whole leg, so an arm is never trusted.
 */

import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import {
  currentCall,
  markLeg,
  markReached,
  markSubmitted,
  type Reach,
  withReach,
} from "../browser/attempt.js";
import { profileBusyOf } from "../browser/browsers.js";
import type { BrowserFlow, HeldTab } from "../browser/flow.js";
import { HttpError, lastingRefusal } from "../clients/http.js";
import { jsonSchemaOf } from "../engine/inputs.js";
import { envSource, ringCount } from "../reach/key-ring.js";
import { keyCall } from "../reach/key-source.js";
import { seatOf } from "./account-env.js";
import { ACCOUNT_HOLD, HOLD_STEPS_MS, type MeteredCall, RETRY_BUFFER } from "./caps.js";
import { type Effective, effective } from "./limits.js";
import {
  accessTokens,
  accountEnv,
  clientOf,
  pointedAt,
  pointTo,
  revokeGrant,
  runConsent,
  TokenRefused,
} from "./oauth.js";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

import { runLeg } from "../engine/leg.js";
import { BREAK_FIRST_MS, BREAK_MAX_MS, breakers, upstreamFault } from "./breaker.js";
import { accountPrefix, CALL_TTL_MS, callKey, type Kept, replay } from "./call-cache.js";
import { standingOf } from "./standing.js";
import {
  type ApiLeg,
  accessOf,
  type Leg,
  legName,
  type Method,
  needsOf,
  type OAuthSpec,
  originOf,
  prefersBrowser,
  type SetupStep,
  type SiteApi,
  SiteError,
  type SiteRoute,
  siteEnv,
} from "./types.js";
import { withLocalFile } from "./upload-file.js";
import type { NoVerify, RouteVerify } from "./verdict.js";
import { tokenRefusal } from "./why.js";

export * from "./facade-api.js";

import type {
  Armed,
  RouteRow,
  SendSpec,
  SetupRow,
  SiteFacade,
  SiteFacadeDeps,
  SiteRow,
} from "./facade-api.js";
import { accessError, bestRoute, checkResponse, matchPath, resolveInput } from "./facade-checks.js";

export { accessError, bestRoute, checkResponse, checkSite, matchPath } from "./facade-checks.js";

/** An armed tab lives this long; a profile holds at most `ARMS_PER_PROFILE` (the oldest goes). */
export const ARM_MS = 20 * 60_000;
/** The act a started irreversible API call is kept under. */
const STARTED = "api started";
/** How long a passed probe vouches for its bearer before a refusal asks it again. */
const PROBED_OK_MS = 10 * 60_000;
/** Why a rerun of a started publish is refused: a person checks the account, then sends again. */
export const MAY_HAVE_GONE =
  "an earlier try may have gone through before its answer was saved; check the account before sending again";
export const ARMS_PER_PROFILE = 3;

/** The words a call types: left out of the key an arm is matched by, since the yes may edit them. */
const TYPED = new Set(["text", "message", "body", "note", "comment"]);
/** One target per arm: `/2/tweets` replies to many posts, `{id}` tells them apart. */
const armKey = (input: unknown) =>
  JSON.stringify(input ?? null, (k, v) => (TYPED.has(k) ? undefined : v));

/** A browser leg's runnable: in the browser's page, or in an armed tab. */
type Runnable = ((input: unknown, on?: { page: Page }) => Promise<unknown>) & {
  flow?: BrowserFlow<unknown, unknown>;
};

export function siteFacade(sites: readonly SiteApi[], deps: SiteFacadeDeps): SiteFacade {
  const limitsOf = (s: SiteApi) => effective(s, deps.limits?.read() ?? {});
  const byName = new Map(sites.map((s) => [s.site, s]));
  // A site that rolls its refresh token on every mint (X) hands the new one to the sink.
  const minted = accessTokens(
    deps.http,
    deps.env,
    deps.now,
    // The site rolled it: the old one is dead.
    (name, value) => deps.sink.put(name, value, { replace: true }),
    deps.minted,
  );
  const identityOf = async (
    id: NonNullable<OAuthSpec["identity"]>,
    token: string,
  ): Promise<string | null> => {
    const res = await deps.http
      .json<Record<string, unknown>>(id.url, { headers: { authorization: `Bearer ${token}` } })
      .catch(() => null);
    // `emailAddress`, or a path into the answer (`data.username`).
    const v = res?.ok
      ? id.field.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], res.body)
      : null;
    return typeof v === "string" && v ? v.toLowerCase() : null;
  };
  const site = (name: string) => {
    const s = byName.get(name);
    if (!s) throw new SiteError(404, `no site api named ${name}`);
    return s;
  };
  /** The route that answers `method path` on a site, with the path's params. */
  const routeOf = (s: SiteApi, method: Method, path: string) => {
    const best = bestRoute(s.routes, method, path);
    if (best) return { r: best.r, params: best.params };
    throw new SiteError(404, `${method} ${path} is not a ${s.site} route`);
  };
  /** The path's own query is part of the request, as the official API reads it. */
  const requestOf = (
    r: SiteRoute<never, unknown>,
    path: string,
    params: Record<string, string>,
    input: Record<string, unknown>,
  ) => {
    const query = Object.fromEntries(new URLSearchParams(path.split("?")[1] ?? ""));
    const parsed = r.request.safeParse({ ...query, ...input, ...params });
    if (!parsed.success)
      throw new SiteError(400, parsed.error.issues.map((i) => i.message).join("; "));
    return parsed;
  };
  /** Kept names whose bearer the probe passed, till when: a scope 401 asks it once per window. */
  const probedOk = new Map<string, number>();
  /**
   * API-leg breakers (breaker.ts), by the token's kept name: `app|` a 429 spent the app's quota (a
   * route with a browser leg takes it till the API's reset, else UTC midnight); `quota|`/`fault|` per
   * route (a 429, or upstream faults in a row): a GET with a browser leg takes it, any other call
   * fails fast.
   */
  const brk = breakers(deps.now ? { now: deps.now } : {});
  /**
   * A refusal on `path` means a dead bearer: on the probe itself, or when the probe with the same
   * bearer is refused too. A probe that answers says the route refused, not the token.
   */
  const deadBearer = async (s: SiteApi, path: string, leg: ApiLeg, kept: string) => {
    if (!s.probe) return false;
    if (matchPath(path, s.probe.path)) return true;
    const now = (deps.now ?? Date.now)();
    if ((probedOk.get(kept) ?? 0) > now) return false;
    const { r, params } = routeOf(s, "GET", s.probe.path);
    if (!r.api) return false;
    const req = requestOf(r, s.probe.path, params, s.probe.input ?? {});
    try {
      await r.api(req.data as never, leg);
    } catch (e) {
      return tokenRefusal(e);
    }
    probedOk.set(kept, now + PROBED_OK_MS);
    return false;
  };
  const tokenFor = async (s: SiteApi, account?: string | null): Promise<string | null> =>
    "open" in s.auth
      ? ""
      : "token" in s.auth
        ? deps.env(accountEnv(s.auth.token, account)) || null
        : minted(s.auth.oauth, account);
  /** The kept name a call as `account` reads its token from (an alias's real copy); null for an open site. */
  const keptName = (s: SiteApi, account: string | null): string | null => {
    if ("open" in s.auth) return null;
    if ("token" in s.auth) return accountEnv(s.auth.token, account);
    const o = s.auth.oauth;
    const asked = accountEnv(o.refreshToken, account);
    const held = deps.env(asked);
    if (held) return pointedAt(held) ?? asked;
    return o.accessToken ? accountEnv(o.accessToken, account) : asked;
  };
  /** A token under the site's plain name, or under the account (the policy's when none is named). */
  const hasToken = (s: SiteApi, account: string | null = null) => {
    if ("open" in s.auth) return true;
    if ("token" in s.auth) return Boolean(deps.env(s.auth.token));
    const o = s.auth.oauth;
    const held = (as: string | null) =>
      Boolean(
        (deps.env(accountEnv(o.refreshToken, as)) && clientOf(o, deps.env, as)) ||
          (o.accessToken && deps.env(accountEnv(o.accessToken, as))),
      );
    return held(null) || (account !== null && held(account));
  };
  // What the account's token may do: the scopes its consent got (older tokens: the scopes their
  // consents ask), plus `<SITE>_GRANTS`, products and reviews passed, set by hand.
  const granted = (s: SiteApi, account: string | null): Set<string> => {
    const list = (v: string | undefined) => (v ?? "").split(/[\s,]+/).filter(Boolean);
    const got = deps.env(accountEnv(siteEnv(s.site, "SCOPES"), account));
    const asked = s.setup.flatMap((st) => ("oauth" in st.how ? st.how.oauth.scopes : []));
    return new Set([
      ...(got === undefined ? asked : list(got)),
      ...list(deps.env(siteEnv(s.site, "GRANTS"))),
    ]);
  };
  /** The grants this request's API leg needs and the account's token lacks. */
  const lacking = <I>(s: SiteApi, r: SiteRoute<I>, account: string | null, input?: I) => {
    const need = needsOf(r, input);
    if (!need.length) return [];
    const have = granted(s, account);
    return need.filter((g) => !have.has(g));
  };
  /** The site whose token a call's API leg holds: its own, or the one it `borrows` when that covers what its own lacks. */
  const tokenSiteOf = <I>(s: SiteApi, r: SiteRoute<I>, account: string | null, input?: I) => {
    const lacks = lacking(s, r, account, input);
    const lender = lacks.length && s.borrows ? byName.get(s.borrows) : undefined;
    if (lender && !lacking(lender, r, account, input).length) return { by: lender, lacks: [] };
    return { by: s, lacks };
  };
  const arms = new Map<
    string,
    { route: string; profile: string; held: HeldTab; timer: ReturnType<typeof setTimeout> }
  >();
  const disarm = async (id: string) => {
    const a = arms.get(id);
    if (!a) return;
    arms.delete(id);
    clearTimeout(a.timer);
    await a.held.release();
  };
  /** Open a tab in the leg's browser and run its `prepare` there; null when it has none. */
  const armLeg = async (run: Runnable, input: unknown, route: string): Promise<Armed> => {
    const flow = run.flow;
    if (!flow?.prepare || flow.profile === "provider" || !deps.runner.tab) return { armed: null };
    const mine = [...arms].filter(([, a]) => a.profile === flow.site);
    for (const [id] of mine.slice(0, Math.max(0, mine.length - ARMS_PER_PROFILE + 1)))
      await disarm(id);
    const held = await deps.runner.tab(flow.site);
    const prepare = flow.prepare.bind(flow);
    try {
      await runLeg(
        deps.runner,
        { ...flow, name: `${flow.name}.prepare`, run: (fp, i) => prepare(fp, i) },
        input,
        { on: { page: held.page } },
      );
    } catch (err) {
      await held.release();
      throw err;
    }
    const id = randomUUID();
    const until = (deps.now ?? Date.now)() + ARM_MS;
    const timer = setTimeout(() => void disarm(id), ARM_MS);
    timer.unref?.();
    arms.set(id, { route, profile: flow.site, held, timer });
    return { armed: id, until: new Date(until).toISOString() };
  };
  /**
   * The armed tab for this path and browser, now the caller's: the one `id` names, or the newest
   * on the path. Null when lapsed or elsewhere.
   */
  const takeArm = (want: string | undefined, route: string, run: Runnable) => {
    const site = run.flow?.site;
    const id =
      want ?? [...arms].reverse().find(([, a]) => a.route === route && a.profile === site)?.[0];
    const a = id ? arms.get(id) : undefined;
    if (!a || !id || a.route !== route || a.profile !== site) return null;
    arms.delete(id);
    clearTimeout(a.timer);
    if (!a.held.page.isClosed()) return a.held;
    void a.held.release();
    return null;
  };
  /** The browser leg's runnable, or null when nobody has recorded it yet. */
  const legOf = async (
    leg: Leg,
    profile?: string | null,
    at?: string | null,
    /** A read route's leg: shares the profile's browser with other reads (U15). */
    reads = false,
  ): Promise<Runnable | null> => {
    if ("flow" in leg) {
      const flow = deps.flow(leg.flow) as BrowserFlow<unknown, unknown> | null;
      if (!flow) return null;
      // Under another profile the same flow signs in as that account. The site's own login
      // runs where its credential's session lives: a provider's profile when it signs in through
      // the provider's button (William's LinkedIn, in `google`), as `browserFor` opens it.
      const placed = !profile
        ? flow
        : profile !== flow.site
          ? { ...flow, site: profile }
          : { ...flow, profile: flow.profile ?? ("provider" as const) };
      const sited = reads ? { ...placed, reads: true as const } : placed;
      return Object.assign(
        (input: unknown, on?: { page: Page }) =>
          runLeg(deps.runner, sited, input, on ? { on } : {}),
        { flow: sited },
      );
    }
    const workflow = await deps.compiled?.get(leg.workflow);
    if (!workflow || !deps.compiled) return null;
    const { run } = deps.compiled;
    // Under another profile the workflow's flows at that provider sign in as that account.
    const as = profile && at && profile !== at ? { site: at, profile } : undefined;
    return async (input) => {
      // A recorded workflow marks no act as its send: once it runs, a failure may have gone through.
      markSubmitted();
      const out = await run(workflow, (input ?? {}) as Record<string, unknown>, as);
      if (out.status !== "done") {
        const failed = out.steps.find((x) => x.status !== "done" && x.status !== "skipped");
        throw new SiteError(
          502,
          `${leg.workflow} ${out.status}${failed ? ` at ${failed.name}: ${failed.detail}` : ""}`,
        );
      }
      return out.output;
    };
  };
  const routeRow = async (
    s: SiteApi,
    r: SiteRoute<never, unknown>,
    account: string | null,
  ): Promise<RouteRow> => {
    const { by, lacks } = tokenSiteOf(s, r, account);
    const standing = standingOf(s, r, hasToken(by, account), lacks);
    const base = {
      method: r.method,
      path: r.path,
      summary: r.summary,
      ...(standing ? { standing } : {}),
      access: accessOf(r),
      ...(r.ported ? { ported: r.ported } : {}),
      irreversible: r.irreversible ?? false,
      spends: Boolean(r.spends),
      request: jsonSchemaOf(r.request),
    };
    const ways =
      r.browser && "flow" in r.browser ? deps.flow(r.browser.flow)?.strategies : undefined;
    if (ways?.length) Object.assign(base, { strategies: ways });
    const recorded = r.browser ? Boolean(await legOf(r.browser)) : false;
    if (r.api && !prefersBrowser(r) && hasToken(by, account) && !lacks.length)
      return { ...base, via: "api" };
    if (r.browser) {
      if (!recorded) return { ...base, via: "none", missing: `${legName(r.browser)} not recorded` };
      return { ...base, via: "browser" };
    }
    if (r.api && lacks.length)
      return { ...base, via: "none", missing: `waiting on ${lacks.join(", ")}` };
    if (r.api) return { ...base, via: "none", missing: `no token for ${s.site}` };
    return { ...base, via: "none", missing: "no leg" };
  };
  const setupRow = async (step: SetupStep): Promise<SetupRow> => {
    const blockedOn = (step.needs ?? []).filter((n) => !deps.env(n));
    const row: SetupRow = {
      name: step.name,
      makes: step.makes,
      ...(step.needs ? { needs: step.needs } : {}),
      summary: step.summary,
      done: step.makes.every((n) => Boolean(deps.env(n))),
      blockedOn,
      ...(!("oauth" in step.how) && step.how.input ? { input: step.how.input } : {}),
    };
    const how = step.how;
    const leg: Leg =
      "oauth" in how
        ? how.oauth.consent
        : "flow" in how
          ? { flow: how.flow }
          : { workflow: how.workflow };
    if (!(await legOf(leg))) row.unrecorded = legName(leg);
    return row;
  };
  const status = async (s: SiteApi): Promise<SiteRow> => {
    const as = s.signedOut ? null : ((await deps.accountFor?.(s)) ?? null);
    return {
      site: s.site,
      origin: originOf(s, deps.env),
      authed: hasToken(s, as),
      routes: await Promise.all(s.routes.map((r) => routeRow(s, r, as))),
      ...(s.blockers ? { blockers: s.blockers } : {}),
      setup: await Promise.all(s.setup.map(setupRow)),
      ...(s.probe ? { probe: s.probe } : {}),
    };
  };
  /**
   * The chosen account's own caps (`SiteApi.accountCaps`), by credential name. A name the caller
   * gave matches exactly; else names are read as addresses, and two names on one address throw:
   * the caps of either could hold.
   */
  const capsOfAccount = async (
    s: SiteApi,
    lim: Effective,
    chosen: string | null,
    named: string | null | undefined,
  ) => {
    if (!lim.accountCaps || !chosen) return {};
    const exact = named?.trim().toLowerCase();
    if (exact && lim.accountCaps[exact]) return lim.accountCaps[exact];
    const who = chosen.trim().toLowerCase();
    const hits: string[] = [];
    for (const name of Object.keys(lim.accountCaps)) {
      const address = (await deps.accountOf?.(deps.providerOf?.(s) ?? s.site, name)) ?? name;
      if (address.trim().toLowerCase() === who) hits.push(name);
    }
    if (hits.length > 1)
      throw new SiteError(
        500,
        `${s.site}: credentials ${hits.join(", ")} hold one address, so their caps cannot be told apart; name the credential in the call, or give each its own address`,
      );
    return hits[0] ? (lim.accountCaps[hits[0]] ?? {}) : {};
  };
  /** `capsPerKey` buckets at their cap times the ring's live keys (one at least, so a missing key says so). */
  const capsOfKeys = async (
    s: SiteApi,
    lim: Effective,
    keyAccount: string | null,
  ): Promise<Record<string, number>> => {
    const out: Record<string, number> = {};
    for (const [bucket, base] of Object.entries(s.capsPerKey ?? {})) {
      const cap = lim.caps?.[bucket];
      if (cap === undefined || !deps.spent) continue;
      // A call that names its key counts on that key's own bucket: one key's cap.
      if (keyAccount) {
        out[bucket] = cap;
        continue;
      }
      const { live } = await ringCount(
        base,
        deps.keys?.source ?? envSource(async (n) => deps.env(n)),
        deps.spent,
        (deps.now ?? Date.now)(),
      );
      out[bucket] = cap * Math.max(1, live);
    }
    return out;
  };
  return {
    list: () => Promise.all(sites.map(status)),
    status: (name) => status(site(name)),
    limits(only) {
      const file = deps.limits?.read() ?? {};
      return sites
        .filter((s) => !only || s.site === only)
        .map((s) => ({ site: s.site, ...effective(s, file), set: file[s.site] ?? {} }))
        .filter((r) => r.caps || r.accountCaps || r.pace || r.retryBuffer !== undefined);
    },
    editLimits(name, fn) {
      site(name);
      if (!deps.limits) throw new SiteError(409, "no limits file here");
      return { ...deps.limits.edit(name, fn), path: deps.limits.path };
    },
    async limitNames(name, bucket, account) {
      const s = site(name);
      // the code's own names: a slip saved before is not one
      const buckets = [s.caps, s.capsPerKey, ...Object.values(s.accountCaps ?? {})].flatMap((c) =>
        Object.keys(c ?? {}),
      );
      const known =
        !account ||
        !deps.accountOf ||
        (await deps.accountOf(deps.providerOf?.(s) ?? s.site, account)) !== null;
      return { buckets: buckets.includes(bucket) ? null : [...new Set(buckets)], account: known };
    },
    caps(day, only) {
      const today = new Date((deps.now ?? Date.now)()).toISOString().slice(0, 10);
      const at = day ?? today;
      const caps = at === today ? deps.caps : undefined;
      const mine = <V>(r: Record<string, V>) =>
        Object.fromEntries(Object.entries(r).filter(([k]) => !only || k.startsWith(`${only}|`)));
      return {
        day: at,
        used: mine(caps?.today() ?? {}),
        tried: mine(caps?.tried() ?? {}),
        held: mine(caps?.held() ?? {}),
        calls: (deps.caps?.calls(at) ?? []).filter((c) => !only || c.site === only),
      };
    },
    breakers: () => brk.states(),
    sendSpec(name, method, path) {
      const { r, params } = routeOf(site(name), method, path);
      return {
        irreversible: r.irreversible ?? false,
        ...(r.verify ? { verify: r.verify as RouteVerify<unknown> | NoVerify } : {}),
        ...(r.sentAs ? { sentAs: r.sentAs as NonNullable<SendSpec["sentAs"]> } : {}),
        parse: (p, input): unknown => requestOf(r, p, params, input).data,
      };
    },
    async call(name, method, path, input, named, from) {
      const s = site(name);
      // A credential name (`linkedin@research`) is the account whose username it holds.
      const account = named
        ? ((await deps.accountOf?.(deps.providerOf?.(s) ?? s.site, named)) ?? named)
        : named;
      const { r, params } = routeOf(s, method, path);
      if (r.asOnly && named !== r.asOnly && `${s.site}@${named}` !== r.asOnly)
        throw new SiteError(400, `${method} ${r.path} runs as ${r.asOnly} only; name that account`);
      const parsed = requestOf(r, path, params, input);
      // Named by the caller, else by the accounts policy. A policy pick falls back to the site's own
      // token at a provider's site, and at a site whose key a browser flow mints (npm, Cal.com: one
      // key, kept under its plain name). A site with its own OAuth logins keeps that token for whoever
      // its own credential is (a person's own LinkedIn), never for the policy's account.
      const chosen = account ?? (s.signedOut ? null : await deps.accountFor?.(s)) ?? null;
      const route = `${method} ${r.path}`;
      // Writes clear the account's kept reads, even a failed one (it may have gone through).
      if (method !== "GET" && deps.cache) {
        const prefix = accountPrefix(s.site, chosen);
        try {
          return await live();
        } finally {
          deps.cache.clear(prefix);
        }
      }
      const ttlMs = r.ttl === undefined ? CALL_TTL_MS : r.ttl * 1000;
      const cache =
        method === "GET" && ttlMs > 0 && !from?.verify && !from?.arm && !from?.armId && !from?.fresh
          ? deps.cache
          : undefined;
      if (!cache) return live();
      const key = callKey(s.site, chosen, route, parsed.data);
      const ready = cache.get(key);
      const flying = ready ? undefined : cache.flying(key);
      if (ready || flying) {
        markLeg("cache", r.path);
        return replay(ready ?? (await (flying as Promise<Kept>)));
      }
      return replay(await cache.run(key, ttlMs, live));

      async function live(): Promise<unknown> {
        // An open site has no logins: what a caller names there is a key's address (`web` + `exa@label`).
        const keyAccount = "open" in s.auth && account ? account : null;
        const oneKey = !s.setup.some((st) => "oauth" in st.how);
        const fallback = !account && chosen && (deps.providerOf?.(s) || oneKey);
        // A route that prefers the browser never reaches the API, so never pays for a read; one
        // whose token lacks a grant (a review still pending) runs as if no token were held.
        const { by, lacks } = tokenSiteOf(s, r, chosen, parsed.data as never);
        // Whose token the API leg holds: the chosen account's, else the site's own (`fallback`).
        let tokenAs = chosen;
        const tokenOf = (as: string | null) =>
          tokenFor(by, as).catch((e) => {
            // Which site and account asked, so the refusal is kept where `renew` finds it.
            if (e instanceof TokenRefused)
              throw new TokenRefused(e.token, e.why, { site: by.site, account: as });
            throw e;
          });
        /** Breaker keys of this call's API leg; `checked`: the ones this call reports back to. */
        const keys = () => {
          const kept = keptName(by, tokenAs) ?? `${by.site}@${keyAccount ?? ""}`;
          return {
            app: `app|${kept}`,
            quota: `quota|${kept}|${r.path}`,
            fault: `fault|${kept}|${r.path}`,
          };
        };
        const checked: string[] = [];
        let began = 0;
        let token: string | null = null;
        if (r.api && !prefersBrowser(r, parsed.data as never) && !lacks.length) {
          token = await tokenOf(chosen);
          if (token === null && fallback) {
            tokenAs = null;
            token = await tokenOf(null);
          }
          if (token !== null) {
            // The app's day is spent: the paced browser leg till it resets.
            if (r.browser && brk.blocked(keys().app) !== null) token = null;
            else {
              if (r.browser) checked.push(keys().app);
              for (const [k, status, what] of [
                [keys().quota, 429, "the API refused this route for its quota (429)"],
                [keys().fault, 503, "the API failed several times in a row"],
              ] as const) {
                const wait = brk.blocked(k);
                if (wait === null) {
                  checked.push(k);
                  continue;
                }
                if (r.browser && method === "GET") {
                  token = null;
                  break;
                }
                const secs = Math.ceil(wait / 1000);
                throw new SiteError(
                  status,
                  `${s.site} ${route}: ${what}; paused, retry after ${secs}s`,
                  secs,
                );
              }
              began = (deps.now ?? Date.now)();
            }
          }
        }
        const byBrowser = !(r.api && token !== null) && Boolean(r.browser);
        const lim = limitsOf(s);
        // A send's own verify read spends the site's `verify` bucket, where it has one, not the sends'.
        const metered = r.meter?.(parsed.data as never);
        const use =
          from?.verify && metered && lim.caps?.verify !== undefined ? { verify: 1 } : metered;
        const note = (outcome: MeteredCall["outcome"], bucket?: string, spent?: boolean) => {
          if (!use || !lim.caps || !deps.caps) return;
          deps.caps.note({
            at: new Date((deps.now ?? Date.now)()).toISOString(),
            site: s.site,
            account: chosen ?? s.site,
            route: `${method} ${r.path}`,
            use,
            caller: from?.caller ?? null,
            ...(from?.invocation ? { invocation: from.invocation } : {}),
            outcome,
            ...(bucket ? { bucket } : {}),
            ...(spent !== undefined ? { spent } : {}),
          });
        };
        // The page showed this account limited: no call for it until the hold ends (U8).
        const accountHold = deps.caps?.accountHeld(s.site, chosen ?? s.site) ?? 0;
        if (accountHold > 0) {
          note("capped", ACCOUNT_HOLD);
          throw new SiteError(
            429,
            `${s.site} is held for ${chosen ?? "the default account"}: the site showed the account limited; retry after ${accountHold}s`,
            accountHold,
          );
        }
        // Paced before counted: a refusal here spends none of the day's cap.
        let slot =
          byBrowser && lim.pace && deps.caps
            ? deps.caps.slot(s.site, chosen ?? s.site, lim.pace)
            : null;
        if (slot && !slot.ok) note("paced");
        if (slot && !slot.ok)
          throw new SiteError(
            429,
            `${s.site} pace for ${chosen ?? "the default account"}: too many calls queued; retry after ${slot.retryAfter}s`,
            slot.retryAfter,
          );
        let taken = false;
        if (use && lim.caps && deps.caps) {
          const limits = {
            ...lim.caps,
            ...(await capsOfKeys(s, lim, keyAccount)),
            ...(await capsOfAccount(s, lim, chosen, named)),
          };
          const buffer =
            lim.retryBuffer ?? (method === "GET" ? RETRY_BUFFER.read : RETRY_BUFFER.act);
          const t = deps.caps.take(s.site, chosen ?? s.site, use, limits, buffer);
          if (!t.ok) {
            slot?.cancel?.();
            note("capped", t.bucket);
            const who = chosen ?? "the default account";
            throw new SiteError(
              429,
              t.held
                ? `${s.site} ${t.bucket} is held for ${who}: the site undid an act, the account may be limited; retry after ${t.retryAfter}s`
                : t.cap === 0
                  ? `${s.site} ${t.bucket} reads are off for ${who} (cap 0)`
                  : t.tries
                    ? `${s.site} ${t.bucket} tries for ${who} are used (${t.used}/${t.cap} today, failures included); retry after ${t.retryAfter}s`
                    : `${s.site} ${t.bucket} cap for ${who} is used (${t.used}/${t.cap} today); retry after ${t.retryAfter}s`,
              t.retryAfter,
            );
          }
          taken = true;
        }
        /** The API answered 429 and no browser leg took over: this call's end is that refusal. */
        let overQuota = false;
        // What the call did at the site settles its slot: none, a try, or a use.
        const reach: Reach = { reached: false };
        try {
          const out = await withReach(reach, answer);
          // The call went through: a caps file that cannot be written never makes it a failure.
          try {
            note("ok");
            // The answer says the call used less (no invite offered): the day's count follows it.
            const real = taken && use && r.used?.(parsed.data as never, out as never);
            if (real && deps.caps) {
              const who = chosen ?? s.site;
              // Taken first: when that fails, the stricter count stays.
              deps.caps.take(s.site, who, real, {});
              deps.caps.giveBack(s.site, who, use);
            } else if (taken && use && deps.caps && reach.already)
              // The thing was there (already following): the site saw a load, not the act.
              deps.caps.giveBack(s.site, chosen ?? s.site, use, true);
            // The site kept the act: an earlier hold's steps start again.
            if (taken && use && !reach.already)
              deps.caps?.kept(s.site, chosen ?? s.site, Object.keys(use));
          } catch (e) {
            console.warn(`caps: ${(e as Error).message}; the count stays as it was`);
          }
          return out;
        } catch (e) {
          // The profile was open elsewhere, the browser down, offline: nothing reached the site.
          const reached = reach.reached && !profileBusyOf(e);
          if (!reached) slot?.cancel?.();
          // Only a use that worked counts to the cap; a failure that reached the site is a try.
          if (taken && use) deps.caps?.giveBack(s.site, chosen ?? s.site, use, reached);
          // The site undid the act: none of it for this account until the hold ends.
          if (taken && use && reach.limited)
            deps.caps?.hold(s.site, chosen ?? s.site, Object.keys(use));
          // The page showed the account limited: every call for it holds, a ban from the longest step.
          if (reach.banned)
            deps.caps?.hold(
              s.site,
              chosen ?? s.site,
              [ACCOUNT_HOLD],
              reach.banned.kind === "limit" ? 0 : HOLD_STEPS_MS.length - 1,
            );
          if (profileBusyOf(e)) throw e;
          note("failed", undefined, reached);
          if (!use || !lim.caps || e instanceof SiteError || !reached) throw e;
          // A durable retry here would spend a try each time: a failure that reached the site ends
          // here and the caller chooses (six reads ate 40, 2026-10-01); the buffer holds its retries.
          // A platform's lasting refusal keeps its status (a 403 is a missing scope to the caller).
          const why = e instanceof Error ? e.message.slice(0, 300) : String(e);
          const failed = `${s.site} ${method} ${r.path} failed after spending a try: ${why}`;
          // The API's own 429 is a refusal too: it stays one, with the time its route is paused.
          const paused = overQuota ? brk.blocked(keys().quota) : null;
          if (paused !== null) {
            const secs = Math.ceil(paused / 1000);
            throw new SiteError(429, `${failed}; retry after ${secs}s`, secs);
          }
          throw new SiteError(lastingRefusal(e) ? e.status : 502, failed);
        }
        async function answer(): Promise<unknown> {
          // Arming warms a browser leg; an API leg has nothing to warm, a spend is never pre-run.
          if (from?.arm && (!byBrowser || r.spends || method === "GET" || r.browser?.uploads))
            return { armed: null } satisfies Armed;
          const amount = r.spends ? r.spends(parsed.data as never) : false;
          if (amount !== false) {
            const what = `${method} ${path} on ${name}, which spends`;
            if (!deps.approve)
              throw new SiteError(
                403,
                `${what}: no channel to ask on (set PHONE_NUMBER, LINQ_* or NOTIFY_TO)`,
              );
            const ok = await deps.approve({
              what,
              url: `${originOf(s, deps.env)}${path}`,
              site: name,
              ...(amount ? { amount } : {}),
            });
            if (!ok) throw new SiteError(403, `${what}: refused`);
          }
          if (r.api && token !== null) {
            const kept = keptName(by, tokenAs);
            // A refused value: no call till a re-make (or a person) changes it.
            const held = kept ? deps.held?.(kept) : null;
            if (kept && held)
              throw new TokenRefused(kept, held, { site: by.site, account: tokenAs });
            // A rerun of a durable call (Restate after a crash or a redeploy mid-call) must not
            // publish twice: the first try may have gone through before its answer was saved.
            const call = currentCall();
            const started = r.irreversible && !r.resumes && call ? deps.started : undefined;
            // `begun`: the mark cannot be read. Before the submit step: this refusal after it would
            // read as the site's own, a `not_sent`.
            if (call && (started?.has(call, STARTED) || started?.begun(call, STARTED)))
              throw new SiteError(409, `${method} ${r.path}: ${MAY_HAVE_GONE}`);
            // A write's request is its submit step: a failure from here may have gone through.
            markReached();
            if (method !== "GET") markSubmitted();
            if (call) started?.add(call, STARTED);
            const leg = (bearer: string): ApiLeg => ({
              token: bearer,
              http: deps.http,
              env: deps.env,
              account: tokenAs,
              keep: async (name, value) => deps.sink.put(name, value),
              held: async (name) => ((await deps.sink.get?.(name)) ?? null) !== null,
              ...(deps.spent ? { spent: deps.spent } : {}),
              ...(deps.keys
                ? {
                    keys: deps.keys.source,
                    keyCall: keyCall(deps.keys, {
                      by: from?.caller ?? "sites",
                      reason: `${method} ${r.path}`,
                      ...(keyAccount ? { account: keyAccount } : {}),
                    }),
                  }
                : {}),
              ...(deps.uploads ? { uploads: deps.uploads } : {}),
              ...(deps.render ? { render: deps.render } : {}),
            });
            let out: unknown;
            let toBrowser = false;
            markLeg("api", r.path);
            try {
              out = await r.api(parsed.data as never, leg(token));
            } catch (e) {
              if (kept && tokenRefusal(e) && (await deadBearer(by, r.path, leg(token), kept)))
                throw new TokenRefused(kept, e.message, { site: by.site, account: tokenAs });
              if (upstreamFault(e)) brk.fault(keys().fault, (e as Error).message, began);
              // LinkedIn's app quota resets at UTC midnight and it names no time: that is the rest
              // when the API gives none. A read refused before it ran takes the browser.
              if (!(e instanceof HttpError && e.status === 429)) {
                // The site answered: a refusal, not an outage.
                if (!upstreamFault(e)) for (const k of checked) brk.ok(k);
                throw e;
              }
              const now = (deps.now ?? Date.now)();
              const day = nextUtcMidnight(now);
              // The time the API gave, for both keys: a write must find the route open when the app is.
              const back =
                e.resetAt === undefined
                  ? null
                  : Math.max(now + BREAK_FIRST_MS, Math.min(e.resetAt, day));
              brk.trip(keys().app, back ?? day, e.message);
              brk.trip(keys().quota, back ?? now + BREAK_MAX_MS, e.message);
              if (method !== "GET" || !r.browser) {
                overQuota = true;
                throw e;
              }
              toBrowser = true;
            }
            if (!toBrowser) {
              for (const k of checked) brk.ok(k);
              if (kept) deps.worked?.(kept);
              return checkResponse(r, out);
            }
            // Not paced on the way in (it was an API call): take the browser's slot now.
            const late =
              lim.pace && deps.caps ? deps.caps.slot(s.site, chosen ?? s.site, lim.pace) : null;
            if (late && !late.ok)
              throw new SiteError(
                429,
                `${s.site} pace for ${chosen ?? "the default account"}: the API's day is spent and the browser is busy; retry after ${late.retryAfter}s`,
                late.retryAfter,
              );
            slot = late;
          }
          if (r.browser) {
            // The same account the API leg would have used: its profile, so a browser
            // leg posts as the site's own identity and never as whoever the default
            // profile happens to be signed in as.
            // A site with its own logins (LinkedIn) keeps the account in its own `site@label` profile.
            const at = deps.providerOf?.(s) ?? s.site;
            // A signed-out site borrowing another's flow (reddit-public runs reddit/read) stays in its
            // own profile, unless the leg says it needs the flow's signed-in one.
            const profile = chosen
              ? await deps.profileFor?.(at, seatOf(chosen).address)
              : s.signedOut && !r.browser.signedIn
                ? s.site
                : null;
            if (chosen && at === s.site && deps.profileFor && !profile)
              throw new SiteError(
                409,
                `${method} ${r.path}: no ${s.site} profile signs in as the chosen account (autobrowse accounts); creds paste ${s.site}@<label> with its username`,
              );
            const run = await legOf(
              r.browser,
              profile,
              at,
              accessOf(r) === "read" && !r.irreversible,
            );
            if (!run)
              throw new SiteError(
                501,
                `${method} ${r.path}: ${legName(r.browser)} not recorded yet; explore it`,
              );
            markLeg("browser", r.path);
            if (slot?.waitMs) await (deps.sleep ?? sleep)(slot.waitMs);
            const input = r.browser.input
              ? r.browser.input(parsed.data as never, deps.env, chosen)
              : parsed.data;
            const route = `${s.site} ${method} ${path} ${armKey(input)}`;
            if (from?.arm) return armLeg(run, input, route);
            const armed = takeArm(from?.armId, route, run);
            if (armed)
              try {
                const out = await run(input, { page: armed.page });
                return checkResponse(r, r.browser.output ? r.browser.output(out) : out);
              } finally {
                await armed.release();
              }
            const out = await (r.browser.uploads
              ? withLocalFile(input as Record<string, unknown>, r.browser.uploads, run)
              : run(input)
            ).catch((e: unknown) => {
              throw (method === "GET" && accessError(e)) || e;
            });
            return checkResponse(r, r.browser.output ? r.browser.output(out) : out);
          }
          if (lacks.length)
            throw new SiteError(
              501,
              `${method} ${r.path}: waiting on ${lacks.join(", ")} for ${name}, and no browser leg`,
            );
          throw new SiteError(501, `${method} ${r.path}: no token for ${name} and no browser leg`);
        }
      }
    },
    async revoke(name, account) {
      const s = site(name);
      const spec = "oauth" in s.auth ? s.auth.oauth : null;
      if (!spec?.revoke) throw new SiteError(501, `${name} has no revoke endpoint`);
      // The same token a call would use: the named account's, else the policy's, else the site's own.
      const policy = account ?? (await deps.accountFor?.(s)) ?? null;
      const as =
        account ?? (policy && deps.env(accountEnv(spec.refreshToken, policy)) ? policy : null);
      const kept = keptName(s, as);
      if (!kept || !deps.env(kept))
        throw new SiteError(404, `no ${name} token kept${as ? ` for ${as}` : ""}`);
      const token =
        spec.revoke.token === "refresh"
          ? (deps.env(kept) as string)
          : await minted(spec, as).catch((e) => {
              if (e instanceof TokenRefused)
                throw new TokenRefused(e.token, e.why, { site: s.site, account: as });
              throw e;
            });
      if (!token) throw new SiteError(404, `no ${name} access token to revoke`);
      await revokeGrant(deps.http, spec, deps.env, token);
      return { revoked: [kept] };
    },
    async setup(name, stepName, account, asProfile, over, o) {
      const s = site(name);
      const step = s.setup.find((x) => x.name === stepName);
      if (!step) throw new SiteError(404, `no setup step ${stepName} on ${name}`);
      const blocked = (step.needs ?? []).filter(
        (n) => !deps.env(n) && !(account && deps.env(accountEnv(n, account))),
      );
      if (blocked.length) throw new SiteError(409, `${stepName} needs ${blocked.join(", ")} first`);
      if (!("oauth" in step.how)) {
        const leg: Leg =
          "flow" in step.how ? { flow: step.how.flow } : { workflow: step.how.workflow };
        // The account the step runs as: the caller's, else the policy's for its purpose; its
        // profile re-sites the leg's flows at the provider so they sign in as it.
        const as = account ?? (await deps.accountFor?.(s, step)) ?? null;
        const at = deps.providerOf?.(s) ?? null;
        const profile = asProfile ?? (as && at ? await deps.profileFor?.(at, as) : null);
        const run = await legOf(leg, profile, at);
        if (!run) throw new SiteError(501, `${legName(leg)} not recorded yet; explore it`);
        // A hand-written flow keeps what it made through the sink it is handed; a compiled one has the worker's.
        const input: Record<string, unknown> = {
          ...Object.fromEntries(
            Object.entries(step.how.input ?? {}).map(([k, v]) => [
              k,
              resolveInput(v, deps.env, as),
            ]),
          ),
          ...over,
          ...("flow" in step.how ? { sink: deps.sink } : {}),
          // The yes to a flow's replace question (`settleKeeps`).
          ...(o?.replace ? { replace: true } : {}),
        };
        await run(input);
        return { made: step.makes };
      }
      if (over && Object.keys(over).length)
        throw new SiteError(400, `${stepName} is an OAuth consent; it takes no input`);
      const spec = step.how.oauth;
      const implicit = !account ? ((await deps.accountFor?.(s, step)) ?? null) : null;
      const as = account ?? implicit;
      // A site made through a provider (TikTok via Google) consents in that account's
      // provider profile, where its browser legs run too.
      const at =
        deps.providerOf?.(s) ??
        ("flow" in spec.consent ? (spec.consent.flow.split("/")[0] ?? name) : null);
      const profile =
        asProfile ?? (as && at ? await deps.profileFor?.(at, seatOf(as).address) : null);
      // A named account with no credential of its own would consent in the default profile,
      // as whoever that is (a person's own account, once): refuse instead.
      if (as && at && !profile && deps.profileFor)
        throw new SiteError(
          409,
          `no ${at} credential for ${as}: store one first (creds set ${at}@<label>)`,
        );
      const open = await legOf(spec.consent, profile);
      if (!open) throw new SiteError(501, `${legName(spec.consent)} not recorded yet; explore it`);
      const got = await runConsent(spec, {
        http: deps.http,
        env: deps.env,
        open,
        account: as,
        ...(deps.oauthPort ? { port: deps.oauthPort } : {}),
      });
      const made: string[] = [];
      // A consent's names are the account's own grant: a new consent for it replaces the old.
      const OWN = { replace: true } as const;
      // Kept with its lapse date, so `renew` consents again before it stops working.
      const expiresAt = got.expiresIn
        ? { expiresAt: new Date((deps.now?.() ?? Date.now()) + got.expiresIn * 1000).toISOString() }
        : {};
      // Under the account's name too when the site says who consented (and it is not the one asked
      // for); under the site's own name as well when the policy, not the caller, picked the account.
      const who = spec.identity ? await identityOf(spec.identity, got.accessToken) : null;
      const names = [...(implicit ? [null] : []), as, ...(who && who !== as ? [who] : [])];
      for (const as of names) {
        if (got.refreshToken) {
          const at = accountEnv(spec.refreshToken, as);
          // One real copy; every other name points at it. A site that rolls the refresh
          // token on each use (X) would leave a second copy dead after the first mint.
          const real = accountEnv(spec.refreshToken, names[0] ?? null);
          await deps.sink.put(at, at === real ? got.refreshToken : pointTo(real), OWN);
          made.push(at);
        }
        // The access token itself only when nothing mints one (no refresh token came back).
        if (spec.accessToken && !got.refreshToken) {
          const at = accountEnv(spec.accessToken, as);
          await deps.sink.put(at, got.accessToken, { ...expiresAt, ...OWN });
          made.push(at);
        }
      }
      if (!made.length)
        throw new SiteError(
          502,
          "consent gave no refresh token and the site keeps no access token",
        );
      // What the token may do, so a route whose grant this consent added moves to the API.
      for (const as of names)
        await deps.sink.put(accountEnv(siteEnv(name, "SCOPES"), as), got.scopes.join(" "), OWN);
      return { made };
    },
  };
}

/** The next 00:00 UTC after `now`, in ms. */
const nextUtcMidnight = (now: number): number => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};
