/** A fake live hub on a Unix socket (browser/live-hub's peer), for the hub link and watched runs. */
import { createServer, type Server, type Socket } from "node:net";
import type { HostEvent } from "../src/explore/overlay-host.js";

/** A hub on a Unix socket: records each session's lines, says hello first. */
export function fakeHub(path: string, hello: object = { t: "hello", v: 1, pid: 777 }) {
  const got: HostEvent[] = [];
  const conns: Socket[] = [];
  let ended = 0;
  const server: Server = createServer((c) => {
    conns.push(c);
    c.write(`${JSON.stringify(hello)}\n`);
    let rest = "";
    c.setEncoding("utf8");
    c.on("data", (d: string) => {
      rest += d;
      for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) {
        got.push(JSON.parse(rest.slice(0, i)));
        rest = rest.slice(i + 1);
      }
    });
    c.on("error", () => undefined);
    c.on("close", () => {
      ended++;
    });
  });
  const up = new Promise<void>((ok) => server.listen(path, ok));
  return {
    got,
    up,
    /** Links that closed. */
    get ended() {
      return ended;
    },
    say: (e: object) => {
      for (const c of conns) c.write(`${JSON.stringify(e)}\n`);
    },
    stop: () =>
      new Promise<void>((ok) => {
        for (const c of conns) c.destroy();
        server.close(() => ok());
      }),
  };
}

export async function until<T>(fn: () => T | undefined | false | null, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}
