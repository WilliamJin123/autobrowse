/**
 * A signal closes every browser this process opened, then exits (WA-1635).
 * Playwright's own handlers are off: its SIGTERM handler starts a close, and any second close
 * (ours, or its exit hook on `process.exit`) SIGKILLs Chrome. A killed Chrome leaves its
 * code_sign_clone copy of the app; a closed one removes it (measured 12-08).
 */
import type { Browser, BrowserContext } from "playwright";

/** Spread into every Playwright launch. */
export const PLAYWRIGHT_SIGNALS_OFF = {
  handleSIGINT: false,
  handleSIGTERM: false,
  handleSIGHUP: false,
} as const;

/** Inside wren's 10 s kill grace (5 s at a host-agent restart); Chrome closes in about 0.1 s. */
const CLOSE_CAP_MS = 4_000;
/** Runs in flight get this long to end first (`beforeClose`): with a normal close, inside both graces. */
const DRAIN_CAP_MS = 4_000;
const SIGNAL_CODES = { SIGTERM: 143, SIGINT: 130, SIGHUP: 129 } as const;

type Closable = Browser | BrowserContext;
const open = new Set<Closable>();
let installed = false;
let exiting: Promise<never> | null = null;
let drain: (() => Promise<unknown>) | null = null;

/** What an exit waits for (capped) before it closes the browsers: the worker's runs, which still drive them. */
export function beforeClose(fn: () => Promise<unknown>): void {
  drain = fn;
}

/** Track `b` until it closes; the first one arms the signal handlers. */
export function closeOnSignal<T extends Closable>(b: T): T {
  open.add(b);
  const gone = () => open.delete(b);
  if ("contexts" in b) b.once("disconnected", gone);
  else b.once("close", gone);
  if (!installed) {
    installed = true;
    for (const [sig, code] of Object.entries(SIGNAL_CODES))
      process.on(sig, () => void exitAfterBrowsers(code));
  }
  return b;
}

/** Close every tracked browser (capped), then `process.exit`. Every caller shares the first one's exit. */
export function exitAfterBrowsers(code: number): Promise<never> {
  exiting ??= within(DRAIN_CAP_MS, drain?.())
    .then(closeAll)
    .then(() => process.exit(code));
  return exiting;
}

async function within(ms: number, p: Promise<unknown> | undefined): Promise<void> {
  if (p) await Promise.race([p.catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);
}

async function closeAll(): Promise<void> {
  const closes = [...open].map((b) => b.close().catch(() => undefined));
  await within(CLOSE_CAP_MS, Promise.all(closes));
}
