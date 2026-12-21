/**
 * The flow registry (github.com/WilliamJin123/autobrowse-flows, private): `workflows add`
 * copies one flow in; the weekly probe re-proves flows with a `.plan.json`.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { type ProbeRow, workflowProbeRow } from "../runs/probes.js";
import type { Proof } from "./proof.js";
import { PACKAGE } from "./roots.js";

const run = promisify(execFile);

export const REGISTRY = "WilliamJin123/autobrowse-flows";
/** Private since 11-10: files come through the contents API with a GitHub token. */
export const REGISTRY_API = `https://api.github.com/repos/${REGISTRY}/contents`;

/** GH_TOKEN, GITHUB_TOKEN, else `gh auth token`; null: no sign-in. */
export async function githubToken(exec: Sh = sh): Promise<string | null> {
  const set = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (set) return set;
  return (await exec("gh", ["auth", "token"]).catch(() => "")).trim() || null;
}

/** One registry entry in `index.json`. */
export interface RegistryEntry {
  name: string;
  site: string;
  description: string;
  files: string[];
  at: string;
}

/** In a flow's folder: it came from the registry. `.plan.json` in any flow's folder opts it into the weekly re-proof. */
export const REGISTRY_MARK = ".registry";
export const REPROOF_PLAN = ".plan.json";

export const FLOW_NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const FILE = /^[A-Za-z0-9_-]+\.(ts|json)$/;

type Sh = (cmd: string, args: string[], cwd?: string) => Promise<string>;
const sh: Sh = async (cmd, args, cwd) =>
  (await run(cmd, args, { ...(cwd ? { cwd } : {}), maxBuffer: 16 * 1024 * 1024 })).stdout;

/**
 * `autobrowse workflows add <name>`: copy one flow from the registry into this
 * install's workflows folder, the library import set for where it lands.
 */
export async function addFlow(
  name: string,
  o: { root: string; lib: string; force?: boolean; fetch?: typeof fetch; token?: string | null },
): Promise<string[]> {
  if (!FLOW_NAME.test(name)) throw new Error(`not a flow name: ${name}`);
  const f = o.fetch ?? fetch;
  const token = o.token !== undefined ? o.token : await githubToken();
  if (!token)
    throw new Error(
      `the registry ${REGISTRY} is private; sign in with \`gh auth login\` (or set GH_TOKEN)`,
    );
  const get = async (path: string) => {
    const rsp = await f(`${REGISTRY_API}/${path}?ref=main`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github.raw+json" },
    });
    if (rsp.status === 404 && path === "index.json")
      throw new Error(`registry ${REGISTRY}: not found; this GitHub sign-in has no access to it`);
    if (!rsp.ok) throw new Error(`registry ${path}: ${rsp.status}`);
    return rsp.text();
  };
  const index = JSON.parse(await get("index.json")) as { flows: RegistryEntry[] };
  const entry = index.flows.find((e) => e.name === name);
  if (!entry)
    throw new Error(
      `no flow ${name} in the registry; there are: ${index.flows.map((e) => e.name).join(", ") || "none yet"}`,
    );
  const dir = join(o.root, name);
  if (!o.force && existsSync(dir)) throw new Error(`${dir} exists; pass --force to replace it`);
  const files: Record<string, string> = {};
  for (const file of entry.files) {
    if (!FILE.test(file)) throw new Error(`registry file name: ${file}`);
    const body = await get(`flows/${name}/${file}`);
    files[file] = file.endsWith(".ts") ? body.replaceAll(`"${PACKAGE}"`, `"${o.lib}"`) : body;
  }
  rmSync(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const [file, body] of Object.entries(files)) await writeFile(join(dir, file), body);
  await writeFile(
    join(dir, REGISTRY_MARK),
    `${JSON.stringify({ from: REGISTRY, at: entry.at })}\n`,
  );
  return Object.keys(files);
}

/**
 * The probe's re-proof (`runs/probes.ts`): every flow here with a `.plan.json` runs its proof
 * (gates declined). A registry flow that fails opens one issue there, or leaves the open one.
 */
export async function reproofPlanned(
  root: string,
  prove: (name: string, plan: Record<string, unknown>) => Promise<Proof>,
  exec: Sh = sh,
): Promise<ProbeRow[]> {
  const { readdirSync } = await import("node:fs");
  const rows: ProbeRow[] = [];
  if (!existsSync(root)) return rows;
  for (const name of readdirSync(root).sort()) {
    const dir = join(root, name);
    if (!existsSync(join(dir, REPROOF_PLAN))) continue;
    const plan = JSON.parse(readFileSync(join(dir, REPROOF_PLAN), "utf8")) as Record<
      string,
      unknown
    >;
    const t = Date.now();
    const proof = await prove(name, plan).catch((err: unknown) =>
      err instanceof Error ? err : new Error(String(err)),
    );
    const row = workflowProbeRow(name, proof, Date.now() - t);
    rows.push(row);
    if (row.state === "ready" || !existsSync(join(dir, REGISTRY_MARK))) continue;
    const title = `broken: ${name}`;
    const open = await exec("gh", [
      "issue",
      "list",
      "--repo",
      REGISTRY,
      "--state",
      "open",
      "--search",
      `"${title}" in:title`,
      "--json",
      "number",
    ]);
    if ((JSON.parse(open || "[]") as unknown[]).length) continue;
    await exec("gh", [
      "issue",
      "create",
      "--repo",
      REGISTRY,
      "--title",
      title,
      "--body",
      `The re-proof did not pass (${row.state}).`,
    ]);
  }
  return rows;
}
