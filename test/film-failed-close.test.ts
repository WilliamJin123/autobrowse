import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { openSession } from "../src/browser/session.js";

const dir = mkdtempSync(join(tmpdir(), "film-failed-"));
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

it("a film that fails still closes its browser, then says so", async () => {
  // there, but every run of it fails
  vi.stubEnv("FFMPEG", process.platform === "darwin" ? "/usr/bin/false" : "/bin/false");
  const s = await openSession("scratch", {
    tier: "local",
    engine: "chromium",
    headless: true,
    profilesDir: join(dir, "profiles"),
    artifactsDir: join(dir, "artifacts"),
    film: { dir: join(dir, "take"), size: { width: 640, height: 360 } },
  });
  const gone = new Promise<void>((ok) => s.context.once("close", () => ok()));
  await s.page.goto("data:text/html,<h1>film</h1>");
  await new Promise((r) => setTimeout(r, 300));
  await expect(s.close()).rejects.toThrow(/ffmpeg failed/);
  await gone;
}, 60_000);
