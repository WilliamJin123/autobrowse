/**
 * Trust a CI workflow to publish a package over OIDC: no token in CI at
 * all. npm keeps this behind real 2FA (a bypass token may not change the
 * account), so it is a page, unlocked with our security key.
 *
 * Mapped live 2026-09-22 at /package/<name>/access (tab "Settings"):
 *   button "Add Trusted Publisher connection for GitHub Actions"
 *   textbox "Label" (optional), "Organization or user*", "Repository*",
 *     "Workflow filename*" (file name only), "Environment name"
 *   checkbox "Allow npm publish"   off = `npm stage publish` only
 *   button "Set up new trusted publisher connection"
 * Provider, owner, repository and workflow cannot be changed afterwards.
 * 2026-10-29: the add button reads "Add trusted publisher connection"; a made connection lists
 * "Permissions: npm publish npm stage publish" (stage only without publish) and its "Edit" opens
 * the same form, fixed fields disabled, saved by "Save changes to trusted publisher connection".
 */
import { unlockWithPasskey } from "../../auth/recovery.js";
import { already } from "../attempt.js";
import { defineFlow } from "../flow.js";

export interface TrustedPublisherInput {
  package: string;
  /** GitHub org or user. */
  owner: string;
  repo: string;
  /** File name under .github/workflows/, e.g. release.yml. */
  workflow: string;
  environment?: string;
  /** Let the workflow `npm publish` directly (true, the default) or only stage (false). */
  allowPublish?: boolean;
  /** `owner/repo` of an old connection (the repo moved): deleted once the new one is in place. */
  replaces?: string;
}

export interface TrustedPublisherResult {
  package: string;
  /** `owner/repo:workflow`, as the connection reads. */
  trusted: string;
  /** True when the connection was already there. */
  existed: boolean;
  /** Whether it may `npm publish`, as the settings list it after the run. */
  publishes: boolean;
}

const USE_KEY = { role: "button", name: "Use security key" } as const;

/** The Trusted Publisher panel only: the sidebar's repository link also reads owner/repo. */
const panel = (text: string): string => {
  // the intro line, not the heading: a "Trusted Publisher connection … deleted" banner reads the same
  const from = text.indexOf("Establish a trust between your package");
  if (from < 0) return "";
  const ends = ["Add trusted publisher", "Package access"].map((e) => text.indexOf(e, from));
  const to = Math.min(...ends.filter((e) => e >= 0));
  return text.slice(from, Number.isFinite(to) ? to : undefined);
};
/** The `owner/repo` of each connection the panel lists, in the order of their buttons. */
export const connections = (text: string): string[] =>
  [...panel(text).matchAll(/([\w.-]+\/[\w.-]+)\s+[\w.-]+\.ya?ml\b/g)].map((m) => m[1] as string);
/** The delete answers with a second passkey prompt, then this banner. */
const deleted = (text: string): boolean =>
  /trusted publisher connection successfully deleted/i.test(text);
/** The panel lists a connection by its repository and workflow file. */
const listed = (text: string, i: TrustedPublisherInput): boolean =>
  panel(text).includes(`${i.owner}/${i.repo}`) && panel(text).includes(i.workflow);
/** "npm stage publish" alone is stage only. */
const publishes = (text: string): boolean => /permissions:[^\n]*\bnpm publish/i.test(panel(text));
/** 12-02: npm can expire a connection ("Status: Expired … Delete it and create a new one"); CI then gets E404. */
const expired = (text: string): boolean => /status:\s*expired/i.test(panel(text));
const DELETE = { role: "button", name: "Delete OIDC trusted publisher connection" } as const;
const ALLOW = { role: "checkbox", name: "Allow npm publish" } as const;

export const npmTrustedPublisher = defineFlow<TrustedPublisherInput, TrustedPublisherResult>({
  site: "npm",
  name: "trusted-publisher",
  strategies: ["ui"],
  async run(fp, input) {
    if (input.replaces === `${input.owner}/${input.repo}`)
      return fp.human(`${input.replaces} is the new connection too: nothing to replace`);
    const done = await connect();
    if (input.replaces) await drop(input.replaces);
    return done;

    async function connect(): Promise<TrustedPublisherResult> {
      const trusted = `${input.owner}/${input.repo}:${input.workflow}`;
      // A scoped name keeps its `@` and `/`: npm's site does not route them encoded.
      const url = `https://www.npmjs.com/package/${encodeURI(input.package)}/access`;
      await fp.open(url);
      const add = { role: "button", name: "/^add trusted publisher/i" };
      await unlockWithPasskey(fp, USE_KEY, add);
      const want = input.allowPublish ?? true;
      if (!(await fp.has(add, 8_000)))
        return fp.human(
          (await fp.has(USE_KEY, 500))
            ? `npm still asks for the security key on ${input.package}: our passkey did not pass`
            : `${input.package} settings show no trusted publisher form`,
        );
      let shown = await fp.text();
      if (listed(shown, input) && expired(shown)) {
        if (connections(shown).length !== 1)
          return fp.human(
            `${input.package} lists several trusted publishers: replace ${trusted} by hand`,
          );
        shown = await remove(
          0,
          "delete the expired connection (npm: delete it and create a new one)",
        );
      }
      if (listed(shown, input)) {
        if (publishes(shown) === want)
          return already({ package: input.package, trusted, existed: true, publishes: want });
        // one connection per package here: a second Edit would be ambiguous
        if ((await fp.page.getByRole("button", { name: "Edit", exact: true }).count()) !== 1)
          return fp.human(
            `${input.package} lists several trusted publishers: edit ${trusted} by hand`,
          );
        await fp.act(
          { kind: "click" },
          { role: "button", name: "Edit" },
          { goal: "edit the connection" },
        );
        await setAllow(want);
        await fp.act(
          { kind: "click" },
          { role: "button", name: "Save changes to trusted publisher connection" },
          { goal: want ? "save: it may publish" : "save: stage only" },
        );
        return settle(true);
      }
      // with no connection left (a delete), npm opens the form itself
      if (!(await fp.has({ role: "textbox", name: "Repository*" }, 1_000)))
        await fp.act({ kind: "click" }, add, { goal: "trust a GitHub Actions workflow" });
      const box = (name: string) => ({ role: "textbox", name });
      await fp.act({ kind: "fill", value: input.owner }, box("Organization or user*"), {
        goal: "the GitHub owner",
      });
      await fp.act({ kind: "fill", value: input.repo }, box("Repository*"), { goal: "the repo" });
      await fp.act({ kind: "fill", value: input.workflow }, box("Workflow filename*"), {
        goal: "the workflow file",
      });
      if (input.environment)
        await fp.act({ kind: "fill", value: input.environment }, box("Environment name"), {
          goal: "the GitHub environment",
        });
      await setAllow(want);
      await fp.act(
        { kind: "click" },
        { role: "button", name: "Set up new trusted publisher connection" },
        { goal: "create the connection (fixed once made)", irreversible: true },
      );
      return settle(false);

      // the box to what was asked, whatever its default: a click only toggles
      async function setAllow(on: boolean) {
        if ((await fp.page.getByRole("checkbox", { name: ALLOW.name }).isChecked()) !== on)
          await fp.act({ kind: "click" }, ALLOW, {
            goal: on ? "let it publish, not only stage" : "stage only",
          });
      }

      async function settle(existed: boolean): Promise<TrustedPublisherResult> {
        await unlockWithPasskey(fp, USE_KEY);
        for (let i = 0; i < 10; i++) {
          await fp.wait(1_500);
          const text = await fp.text();
          if (
            listed(text, input) &&
            !(await fp.has({ role: "textbox", name: "Repository*" }, 500))
          ) {
            if (publishes(text) !== want)
              return fp.human(`${trusted} on ${input.package} saved, but publish reads ${!want}`);
            return { package: input.package, trusted, existed, publishes: want };
          }
        }
        return fp.human(`the ${trusted} connection did not show on ${input.package}'s settings`);
      }
    }

    /** Delete the old address's connection. None listed: done before. */
    async function drop(old: string): Promise<void> {
      const at = connections(await fp.text()).indexOf(old);
      if (at < 0) return;
      const left = connections(await remove(at, `delete the old connection of ${old}`));
      if (left.includes(old) || !left.includes(`${input.owner}/${input.repo}`))
        fp.human(
          `${input.package} now lists ${left.join(", ") || "no connection"}: check it by hand`,
        );
    }

    /** Delete the connection at `nth` in the list, through npm's second passkey prompt; the page's text after. */
    async function remove(nth: number, goal: string): Promise<string> {
      let shown = await fp.text();
      const buttons = await fp.page.getByRole("button", { name: DELETE.name }).count();
      if (buttons !== connections(shown).length)
        return fp.human(`${input.package}: ${buttons} delete buttons do not match its connections`);
      await fp.act({ kind: "click" }, { ...DELETE, nth }, { goal, irreversible: true });
      for (let i = 0; i < 10 && !deleted(shown); i++) {
        if (await fp.has(USE_KEY, 500)) await unlockWithPasskey(fp, USE_KEY);
        await fp.wait(1_500);
        shown = await fp.text();
      }
      if (!deleted(shown))
        return fp.human(
          // Past its limit npm shows no error: the key page stays on "Verifying...".
          /too many requests|\b429\b|verifying\.\.\./i.test(shown)
            ? `npm holds back changes to ${input.package}'s settings (its rate limit, most likely): wait some hours, then run again`
            : `a connection on ${input.package} did not delete`,
        );
      return shown;
    }
  },
});
