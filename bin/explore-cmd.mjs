#!/usr/bin/env node
/**
 * `autobrowse cmd <json> [--port N]` with node builtins only: the explore wire
 * (token file, loopback POST) and nothing else. Same answer as the CLI's `cmd`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";

/** Must match `tokenFileFor` in src/explore/journal.ts (test/explore-cmd.test.ts). */
export const tokenFileFor = (port) => join(tmpdir(), "autobrowse", `explore-${port}.token`);

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
};

/**
 * No --port: the caller's one open session; `site`: the one of them on that site
 * (`minePort` in src/explore/stop.ts).
 */
export function minePort(
  me = process.env.CLAUDE_CODE_SESSION_ID,
  dir = join(tmpdir(), "autobrowse"),
  isAlive = alive,
  site = undefined,
) {
  const open = [];
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    if (!/^explore-\d+\.json$/.test(name)) continue;
    try {
      const info = JSON.parse(readFileSync(join(dir, name), "utf8"));
      if (isAlive(info.pid) && (!me || info.session === me) && (!site || info.site === site))
        open.push(info);
    } catch {
      // half-written or gone
    }
  }
  if (open.length === 1) return open[0].port;
  if (open.length === 0)
    throw new Error(
      `no explore session of yours is open${site ? ` on "${site}"` : ""}: start one, or name its port (--port N)`,
    );
  open.sort((a, b) => a.port - b.port);
  throw new Error(
    `${open.length} sessions open: name one\n${open.map((s) => `  --port ${s.port}   # ${s.site}`).join("\n")}`,
  );
}

/** What was typed, as a command: JSON, or a bare name for one with no keys (`cmd snapshot`). */
export function parseCmd(text) {
  if (/^\s*[a-zA-Z_]+\s*$/.test(text)) return { cmd: text.trim() };
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(
      `not JSON (${err instanceof Error ? err.message : err}). One object in single quotes: autobrowse cmd '{"cmd":"snapshot"}'`,
    );
  }
}

/** A POST that waits for its answer: fetch gives up at 300 s, under a held gate or Pause. */
function longPost(url, headers, body) {
  return new Promise((done, fail) => {
    const signal = AbortSignal.timeout(15 * 60_000);
    request(url, { method: "POST", headers, signal, agent: false }, (res) => {
      const ok = res.statusCode < 300;
      text(res).then((got) => done({ ok, body: got }), fail);
    })
      .on("error", fail)
      .end(body);
  });
}

export async function postCmd(port, body) {
  const tokenFile = tokenFileFor(port);
  if (!existsSync(tokenFile))
    throw new Error(`no explore session on ${port}: autobrowse explore <site> --background`);
  try {
    return await longPost(
      `http://127.0.0.1:${port}/?wait=1`,
      {
        authorization: `Bearer ${readFileSync(tokenFile, "utf8").trim()}`,
        // the run names the Claude Code session that drove it
        "x-claude-session": process.env.CLAUDE_CODE_SESSION_ID ?? "",
      },
      JSON.stringify(body),
    );
  } catch (err) {
    // No answer: an act may have run. The same id again gets its answer, never a second act.
    return {
      ok: false,
      body: JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
        outcome: "unknown",
        hint: body?.id
          ? "send the same command with the same id: it answers what happened, it does not act again"
          : 'look before you act again; give each act an "id" so a resend is safe',
      }),
    };
  }
}

async function main(args) {
  const argv = args.flatMap((a) => (a.startsWith("--port=") ? ["--port", a.slice(7)] : [a]));
  // `--mine`: print the caller's one session's port (cmd.sh with no port)
  if (argv[0] === "--mine") {
    try {
      console.log(minePort());
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
    return;
  }
  const at = argv.indexOf("--port");
  const json = at < 0 ? argv[0] : argv.filter((_, i) => i !== at && i !== at + 1)[0];
  if (!json) {
    console.error("usage: autobrowse cmd '<json>' [--port N|site]");
    process.exit(2);
  }
  let port;
  try {
    // in a task: its session (`autobrowse task` sets it)
    const task = process.env.AUTOBROWSE_TASK_PORT;
    const named = at >= 0 ? (argv[at + 1] ?? "") : (task ?? "");
    port = /^\d+$/.test(named)
      ? Number(named)
      : minePort(undefined, undefined, undefined, named || undefined);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  try {
    const res = await postCmd(port, parseCmd(json));
    console.log(res.body);
    if (!res.ok) process.exitCode = 1;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  await main(process.argv.slice(2));
