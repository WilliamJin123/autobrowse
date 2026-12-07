import { describe, expect, it } from "vitest";
import { waitNote } from "../src/explore/wait-note.js";

// a fake clock: each call takes its whole timeout unless a note is queued
const run = (answers: string[], minutes: number) => {
  let t = 0;
  const calls: number[] = [];
  const done = waitNote(
    async (b) => {
      calls.push(b.timeoutS);
      const body = answers.shift() ?? '{"notes":[]}';
      if (body === '{"notes":[]}') t += b.timeoutS * 1000;
      return { ok: !body.startsWith('{"error"'), body };
    },
    minutes,
    () => t,
  );
  return { done, calls };
};

describe("cmd wait (WA-1620)", () => {
  it("calls again in 10 min steps until a note comes", async () => {
    const r = run(['{"notes":[]}', '{"notes":[]}', '{"notes":["go on"]}'], 45);
    expect((await r.done).body).toBe('{"notes":["go on"]}');
    expect(r.calls).toEqual([600, 600, 600]);
  });
  it("ends with no notes at the time, the last call cut to fit", async () => {
    const r = run([], 25);
    expect(JSON.parse((await r.done).body)).toEqual({ notes: [], waitedMin: 25 });
    expect(r.calls).toEqual([600, 600, 300]);
  });
  it("stops at an error: the session ended", async () => {
    const r = run(['{"notes":[]}', '{"error":"no explore session"}'], 45);
    expect(await r.done).toEqual({ ok: false, body: '{"error":"no explore session"}' });
  });
});
