/**
 * A session's process, once its `done` has settled: the run is saved and the browser is closed.
 * A read it gave up on (the shared store's listing retries for most of a minute) must not keep
 * it: `autobrowse stop` waited 30 s for that and then killed it (WA-1893).
 */
export const LEAVE_MS = 1_000;

/** Exits after `ms` unless the process ends by itself first. */
export function leave(ms = LEAVE_MS, exit: () => void = () => process.exit()): void {
  setTimeout(exit, ms).unref();
}
