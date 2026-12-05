/** `via` → its kind; an account's `mail` list → sources; the default list for an address with none. */
import { accountEnv } from "../sites/account-env.js";
import type { MailSource, MailSpec, SourceContext, SourceKind } from "./source.js";
import { forward } from "./sources/forward.js";
import { gmailApi } from "./sources/gmail-api.js";
import { outlookWeb } from "./sources/outlook-web.js";

/** Every kind; a new one is a file in `sources/` and a line here. */
export const SOURCE_KINDS = [gmailApi, forward, outlookWeb] as const;

function kindOf(via: string): SourceKind<object> {
  const kind = SOURCE_KINDS.find((k) => k.via === via);
  if (!kind)
    throw new Error(
      `unknown mail source "${via}": known ${SOURCE_KINDS.map((k) => k.via).join(", ")}`,
    );
  // each kind parses its own options before `make`
  return kind as unknown as SourceKind<object>;
}

/** A stored entry checked against its kind: an unknown `via` or a missing option throws. */
export function checkSpec(spec: MailSpec): MailSpec {
  const kind = kindOf(spec.via);
  const { via: _, ...rest } = spec;
  const got = kind.options.safeParse(rest);
  if (!got.success)
    throw new Error(`mail source ${spec.via}: ${got.error.issues[0]?.message ?? "bad options"}`);
  return { via: spec.via, ...got.data };
}

export function sourceOf(spec: MailSpec, ctx: SourceContext): MailSource {
  const { via, ...o } = checkSpec(spec);
  return kindOf(via).make(o, ctx);
}

/** `outlook-web:outlook@uw`, `forward:dump@gmail.com`, `gmail-api`: the CLI's short form. */
export function parseSpec(text: string): MailSpec {
  const t = text.trim();
  const i = t.indexOf(":");
  const via = i < 0 ? t : t.slice(0, i);
  const kind = kindOf(via);
  if (i < 0) return checkSpec({ via });
  if (!kind.arg) throw new Error(`mail source ${via} takes no value`);
  return checkSpec({ via, [kind.arg]: t.slice(i + 1) });
}

/** A spec's name in lists and miss reports, without reading anything. */
export function specName(spec: MailSpec): string {
  const kind = SOURCE_KINDS.find((k) => k.via === spec.via) as SourceKind<object> | undefined;
  const arg = kind?.arg ? spec[kind.arg] : undefined;
  return typeof arg === "string" ? `${spec.via}(${arg})` : spec.via;
}

export interface DefaultOptions {
  env: (name: string) => string | undefined;
  /** The Workspace the service account reads; null without one. */
  workspaceDomain: string | null;
}

/** `gmailOAuth.refreshToken` (sites/gmail.ts), named here so `./mail` loads no site code. */
export const GMAIL_TOKEN = "GMAIL_REFRESH_TOKEN";

/** The address has a Gmail reader of its own: a consented token, or the Workspace domain. */
export function ownGmail(address: string, o: DefaultOptions): boolean {
  if (o.env(accountEnv(GMAIL_TOKEN, address))) return true;
  const domain = address.split("@")[1]?.toLowerCase();
  return Boolean(o.workspaceDomain && domain === o.workspaceDomain.toLowerCase());
}

/** For an address with no `mail` list: its own Gmail when it has a reader, else nothing. */
export function defaultMail(address: string, o: DefaultOptions): MailSpec[] {
  return ownGmail(address, o) ? [{ via: gmailApi.via }] : [];
}

/** The address's list: its record's `mail` (`[]` is "nothing reads it"), else the default. */
export function mailSpecs(
  address: string,
  records: readonly { address: string; mail?: readonly MailSpec[] | undefined }[],
  o: DefaultOptions,
): MailSpec[] {
  const a = address.trim().toLowerCase();
  const own = records.find((r) => r.address.trim().toLowerCase() === a)?.mail;
  return own ? [...own] : defaultMail(a, o);
}

/** What to say when nothing reads `address`. */
export const noMail = (address: string): string =>
  `${address}: no mail source reads it. Connect its Gmail (autobrowse site setup gmail consent --account ${address}), or name its sources (autobrowse accounts add ${address} --mail forward:<inbox>,outlook-web:<profile>)`;
