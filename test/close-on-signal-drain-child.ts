// close-on-signal.test.ts's job: a browser (a fake) and work in flight when SIGTERM comes, as in the worker.
// argv: <ms the work takes>
import { beforeClose, closeOnSignal, exitAfterBrowsers } from "../src/browser/close-on-signal.js";

const ms = Number(process.argv[2]);
// before any launch, as the worker does: its exit code stands
process.on("SIGTERM", () => void exitAfterBrowsers(0));
closeOnSignal({ once: () => undefined, close: async () => console.log("closed") } as never);
beforeClose(async () => {
  await new Promise((r) => setTimeout(r, ms));
  console.log("work done");
});
console.log("up");
setInterval(() => undefined, 1_000);
