/** Sending domains and their inboxes: `domain`, `redirect`, `domains`, `workspace inbox`, `warmup`. */
import { readFile } from "node:fs/promises";
import type { Command } from "commander";
import { cloudflare } from "../clients/cloudflare.js";
import { httpClient } from "../clients/http.js";
import { DEFAULT_TLDS, domainIdeas } from "../workflows/domain/ideas.js";
import type { PlanInput } from "../workflows/domain/index.js";
import { group } from "./cli-groups.js";
import { clientFor, patientFor } from "./client.js";
import type { Settings } from "./config.js";

export function registerDomainCommands(program: Command, settings: Settings): void {
  const api = clientFor(settings);
  const patient = patientFor(settings);

  program
    .command("domain <domain>")
    .description("Provision a domain end to end: buy, DNS, Workspace, inboxes, warmup")
    .requiredOption(
      "--inbox <local:Given:Family...>",
      "inbox as local:Given:Family (repeatable)",
      (v: string, all: string[]) => [...all, v],
      [],
    )
    .option("--signature-file <path>", "HTML signature for Gmail send-as")
    .option("--no-buy", "fail instead of buying when the domain is free")
    .option("--no-warmup", "skip warmup enrollment")
    .option(
      "--warmup-like <email>",
      "copy this Instantly inbox's warmup settings onto each new one",
    )
    .option("--photo-url <url>", "each inbox's profile picture (a GIF stays animated)")
    .option(
      "--redirect <url>",
      "then 301 the domain's site to this URL (runs sender-domain = domain + redirect)",
    )
    .option("--dry-run", "plan only; stop before the first irreversible step")
    .action(
      async (
        domain: string,
        o: {
          inbox: string[];
          redirect?: string;
          signatureFile?: string;
          buy: boolean;
          warmup: boolean;
          warmupLike?: string;
          photoUrl?: string;
          dryRun?: boolean;
        },
      ) => {
        const { parseInboxSpec } = await import("../workflows/domain/index.js");
        const plan: PlanInput = {
          domain,
          inboxes: o.inbox.map(parseInboxSpec),
          ...(o.signatureFile ? { signatureHtml: await readFile(o.signatureFile, "utf8") } : {}),
          buy: o.buy,
          warmup: o.warmup,
          ...(o.warmupLike ? { warmupLike: o.warmupLike } : {}),
          ...(o.photoUrl ? { photoUrl: o.photoUrl } : {}),
          dryRun: o.dryRun ?? false,
        };
        const flow = o.redirect ? "sender-domain" : "domain";
        const redirect = o.redirect ? { redirectTo: o.redirect } : {};
        await patient(api.run(flow, domain).run({ ...plan, ...redirect }));
        console.log(`started ${flow}/${domain}; watch: autobrowse status ${flow} ${domain}`);
      },
    );

  program
    .command("redirect <domain>")
    .description("301 every URL on a domain (already on Cloudflare) to the main site")
    .requiredOption("--to <url>", "where it lands")
    .action(async (domain: string, o: { to: string }) => {
      await patient(api.run("redirect", domain).run({ domain, redirectTo: o.to }));
      console.log(`started redirect/${domain}; watch: autobrowse status redirect ${domain}`);
    });

  group(group(program, "workspace"), "inbox")
    .command("add <address> <first> <last>")
    .description(
      "One Workspace inbox, ready (workflow workspace-inbox): user, password + authenticator stored, signature, photo, Gmail consent, accounts row",
    )
    .option("--consent <sites>", "sites to keep a consent token for, comma list", "gmail")
    .option("--for <purposes>", "its purposes in the accounts list, comma list", "sends")
    .option("--signature-file <path>", "HTML signature for Gmail send-as")
    .option("--photo-url <url>", "its profile picture (a GIF stays animated)")
    .option("--warmup", "enrol it in Instantly warmup")
    .option("--warmup-like <email>", "copy this Instantly inbox's warmup settings onto it")
    .option("--activity", "subscribe it to free newsletters and open their confirm links")
    .option("--dry-run", "plan only; stop before the first irreversible step")
    .action(
      async (
        address: string,
        first: string,
        last: string,
        o: {
          consent: string;
          for: string;
          signatureFile?: string;
          photoUrl?: string;
          warmup?: boolean;
          warmupLike?: string;
          activity?: boolean;
          dryRun?: boolean;
        },
      ) => {
        const list = (v: string) =>
          v
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        const key = address.toLowerCase();
        await patient(
          api.run("workspace-inbox", key).run({
            address: key,
            givenName: first,
            familyName: last,
            consents: list(o.consent),
            purposes: list(o.for),
            ...(o.signatureFile ? { signatureHtml: await readFile(o.signatureFile, "utf8") } : {}),
            ...(o.photoUrl ? { photoUrl: o.photoUrl } : {}),
            warmup: o.warmup ?? false,
            ...(o.warmupLike ? { warmupLike: o.warmupLike } : {}),
            activity: o.activity ?? false,
            dryRun: o.dryRun ?? false,
          }),
        );
        console.log(
          `started workspace-inbox/${key}; watch: autobrowse status workspace-inbox ${key}`,
        );
      },
    );

  program
    .command("domains <words...>")
    .description(
      "Sending-domain ideas: the brand's spellings × extensions, with Cloudflare's price; buy one with `domain <name>`",
    )
    .option("--tld <list>", "extensions, comma list", DEFAULT_TLDS.join(","))
    .option("--max <usd>", "hide free ones that cost more than this a year")
    .option("--all", "also list the ones someone else holds or Cloudflare cannot sell")
    .option("--digits", "also one letter swapped for a look-alike digit (wrenautomati0n)")
    .action(
      async (
        words: string[],
        o: { tld: string; max?: string; all?: boolean; digits?: boolean },
      ) => {
        if (!settings.cloudflareApiToken || !settings.cloudflareAccountId)
          throw new Error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID: autobrowse env pull");
        const cf = cloudflare({
          apiToken: settings.cloudflareApiToken,
          accountId: settings.cloudflareAccountId,
          http: httpClient(),
        });
        const max = o.max ? Number(o.max) : Number.POSITIVE_INFINITY;
        const quotes = await cf.check(
          domainIdeas(words, o.tld.split(","), { digits: o.digits === true }),
        );
        for (const q of quotes) {
          if (q.registrable) {
            if (Number(q.price) <= max)
              console.log(
                `free   $${q.price?.padEnd(6)} renews $${q.renewal?.padEnd(6)} ${q.name}`,
              );
          } else if (q.reason === "domain_unavailable" && (await cf.registered(q.name)))
            console.log(`ours                               ${q.name}`);
          else if (o.all) console.log(`${(q.reason ?? "no").padEnd(34)} ${q.name}`);
        }
      },
    );

  group(group(program, "workspace"), "inbox")
    .command("name <address> <first> <last>")
    .description(
      "The name mail shows beside a Workspace inbox (users cannot change it themselves): set through the admin API",
    )
    .action(async (address: string, first: string, last: string) => {
      const { googleAdminFor } = await import("./services.js");
      const { SCOPES } = await import("../google/auth.js");
      // Only the user scope: a name needs nothing more.
      await googleAdminFor(settings, undefined, [SCOPES.directoryUser]).setName(
        address.toLowerCase(),
        first,
        last,
      );
      console.log(`${address}: name is now ${first} ${last} (mail shows it within minutes)`);
    });

  group(group(program, "workspace"), "inbox")
    .command("photo <address> <file>")
    .description(
      "A Workspace inbox's picture through the admin API, no sign-in (PNG or JPEG, still); `all` = every active user; `google photo` keeps a GIF animated but signs in",
    )
    .action(async (address: string, file: string) => {
      const { readFile } = await import("node:fs/promises");
      const { googleAdminFor } = await import("./services.js");
      const { SCOPES } = await import("../google/auth.js");
      const mimeType = /\.jpe?g$/i.test(file) ? "image/jpeg" : "image/png";
      const admin = googleAdminFor(settings, undefined, [SCOPES.directoryUser]);
      const image = await readFile(file);
      const to =
        address === "all"
          ? (await admin.listUsers()).filter((u) => !u.suspended).map((u) => u.primaryEmail)
          : [address];
      for (const a of to) {
        await admin.setPhoto(a.toLowerCase(), image, mimeType);
        console.log(`${a}: picture set (Gmail shows it within a day)`);
      }
    });

  group(program, "warmup")
    .command("copy <like> [emails...]")
    .description(
      "Instantly: copy one inbox's warmup and sending settings onto others (every other inbox when none named)",
    )
    .option("--dry-run", "say what differs, change nothing")
    .action(async (like: string, emails: string[], o: { dryRun?: boolean }) => {
      const { instantlyFor } = await import("./services.js");
      const ins = await instantlyFor(settings);
      if (!ins) throw new Error("no INSTANTLY_API_KEY in the environment or the env store");
      const want = await ins.settings(like);
      if (!want.warmup) throw new Error(`Instantly has no warmup settings on ${like}`);
      const targets =
        emails.length > 0
          ? emails
          : (await ins.accounts()).map((a) => a.email).filter((e) => e !== like);
      for (const email of targets) {
        const have = await ins.settings(email);
        const differs = Object.keys(want).filter(
          (k) =>
            JSON.stringify(have[k as keyof typeof have]) !==
            JSON.stringify(want[k as keyof typeof want]),
        );
        if (differs.length === 0) {
          console.log(`${email}: already alike`);
          continue;
        }
        if (!o.dryRun) await ins.setSettings(email, want);
        console.log(`${email}: ${o.dryRun ? "differs in" : "set"} ${differs.join(", ")}`);
      }
    });
}
