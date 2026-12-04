import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import {
  ghosttyArgv,
  liveTerms,
  type Pty,
  type PtySpawn,
  ptyEnv,
  stripLines,
  termControl,
} from "../src/browser/live-term.js";

const RULE = "─".repeat(100);
/** Claude Code 2.x, idle: a real `tmux capture-pane -p` (12-01). */
const IDLE = [
  "❯ Reply in two short lines: first line 'Reading the page', second line 'Done.'",
  "",
  "⏺ Reading the page",
  "  Done.",
  "",
  "✻ Crunched for 1s · done 8:08 PM",
  ...Array(12).fill(""),
  RULE,
  "❯ ",
  RULE,
  "  Opus 5.5 · high · ctx 7k/240k (3%) · 7d 40%",
  "  ⏵⏵ don't ask on (shift+tab to cycle)",
].join("\n");

describe("the strip", () => {
  it("takes Claude's last line above the input box", () => {
    expect(stripLines(IDLE)).toEqual(["Crunched for 1s · done 8:08 PM"]);
  });
  it("drops a right-aligned notice over the box", () => {
    const s = IDLE.replace(RULE, `${" ".repeat(70)}● high · /effort\n${RULE}`);
    expect(stripLines(s)).toEqual(["Crunched for 1s · done 8:08 PM"]);
  });
  it("shows the working line while Claude works", () => {
    const s = [
      "⏺ Opening the site",
      "",
      "✢ Reading… (3s · esc to interrupt)",
      "",
      RULE,
      "❯ ",
      RULE,
    ].join("\n");
    expect(stripLines(s)).toEqual(["Reading… (3s · esc to interrupt)"]);
  });
  it("joins a wrapped line and drops the peers band", () => {
    const s = [
      "⏺ Slice 4 is committed. Next is the strip fix: drop the peers band, join",
      "  wrapped lines, and show one clean line.",
      "",
      "  peers  task 0|0 12m  WA-1578 hub  [+] [-]",
      RULE,
      "❯ ",
      RULE,
    ].join("\n");
    expect(stripLines(s)).toEqual([
      "Slice 4 is committed. Next is the strip fix: drop the peers band, join wrapped lines, and show one clean line.",
    ]);
  });
  it("reads the older ╭ box", () => {
    const s = ["⏺ one", "⏺ two", `╭${"─".repeat(60)}╮`, "│ > ", `╰${"─".repeat(60)}╯`].join("\n");
    expect(stripLines(s)).toEqual(["two"]);
  });
  it("with no box: the screen's last line", () => {
    expect(stripLines("$ ls\na\nb\n\n")).toEqual(["b"]);
    expect(stripLines("")).toEqual([]);
  });
});

describe("terminal argv and env", () => {
  it("opens Ghostty behind the front app on the same session", () => {
    expect(ghosttyArgv({ tmux: "/opt/homebrew/bin/tmux", name: "task-1" })).toEqual([
      "-g",
      "-na",
      "Ghostty",
      "--args",
      "-e",
      "/opt/homebrew/bin/tmux",
      "-u",
      "attach-session",
      "-t",
      "=task-1",
    ]);
  });
  it("drops TMUX, sets xterm and a UTF-8 locale", () => {
    const e = ptyEnv({ TMUX: "/x,1,0", TMUX_PANE: "%1", PATH: "/bin", LANG: "C", X: undefined });
    expect(e).toMatchObject({ PATH: "/bin", TERM: "xterm-256color", LANG: "en_US.UTF-8" });
    expect(e).not.toHaveProperty("TMUX");
    expect(e).not.toHaveProperty("TMUX_PANE");
    expect(e).not.toHaveProperty("X");
    expect(ptyEnv({ LC_ALL: "de_DE.UTF-8", LANG: "C" }).LANG).toBe("C");
  });
});

/** A `/term` socket: records what the server sends and how it closed. */
function fakeSock() {
  const e = new EventEmitter();
  const out: Array<string | Buffer> = [];
  let closed: number | null = null;
  const ws = Object.assign(e, {
    OPEN: 1,
    readyState: 1,
    bufferedAmount: 0,
    send: (d: string | Buffer) => void out.push(d),
    close(code: number) {
      closed = code;
      ws.readyState = 3;
      e.emit("close");
    },
  });
  return {
    ws: ws as unknown as WebSocket,
    out,
    closed: () => closed,
    msg: (m: object) => e.emit("message", Buffer.from(JSON.stringify(m)), false),
  };
}

function fakePty() {
  const writes: string[] = [];
  const sizes: number[][] = [];
  let data: (d: string) => void = () => undefined;
  let killed = false;
  const spawned: string[][] = [];
  const spawn: PtySpawn = (file, args, o) => {
    spawned.push([file, ...args, `${o.cols}x${o.rows}`]);
    const p: Pty = {
      onData: (fn) => {
        data = fn;
      },
      onExit: () => undefined,
      write: (d) => void writes.push(d),
      resize: (c, r) => void sizes.push([c, r]),
      pause: () => undefined,
      resume: () => undefined,
      kill: () => {
        killed = true;
      },
    };
    return p;
  };
  return { spawn, spawned, writes, sizes, out: (d: string) => data(d), killed: () => killed };
}

const tick = () => new Promise((r) => setTimeout(r, 20));

describe("liveTerms", () => {
  const T = { tmux: "/bin/tmux", name: "task-1" };
  function setup(o: { capture?: string | null } = {}) {
    const sent: Array<{ t: string; [k: string]: unknown }> = [];
    const clips: string[] = [];
    const runs: string[][] = [];
    const pty = fakePty();
    const logs: string[] = [];
    const terms = liveTerms({
      send: (m) => void sent.push(m as never),
      clip: (t) => void clips.push(t),
      log: (l) => void logs.push(l),
      spawn: async () => pty.spawn,
      run: async (bin, args) => {
        runs.push([bin, ...args]);
        return null;
      },
      capture: async () => (o.capture === undefined ? IDLE : o.capture),
      pollMs: 10,
    });
    return { terms, sent, clips, runs, pty, logs };
  }

  it("tells viewers the terminal; no tmux path leaves the server", () => {
    const { terms, sent } = setup();
    expect(terms.hello()).toEqual({ term: null, termLines: [] });
    terms.set(T);
    expect(sent).toContainEqual({ t: "term", term: { name: "task-1", ended: false } });
    expect(JSON.stringify(terms.hello())).not.toContain("/bin/tmux");
    terms.close();
  });

  it("polls the strip only while a viewer looks; a lost pane ends it", async () => {
    const s = setup();
    s.terms.set(T);
    await tick();
    expect(s.sent.some((m) => m.t === "term-line" && (m.lines as string[]).length)).toBe(false);
    s.terms.watchers(1);
    await tick();
    expect(s.sent).toContainEqual({
      t: "term-line",
      lines: ["Crunched for 1s · done 8:08 PM"],
    });
    s.terms.close();

    const gone = setup({ capture: null });
    gone.terms.set(T);
    gone.terms.watchers(1);
    await tick();
    expect(gone.sent).toContainEqual({ t: "term", term: { name: "task-1", ended: true } });
    gone.terms.close();
  });

  it("starts tmux attach at the first size; keys reach the pty; bytes reach the socket", async () => {
    const s = setup();
    s.terms.set(T);
    const k = fakeSock();
    s.terms.accept(k.ws);
    k.msg({ t: "in", d: "early" });
    k.msg({ t: "size", c: 9999, r: 30 });
    await tick();
    expect(s.pty.spawned).toEqual([
      ["/bin/tmux", "-u", "attach-session", "-t", "=task-1", "500x30"],
    ]);
    // the panel hears each stage: a stall on "Connecting" names it
    expect(k.out.map((d) => JSON.parse(String(d)))).toEqual([
      { t: "at", s: "tmux" },
      { t: "at", s: "attach" },
    ]);
    k.msg({ t: "in", d: "hi" });
    k.msg({ t: "size", c: 80, r: 24 });
    await tick();
    expect(s.pty.writes).toEqual(["hi"]);
    expect(s.pty.sizes).toEqual([[80, 24]]);
    s.pty.out("\x1b[1mok");
    expect(k.out.at(-1)).toEqual(Buffer.from("\x1b[1mok"));
    expect(s.logs).toEqual([
      "terminal task-1: panel open",
      "terminal task-1: size 500x30",
      "terminal task-1: attach started",
      "terminal task-1: first bytes",
    ]);
    k.ws.close();
    expect(s.pty.killed()).toBe(true);
    s.terms.close();
  });

  it("scrolls in tmux copy mode; the next key leaves it first", async () => {
    const s = setup();
    s.terms.set(T);
    const k = fakeSock();
    s.terms.accept(k.ws);
    k.msg({ t: "size", c: 80, r: 24 });
    k.msg({ t: "scroll", n: 3 });
    k.msg({ t: "scroll", n: -3 });
    k.msg({ t: "scroll", n: 2 });
    k.msg({ t: "in", d: "x" });
    await tick();
    expect(s.runs.map((r) => r.slice(1).join(" "))).toEqual([
      "has-session -t =task-1",
      "copy-mode -e -t =task-1: ; send-keys -t =task-1: -X -N 3 scroll-up",
      "send-keys -t =task-1: -X -N 2 scroll-down",
      "send-keys -t =task-1: -X cancel",
    ]);
    expect(s.pty.writes).toEqual(["x"]);
    // copy mode outlives the client: a panel that closes while scrolled leaves it
    k.msg({ t: "scroll", n: -1 });
    k.ws.close();
    await tick();
    expect(s.runs.at(-1)?.slice(1).join(" ")).toBe("send-keys -t =task-1: -X cancel");
    s.terms.close();
  });

  it("refuses a panel with no terminal; set(null) and close end every panel", () => {
    const s = setup();
    const k = fakeSock();
    s.terms.accept(k.ws);
    expect(k.closed()).toBe(4404);
    s.terms.set(T);
    const a = fakeSock();
    s.terms.accept(a.ws);
    s.terms.set(null);
    expect(a.closed()).toBe(4000);
    expect(s.sent.at(-2)).toEqual({ t: "term", term: null });
  });

  it("ends a panel on a gone session with no pty: no tmux error on screen", async () => {
    const pty = fakePty();
    const terms = liveTerms({
      send: () => undefined,
      clip: () => undefined,
      log: () => undefined,
      spawn: async () => pty.spawn,
      run: async () => "can't find session: task-1",
      capture: async () => null,
    });
    terms.set(T);
    const k = fakeSock();
    terms.accept(k.ws);
    k.msg({ t: "size", c: 80, r: 24 });
    await tick();
    expect(k.closed()).toBe(4000);
    expect(pty.spawned).toEqual([]);
    terms.close();
  });

  it("reports a missing node-pty to the panel", async () => {
    const k = fakeSock();
    const terms = liveTerms({
      send: () => undefined,
      clip: () => undefined,
      log: () => undefined,
      spawn: async () => "node-pty did not load: x",
      run: async () => null,
      capture: async () => "",
    });
    terms.set(T);
    terms.accept(k.ws);
    k.msg({ t: "size", c: 80, r: 24 });
    await tick();
    expect(k.out.map((d) => JSON.parse(String(d)))).toEqual([
      { t: "at", s: "tmux" },
      { t: "err", why: "node-pty did not load: x" },
    ]);
    expect(k.closed()).toBe(4500);
    terms.close();
  });

  it("copies to the app's clipboard and opens Ghostty through open", async () => {
    const s = setup();
    s.terms.copy("x");
    expect(await s.terms.ghostty()).toEqual({ ok: false, why: "no terminal" });
    s.terms.set(T);
    s.terms.copy("selected");
    s.terms.copy(42);
    expect(s.clips).toEqual(["selected"]);
    expect(await s.terms.ghostty()).toEqual({ ok: true });
    expect(s.runs.at(-1)).toEqual(["/usr/bin/open", ...ghosttyArgv(T)]);
    s.terms.close();
  });
});

const TMUX = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"].find((p) =>
  existsSync(p),
);
describe.skipIf(!TMUX)("the strip's tmux control client (real tmux)", () => {
  it("captures over one client, never sizes the window, ends at once on %exit", async () => {
    const tmux = TMUX as string;
    const was = process.env.TMUX_TMPDIR;
    // its own tmux server: the test never touches a real session
    const dir = mkdtempSync(join(tmpdir(), "wa1552-"));
    process.env.TMUX_TMPDIR = dir;
    const sh = (...a: string[]) =>
      execFileSync(tmux, a, { env: process.env, stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim();
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
      return ok();
    };
    try {
      sh(
        "new-session",
        "-d",
        "-s",
        "strip",
        "-x",
        "100",
        "-y",
        "20",
        "echo alpha; echo beta; sleep 30",
      );
      const sent: Array<{ t: string; [k: string]: unknown }> = [];
      const terms = liveTerms({
        send: (m) => void sent.push(m as never),
        clip: () => undefined,
        log: () => undefined,
        pollMs: 50,
      });
      terms.set({ tmux, name: "strip" });
      terms.watchers(1);
      expect(
        await until(() =>
          sent.some((m) => m.t === "term-line" && (m.lines as string[])[0] === "beta"),
        ),
      ).toBe(true);
      expect(sh("list-clients", "-F", "#{client_control_mode}")).toBe("1");
      // the control path itself, with no execFile behind it
      const ctl = termControl({ tmux, name: "strip" }, () => undefined);
      expect(stripLines((await ctl.capture()) ?? "")).toEqual(["beta"]);
      ctl.close();
      expect(sh("display", "-p", "-t", "=strip:", "#{window_width}x#{window_height}")).toBe(
        "100x20",
      );

      terms.watchers(0);
      expect(await until(() => sh("list-clients") === "")).toBe(true);

      terms.watchers(1);
      expect(await until(() => sh("list-clients") !== "")).toBe(true);
      sh("kill-session", "-t", "=strip");
      expect(
        await until(() => sent.some((m) => m.t === "term" && (m.term as { ended: boolean }).ended)),
      ).toBe(true);
      terms.close();
    } finally {
      try {
        sh("kill-server");
      } catch {
        // no server left
      }
      rmSync(dir, { recursive: true, force: true });
      if (was === undefined) delete process.env.TMUX_TMPDIR;
      else process.env.TMUX_TMPDIR = was;
    }
  });
});
