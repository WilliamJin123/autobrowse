/** A lock between processes on one small file: read, change and write it with no other writer in between. */
import { mkdirSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";

/** A lock dir older than this belongs to a writer that died mid-change. */
const STALE_MS = 5_000;
const WAIT_MS = 6_000;
const NAP = new Int32Array(new SharedArrayBuffer(4));

/** Another process held the lock for all of the wait; `fn` did not run. */
export class LockBusy extends Error {
  constructor(file: string) {
    super(`${file}: still locked after ${WAIT_MS / 1000} s`);
    this.name = "LockBusy";
  }
}

/**
 * `fn` under `<file>.lock`. Past the wait it throws `LockBusy`, or with `busy: "run"` runs `fn`
 * anyway (a lost change beats a stuck caller). `fn` is synchronous and short: the wait blocks.
 */
export function withLock<T>(file: string, fn: () => T, busy: "throw" | "run" = "throw"): T {
  const lock = `${file}.lock`;
  const until = Date.now() + WAIT_MS;
  let held = false;
  while (!held && Date.now() < until) {
    try {
      mkdirSync(lock);
      held = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      else if (code !== "EEXIST") throw err;
      else {
        try {
          if (Date.now() - statSync(lock).mtimeMs > STALE_MS) rmSync(lock, { recursive: true });
        } catch {
          // gone already
        }
        Atomics.wait(NAP, 0, 0, 3);
      }
    }
  }
  if (!held && busy === "throw") throw new LockBusy(file);
  try {
    return fn();
  } finally {
    if (held) rmSync(lock, { recursive: true, force: true });
  }
}
