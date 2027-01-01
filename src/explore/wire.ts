/** The loopback protocol both session servers speak (explore, the desktop session): ids, resends. */
import { mkdirSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname } from "node:path";
import { text } from "node:stream/consumers";
import { releasePort } from "../app/ports.js";

/** A POST that waits `ms` for its answer: fetch gives up at 300 s, under a held gate or Pause. */
export function longPost(
  url: string,
  headers: Record<string, string>,
  body: string,
  ms: number,
): Promise<{ ok: boolean; body: string }> {
  return new Promise((done, fail) => {
    const signal = AbortSignal.timeout(ms);
    request(url, { method: "POST", headers, signal, agent: false }, (res) => {
      const ok = (res.statusCode ?? 500) < 300;
      text(res).then((got) => done({ ok, body: got }), fail);
    })
      .on("error", fail)
      .end(body);
  });
}

/** Serves on `port` (0: the OS picks) and keeps the token in its file; the port it got. */
export async function listenLocal(
  server: Server,
  port: number,
  token: string,
  tokenFile: string | undefined,
): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject); // a taken port fails the start, never hangs
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const got = (server.address() as AddressInfo).port;
  if (tokenFile) {
    mkdirSync(dirname(tokenFile), { recursive: true, mode: 0o700 });
    writeFileSync(tokenFile, token, { mode: 0o600 });
    releasePort(got, dirname(tokenFile)); // listening now: the OS holds the port
  }
  return got;
}

/** Answers kept by command id for resends. */
export const SENT_KEEP = 500;

/** The caller's id for a command (U6), taken off before the schema reads it. */
export function commandId(raw: Record<string, unknown>): string | null {
  const id = raw.id;
  // A number is the command's own field (`network` row id), not the caller's id.
  if (id === undefined || typeof id === "number") return null;
  delete raw.id;
  if (typeof id !== "string" || !/^[\w.:-]{1,80}$/.test(id))
    throw new Error("id: 1-80 letters, digits or . : _ -");
  return id;
}

/**
 * A one-time act's marks (designs/2026-12-10-task-resume.md R3), taken off before the schema
 * reads them: `once` keeps the act in the send journal; `resend` acts again after a check.
 */
export function onceOf(raw: Record<string, unknown>): { once: boolean; resend: boolean } {
  const got = { once: raw.once === true, resend: raw.resend === true };
  delete raw.once;
  delete raw.resend;
  return got;
}

/** The first answer, marked as a resend's. */
export function withRepeat(body: string): string {
  try {
    const v = JSON.parse(body) as unknown;
    if (v && typeof v === "object" && !Array.isArray(v))
      return JSON.stringify({ ...v, repeat: true });
  } catch {}
  return body;
}
