/**
 * Site APIs: autobrowse exposes a service under the shape of its official
 * REST API (`POST /api/sites/linkedin/rest/posts` takes what LinkedIn's
 * Posts API takes and answers what it answers). Behind one route the
 * official API answers when a token is in hand; a browser flow answers
 * otherwise (the API is partner-gated, or there is none). The caller has
 * one client either way. The same module says how the site's keys and
 * tokens get made: setup steps that are browser flows (developer app,
 * OAuth client) and OAuth consents autobrowse drives itself.
 */
import type { z } from "zod";
import type { IdentityProvider } from "../auth/identities.js";
import type { Render } from "../browser/render.js";
import type { AccessCode } from "../browser/session.js";
import type { HttpClient } from "../clients/http.js";
import type { Amount } from "../gates/spend.js";
import type { KeySource, SpentKeys } from "../reach/key-ring.js";
import type { KeyCall } from "../reach/key-source.js";
import type { Pace } from "./caps.js";
import type { UploadSessions } from "./uploads.js";
import type { NoVerify, RouteVerify } from "./verdict.js";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type Access = "read" | "write";

/** A route's access: its own label, else GET reads and the rest write. */
export const accessOf = (r: { method: Method; access?: Access }): Access =>
  r.access ?? (r.method === "GET" ? "read" : "write");

/** What a route's `api` leg is handed: the bearer for this site, the HTTP door, the settings. */
export interface ApiLeg {
  token: string;
  http: HttpClient;
  /** Env names the route itself needs (which channel a post belongs on, say). */
  env: (name: string) => string | undefined;
  /** Whose token this is: the account the caller or the policy named; null, the site's own. */
  account?: string | null;
  /** Keeps a secret the call made (a webhook URL) in the sink, so the answer never carries it. */
  keep?: (name: string, value: string) => Promise<void>;
  /** The name holds a value: asked before a call that makes one to keep there, since `keep` never replaces. */
  held?: (name: string) => Promise<boolean>;
  /** Paid keys out of credit, kept on disk (`reach/key-ring.ts`). */
  spent?: SpentKeys;
  /** Where paid keys come from: the vault, then the env names (`reach/key-source.ts`); absent, the env names. */
  keys?: KeySource;
  /** The key this call named (`account`), the audit of each use and the call counter. */
  keyCall?: KeyCall;
  /** Resumable upload sessions by durable call (`sites/uploads.ts`); absent, an upload can't resume. */
  uploads?: UploadSessions;
  /**
   * A page in a stealth browser, profile `fetch` or `fetch@exit` (`browser/render.ts`): the
   * fetch ladder's last two rungs. It throws `NoExit` for `fetch@exit` with no exit mapped.
   * Absent, the ladder stops after `impersonate`.
   */
  render?: Render;
}

/** The header a token-bearing API call carries. */
export const bearer = (leg: ApiLeg) => ({ authorization: `Bearer ${leg.token}` });

/**
 * A route's browser leg: a hand-written flow by `site/name`, or a compiled
 * workflow by name (what a recording becomes), and how the request and the
 * answer map onto it.
 */
export type BrowserLeg<I, O> = Leg & {
  /** The flow's input (or the workflow's plan) from the request and the env; the request itself when absent. */
  input?: (
    i: I,
    env: (name: string) => string | undefined,
    /** The account the leg runs as; null, the site's own. */
    account?: string | null,
  ) => unknown;
  /** The official response shape from what the leg read; the output itself when absent. */
  output?: (o: unknown) => O;
  /** The input field holding the file the leg uploads: a URL there is downloaded to a temp file first. */
  uploads?: string;
  /**
   * On a `signedOut` site, run in the flow's own site profile, signed in: a page that shows
   * nothing signed out (Maps reviews, in `google`).
   */
  signedIn?: true;
};

/** A hand-written flow by `site/name`, or a compiled workflow by name (what a recording becomes). */
export type Leg = { flow: string } | { workflow: string };
export const legName = (leg: Leg): string =>
  "flow" in leg ? `flow ${leg.flow}` : `workflow ${leg.workflow}`;

export interface SiteRoute<I = unknown, O = unknown> {
  method: Method;
  /** The official path, `{param}` for a path segment: `/rest/socialActions/{urn}/comments`. */
  path: string;
  /** Validates the request the way the official API takes it: body for writes, query + path params for reads. */
  request: z.ZodType<I>;
  /** Seconds a GET's answer is kept (call-cache.ts); 0 never. Default 60. */
  ttl?: number;
  /**
   * The answer's shape, checked in the facade on both legs (U2). Loose objects: the answer goes
   * back as sent, never stripped. A read that fails it is `upstream_broken`; a write keeps its
   * answer with `shapeDrift`, since it went through.
   */
  response?: z.ZodType<O>;
  /** The official API's leg; absent when the API has no such call. */
  api?: (input: I, leg: ApiLeg) => Promise<O>;
  /** The browser leg; absent when the API always answers. */
  browser?: BrowserLeg<I, O>;
  /**
   * `read` or `write`, for listings and the read pool: GET is a read, any other method a write
   * unless set here (a POST search reads). A label, not a gate.
   */
  access?: Access;
  /**
   * Ported by hand from OpenCLI: `clis/<site>/<file>@<sha>` (github.com/jackwener/opencli).
   * `autobrowse sites upstream` diffs that file against their main each week (WA-1251.6).
   */
  ported?: string;
  /** Publishes something: said in the route listing so an orchestrator gates it. */
  irreversible?: boolean;
  /** The one credential this route runs as (`x@wren`): a call naming another, or none, is refused. */
  asOnly?: string;
  /**
   * How a keyed call of this irreversible route proves what happened after an unclear end
   * (`sites/verdict.ts`), or `{ none }` with why no read can. Every irreversible route has one.
   */
  verify?: RouteVerify<I> | NoVerify;
  /** The platform's id and link for what the answer made, for a `sent` verdict; nulls when absent. */
  sentAs?: (output: O) => { id: string | null; url: string | null };
  /**
   * The API leg picks up its own earlier try when Restate reruns the call (a resumable upload
   * keyed on the call): a rerun may go ahead. Any other irreversible API call that started once
   * is refused on a rerun, since it may have gone through.
   */
  resumes?: boolean;
  /**
   * Commits money: the facade asks the person (through the spend policy)
   * before the API leg runs. `false` when this particular request does not
   * (a paused campaign), `null` when it does but the amount is not on it.
   */
  spends?: (input: I) => Amount | null | false;
  /**
   * What one call uses of the site's daily caps (`SiteApi.caps`), by bucket:
   * a search of three pages is `{ search: 3 }`. Counted per account per day;
   * over a cap the call is a 429 and nothing runs.
   */
  meter?: (input: I) => Record<string, number>;
  /**
   * What the call really used, read from its answer, when that differs from `meter`: an invite
   * the page did not offer sent nothing, so it spends a profile look, not an invite. The
   * facade gives `meter`'s count back and books this instead. Undefined: `meter` stands.
   */
  used?: (input: I, output: O) => Record<string, number> | undefined;
  /**
   * "browser": the browser leg answers even when a token is in hand (the API
   * charges per read and the signed-in page shows the same thing for free).
   * A function decides per request: a LinkedIn post by a Page goes by the
   * browser, since the token may post only as its member.
   */
  prefer?: "browser" | ((input: I) => "browser" | undefined);
  /**
   * Grants the API leg needs beyond a token: a scope the platform reviews first (LinkedIn's
   * `w_organization_social`) or a product bought or approved (`replies` on X). One missing,
   * the request runs as if no token were held: its browser leg, else a 501 naming the grant.
   * The day a review passes, the grant is recorded (a consent asking the new scope, or
   * `<SITE>_GRANTS`) and the API answers the same path, with no caller change. A function
   * decides per request.
   */
  needs?: readonly string[] | ((input: I) => readonly string[]);
  /**
   * Why the browser answers, stated where the legs cannot say it (`sites/standing.ts` holds the
   * rule, a test enforces it). `final`: for good, with the reason. `waits`: for now, until the
   * site's blocker of that id clears. On an API-only route, `waits` names a better gated way
   * (a webhook in review).
   */
  standing?: Standing;
  summary: string;
}

/**
 * `final`: the browser is the best way there will ever be, and why. Two reasons only: no API
 * has the call at any tier (it is the site's internal one), or the API cannot do what the page
 * does. `waits`: a blocker's id, for every call some API gives or could give us: after a
 * review, by paying, on an enterprise or partner program however far off, or by a leg of ours
 * not built. Cost is never a reason for `final`: at scale the API wins (no 403 and 429 walls,
 * no proxies, failures that say what failed). William, 11-05.
 */
export type Standing = { final: string } | { waits: string };

/** One thing a site's routes wait on: a review, a grant, a beta, a paid or partner API, a leg of ours not built. */
export interface Blocker {
  what: string;
  /** The Backlog task that tracks it. */
  task?: string;
  /** The day the wait began (filed, or parked). */
  since: string;
  /** The grants (`SiteRoute.needs`) it gives: a route lacking one waits on this blocker. */
  grants?: readonly string[];
}

/** Whether this request skips the API leg; with no request (a route listing), only a fixed "browser" does. */
export const prefersBrowser = <I>(r: Pick<SiteRoute<I>, "prefer">, input?: I): boolean =>
  typeof r.prefer === "function"
    ? input !== undefined && r.prefer(input) === "browser"
    : r.prefer === "browser";

/** The grants this request's API leg needs; with no request (a route listing), only a fixed list. */
export const needsOf = <I>(r: Pick<SiteRoute<I>, "needs">, input?: I): readonly string[] =>
  typeof r.needs === "function" ? (input === undefined ? [] : r.needs(input)) : (r.needs ?? []);

/** A site's own env name: `siteEnv("reddit-public", "GRANTS")` is `REDDIT_PUBLIC_GRANTS`. */
export const siteEnv = (site: string, what: string): string =>
  `${site.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_${what}`;

/**
 * A literal, the value of an env name (one an earlier setup step made, or the
 * person set), or the account the step runs as (`{ account: true }`: the one
 * the policy picked for its purpose, or the one the caller named).
 */
export type SetupInput = unknown | { env: string } | { account: true };

/** One key or token the site needs, and what makes it. */
export interface SetupStep {
  name: string;
  /** Env names this step produces. */
  makes: readonly string[];
  /** Env names it needs first. */
  needs?: readonly string[];
  /**
   * A browser leg on the developer console (its input is the flow's input or the
   * workflow's plan; a `{ env }` value is read from the env store at run time, so a
   * step can take what an earlier step made), or an OAuth consent autobrowse drives.
   */
  how: (Leg & { input?: Record<string, SetupInput> }) | { oauth: OAuthSpec };
  summary: string;
  /** This step's account purpose, over the site's (`pays` for the console that bills). */
  purpose?: string;
}

export interface OAuthSpec {
  authorizeUrl: string;
  tokenUrl: string;
  scopes: readonly string[];
  /** Env names of the client id and secret this consent uses. */
  clientId: string;
  clientSecret: string;
  /** Extra query on the authorize URL (`access_type=offline`, `prompt=consent`). */
  params?: Record<string, string>;
  /** The query/form name the client id travels as; TikTok says `client_key`. */
  clientIdParam?: string;
  /** Between scopes on the authorize URL: a space unless the site wants commas (TikTok, Meta). */
  scopeSeparator?: string;
  /**
   * A second call that trades the short-lived token the code exchange gave for a
   * long one (Instagram: 60 days). GET `url` with `fields`, the client secret, and
   * the short token as `tokenParam`; what it answers is the access token kept.
   */
  longLived?: {
    url: string;
    fields: Record<string, string>;
    tokenParam: string;
    /** The query name the client id goes as, when the exchange wants it too (Meta). */
    clientIdParam?: string;
  };
  /** Env name the refresh token is kept as; the access token is minted from it on demand. */
  refreshToken: string;
  /**
   * Who consented: GET `url` with the new token, read `field` (an address, a
   * handle). The tokens are then also kept under that account's name, so a
   * consent without `--account` still serves calls made as that identity.
   */
  identity?: { url: string; field: string };
  /**
   * Env name the access token itself is kept as, for a site that hands no refresh
   * token (LinkedIn without programmatic refresh: 60-day tokens; consent again).
   */
  accessToken?: string;
  /** PKCE (S256): a code verifier on the authorize URL and the token call (X requires it). */
  pkce?: boolean;
  /** How the token endpoint takes the client: form fields (default) or an HTTP Basic header (X). */
  tokenAuth?: "form" | "basic";
  /**
   * The redirect URI the client registered, when it cannot be the http loopback
   * (Meta takes neither http nor localhost). Nothing serves
   * it: the browser answers it and the code comes back in the landed URL.
   * `{ env }` reads it from the operator's env at consent time.
   */
  redirect?: string | { env: string };
  /** The leg that opens the authorize URL (`{url}`) in the site's logged-in profile and clicks through. */
  consent: Leg;
  /**
   * Where the grant is ended (`site revoke`, the only way our code revokes): POST `url` with the
   * client and the `access` or `refresh` token as `token`.
   */
  revoke?: { url: string; token: "access" | "refresh" };
}

export interface SiteApi {
  site: string;
  /** The official API's origin, for the api legs: `https://api.linkedin.com`; `{ env }` for an operator's own. */
  origin: string | { env: string };
  /**
   * Env name of the bearer, or an OAuth spec to mint one from a refresh
   * token, or `open`: no bearer, every api leg runs (a site whose backends
   * read their own keys, like `web`).
   */
  auth: { token: string } | { oauth: OAuthSpec } | { open: true };
  routes: readonly SiteRoute<never, unknown>[];
  setup: readonly SetupStep[];
  /**
   * Which of the person's accounts this site is for when a call or consent
   * names none (`autobrowse accounts`): `pays` for a site behind a card,
   * `default` otherwise. A step can say its own.
   */
  purpose?: string;
  /**
   * No account behind it: a browser leg runs signed out in the site's own
   * profile (a Google search), never as the policy's account. A caller can
   * still name one.
   */
  signedOut?: true;
  /**
   * A site whose token serves a route when this site's token lacks the grants it needs and that
   * site's covers them: LinkedIn lets Community Management be the only product on its app, so
   * Page calls take `linkedin-pages`'s token. Neither covers: the browser leg.
   */
  borrows?: string;
  /**
   * The account was made through this provider's button and lives in its
   * profile (where explore and `login` sign it in): the policy's account at
   * that provider, and the browser leg runs in that account's profile.
   * Perplexity's session dies with a profile of its own.
   */
  via?: IdentityProvider;
  /** A cheap who-am-I read on the API leg (a concrete GET path): `site check` calls it to prove the token works. */
  probe?: { path: string; input?: Record<string, unknown> };
  /**
   * What the site's routes wait on, by id (wren's review id where one exists, `app-reviews.ts`).
   * A cleared blocker is deleted: the test then names each route that still points at it.
   */
  blockers?: Readonly<Record<string, Blocker>>;
  /** Most a route's `meter` may use per account per day, by bucket (`{ profile: 80, search: 25 }`). */
  caps?: Record<string, number>;
  /**
   * One account's own caps over `caps`, by credential name (`linkedin`,
   * `linkedin@research`): a person's own profile reads less than a work one.
   */
  accountCaps?: Record<string, Record<string, number>>;
  /**
   * Buckets whose cap is per key of a key ring (`{ exa: "EXA" }`): the day's cap
   * is `caps[bucket]` times the ring's live keys, so each key's credit gets used.
   */
  capsPerKey?: Record<string, string>;
  /** Spacing between one account's browser-leg calls, so its reads look like a person's. */
  pace?: Pace;
  /**
   * Tries allowed over each cap for calls that reached the site and failed, as a fraction of
   * the cap; default `RETRY_BUFFER` (a quarter for acts, half for reads).
   */
  retryBuffer?: number;
}

export class SiteError extends Error {
  readonly status: number;
  /** Seconds until the call can succeed (a 429 over a daily cap). */
  readonly retryAfter?: number;
  /** What the caller does next; a 429 is `rate_limited` unless said otherwise. */
  readonly code?: AccessCode;
  constructor(status: number, message: string, retryAfter?: number, code?: AccessCode) {
    super(message);
    this.name = "SiteError";
    this.status = status;
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
    const c = code ?? (status === 429 ? "rate_limited" : undefined);
    if (c) this.code = c;
  }
}

/** Define a route with its input type inferred from the schema. */
/**
 * Typed where it is written (`request`, `api`, `response` agree on I and O), erased for the
 * site's mixed list: `api` takes I, so a list of routes of many I has no common type but this.
 */
export function route<I, O>(r: SiteRoute<I, O>): SiteRoute<never, unknown> {
  return r as unknown as SiteRoute<never, unknown>;
}

/** A site's origin as a string: the operator's env fills an `{ env }` one, or its name stands in. */
export const originOf = (
  s: Pick<SiteApi, "origin">,
  env: (name: string) => string | undefined,
): string => (typeof s.origin === "string" ? s.origin : (env(s.origin.env) ?? `<${s.origin.env}>`));
