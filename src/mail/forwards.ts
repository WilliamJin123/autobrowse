/** The retired `MAIL_FORWARDS` setting (pre-v2). No imports: boot reads `FORWARDS_SETTING`; `migrate.ts` the rest. */
import { existsSync, readFileSync } from "node:fs";

/** The retired setting's field and env names: boot skips them (settings-file `RETIRED`). */
export const FORWARDS_SETTING = "mailForwards";
export const FORWARDS_ENV = "MAIL_FORWARDS";

/** `a@x.com=b@gmail.com;*=dump@gmail.com` (`,` also splits); addresses lowercased. */
export function parseForwards(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of (raw ?? "").split(/[;,]/)) {
    const [from, to] = pair.split("=").map((s) => s.trim().toLowerCase());
    if (!from || !to) continue;
    if (!to.includes("@") || (from !== "*" && !from.includes("@")))
      throw new Error(`${FORWARDS_ENV}: "${pair.trim()}" is not <address>=<inbox>`);
    out.set(from, to);
  }
  return out;
}

/** The old forwards as set: the env first, else `settings.json`'s raw value. */
export function legacyForwards(env: NodeJS.ProcessEnv, settingsFile: string): string {
  const set = env[FORWARDS_ENV];
  if (set) return set;
  if (!existsSync(settingsFile)) return "";
  const raw = JSON.parse(readFileSync(settingsFile, "utf8")) as Record<string, unknown>;
  const v = raw[FORWARDS_SETTING];
  return typeof v === "string" ? v : "";
}
