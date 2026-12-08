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
const SIGNAL_CODES = { SIGTERM: 143, SIGINT: 130, SIGHUP: 129 } as const;

type Closable = Browser | BrowserContext;
const open = new Set<Closable>();
let installed = false;
let exiting: Promise<never> | null = null;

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
  exiting ??= closeAll().then(() => process.exit(code));
  return exiting;
}

async function closeAll(): Promise<void> {
  const closes = [...open].map((b) => b.close().catch(() => undefined));
  await Promise.race([
    Promise.all(closes),
    new Promise((r) => setTimeout(r, CLOSE_CAP_MS).unref()),
  ]);
}
