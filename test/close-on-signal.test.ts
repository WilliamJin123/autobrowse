import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CHILD = join(import.meta.dirname, "close-on-signal-child.ts");

// macOS only: getconf throws on Linux CI, where the suite is skipped
const CLONES =
  process.platform === "darwin"
    ? join(
        dirname(execFileSync("getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" }).trim()),
        "X/com.google.Chrome.code_sign_clone",
      )
    : "";
const clones = () => new Set(existsSync(CLONES) ? readdirSync(CLONES) : []);

/** Job as wren runs it: its own process group; SIGTERM to the group, as `killGroup` and `reapLeft` send. */
async function termTheJob(mode: "fixed" | "old"): Promise<{ clone: string; code: number | null }> {
  const dir = mkdtempSync(join(tmpdir(), "close-on-signal-"));
  const before = clones();
  const job = spawn(process.execPath, ["--import", "tsx", CHILD, dir, mode], {
    detached: true,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = new Promise<number | null>((ok) => job.once("exit", (c) => ok(c)));
  try {
    await new Promise<void>((ok, fail) => {
      job.stdout?.on("data", (b: Buffer) => b.toString().includes("up") && ok());
      void exited.then(() => fail(new Error("the job left before Chrome was up")));
      setTimeout(() => fail(new Error("Chrome not up in 20 s")), 20_000).unref();
    });
    // Chrome holds no file open in its copy: the one new folder since the spawn is it
    const fresh = [...clones()].filter((c) => !before.has(c));
    if (fresh.length !== 1)
      throw new Error(`want 1 new code_sign_clone, got ${fresh.join(" ") || "none"}`);
    const clone = join(CLONES, fresh[0] as string);
    process.kill(-(job.pid as number), "SIGTERM");
    const code = await exited;
    // Chrome removes its copy as it quits, after the job's exit
    for (let i = 0; i < 40 && existsSync(clone); i++) await new Promise((r) => setTimeout(r, 100));
    return { clone, code };
  } finally {
    // a failed run: SIGKILL the job; its Chrome (own group) quits on the pipe's close
    if (job.exitCode === null && job.signalCode === null)
      process.kill(-(job.pid as number), "SIGKILL");
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

// macOS copies Chrome.app at each launch and removes the copy on a clean quit; a killed Chrome leaves it (WA-1218, WA-1635)
describe.runIf(process.platform === "darwin" && existsSync(CHROME))(
  "a job stopped by SIGTERM closes its Chrome",
  () => {
    it("leaves no code_sign_clone copy, and exits 143", async () => {
      const { clone, code } = await termTheJob("fixed");
      expect(code).toBe(143);
      expect(existsSync(clone), `left ${clone}`).toBe(false);
    }, 30_000);

    it("the launch before the fix leaves one: the check above can fail", async () => {
      const { clone } = await termTheJob("old");
      expect(existsSync(clone)).toBe(true);
      rmSync(clone, { recursive: true, force: true });
    }, 30_000);
  },
);

describe("a SIGTERM with work in flight", () => {
  const term = (workMs: number) =>
    new Promise<{ code: number | null; out: string; ms: number }>((ok) => {
      const file = join(import.meta.dirname, "close-on-signal-drain-child.ts");
      const job = spawn(process.execPath, ["--import", "tsx", file, String(workMs)], {
        stdio: ["ignore", "pipe", "inherit"],
      });
      let out = "";
      let t0 = 0;
      job.stdout.on("data", (b: Buffer) => {
        out += b.toString();
        if (!t0 && out.includes("up")) {
          t0 = Date.now();
          job.kill("SIGTERM");
        }
      });
      job.once("close", (code) => ok({ code, out, ms: Date.now() - t0 }));
    });

  it("ends the work, then closes the browsers, then exits; work that never ends is cut at the cap", async () => {
    const [short, long] = await Promise.all([term(500), term(60_000)]);
    expect(short).toMatchObject({ code: 0, out: "up\nwork done\nclosed\n" });
    expect(long).toMatchObject({ code: 0, out: "up\nclosed\n" });
    expect(long.ms).toBeLessThan(8_000);
  }, 60_000);
});

describe("every Playwright launch in src", () => {
  it("turns Playwright's signal handlers off and is tracked for the close", () => {
    const files = execFileSync(
      "git",
      [
        "grep",
        "-l",
        "-E",
        String.raw`(chromium|firefox|webkit|type|\))\.launch(PersistentContext)?\(`,
        "--",
        "src",
      ],
      {
        cwd: join(import.meta.dirname, ".."),
        encoding: "utf8",
      },
    )
      .split("\n")
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    const bare = files.filter((f) => {
      const text = readFileSync(join(import.meta.dirname, "..", f), "utf8");
      const launches =
        text.match(/(chromium|firefox|webkit|type|\))\.launch(PersistentContext)?\(/g)?.length ?? 0;
      const off = text.match(/PLAYWRIGHT_SIGNALS_OFF/g)?.length ?? 0;
      return launches > 0 && !(off > 0 && text.includes("closeOnSignal("));
    });
    expect(bare).toEqual([]);
  });
});
