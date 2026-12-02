/**
 * One CDP session per page, never detached. Chrome runs every domain's `Disable()` when a
 * page-level session detaches, and the WebAuthn one turns off the page's virtual authenticator
 * for all sessions: the stored passkeys vanish mid-run (WA-1525). Browser-level and
 * out-of-process-frame sessions detach safely. Guard: scripts/cdp-detach.grit.
 */
import type { CDPSession, Page } from "playwright";

const sessions = new WeakMap<Page, Promise<CDPSession>>();

/** The page's shared session for plain commands; listeners added here stay for the page's life. */
export function pageCdp(page: Page): Promise<CDPSession> {
  const had = sessions.get(page);
  if (had) return had;
  const made = page.context().newCDPSession(page);
  sessions.set(page, made);
  made.catch(() => {
    if (sessions.get(page) === made) sessions.delete(page);
  });
  return made;
}
