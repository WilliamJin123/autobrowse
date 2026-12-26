/** POST `body` to a session in two writes, cut in the middle of its first non-ASCII character. */
import { request } from "node:http";

export function sendCut(s: { port: number; token: string }, body: string): Promise<void> {
  const buf = Buffer.from(body);
  const at = buf.findIndex((b) => b > 127) + 1;
  return new Promise((ok, fail) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: s.port,
        method: "POST",
        headers: { authorization: `Bearer ${s.token}` },
      },
      (res) => res.resume().on("end", ok),
    ).on("error", fail);
    req.write(buf.subarray(0, at));
    setTimeout(() => req.end(buf.subarray(at)), 100);
  });
}
