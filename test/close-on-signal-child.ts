// close-on-signal.test.ts's job: a Chrome launched as autobrowse launches it, with a handler that exits on SIGTERM as `autobrowse task` does.
// argv: <profile dir> <"fixed" | "old">; "old" is the launch before WA-1635 (Playwright's handlers on, a plain exit)
import { chromium } from "playwright";
import {
  closeOnSignal,
  exitAfterBrowsers,
  PLAYWRIGHT_SIGNALS_OFF,
} from "../src/browser/close-on-signal.js";

const [dir = "", mode = "fixed"] = process.argv.slice(2);
if (mode === "old") {
  await chromium.launchPersistentContext(dir, { headless: true, channel: "chrome" });
  process.once("SIGTERM", () => process.exit(143));
} else {
  closeOnSignal(
    await chromium.launchPersistentContext(dir, {
      headless: true,
      channel: "chrome",
      ...PLAYWRIGHT_SIGNALS_OFF,
    }),
  );
  process.once("SIGTERM", () => void exitAfterBrowsers(143));
}
console.log("up");
setInterval(() => undefined, 1_000);
