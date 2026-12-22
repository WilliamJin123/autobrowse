import { describe, expect, it } from "vitest";
import { unlockWithPasskey } from "../src/auth/recovery.js";
import type { FlowPage } from "../src/browser/flow.js";

const KEY = { role: "button", name: "Use security key" } as const;
const FORM = { role: "button", name: "Add trusted publisher" } as const;

/** A page on a fake clock: the prompt shows at `promptAt`, or the form at `formAt`; a click is answered `answerMs` later. */
function page(o: { promptAt?: number; formAt?: number; answerMs?: number }) {
  let now = 0;
  let clickedAt: number | null = null;
  const prompt = () =>
    o.promptAt !== undefined &&
    now >= o.promptAt &&
    (clickedAt === null || now < clickedAt + (o.answerMs ?? 0));
  const form = () => o.formAt !== undefined && now >= o.formAt;
  const fp = {
    has: async (h: { name?: string }, within = 0) => {
      const shown = h.name === KEY.name ? prompt : form;
      for (const end = now + within; !shown() && now < end; ) now += 100;
      return shown();
    },
    act: async () => {
      clickedAt = now;
    },
    wait: async (ms: number) => {
      now += ms;
    },
  } as unknown as FlowPage;
  return { fp, now: () => now, clicked: () => clickedAt !== null, prompt };
}

describe("the passkey prompt", () => {
  it("is answered though it shows late, and is gone when the step ends", async () => {
    const p = page({ promptAt: 12_000, answerMs: 15_000 });
    expect(await unlockWithPasskey(p.fp, KEY, FORM)).toBe(true);
    expect(p.clicked()).toBe(true);
    expect(p.prompt()).toBe(false);
  });

  it("is not waited for once the page behind it shows", async () => {
    const p = page({ formAt: 6_000 });
    expect(await unlockWithPasskey(p.fp, KEY, FORM)).toBe(false);
    expect(p.now()).toBeLessThan(10_000);
  });

  it("that never goes ends the step", async () => {
    const p = page({ promptAt: 0, answerMs: Number.POSITIVE_INFINITY });
    expect(await unlockWithPasskey(p.fp, KEY, FORM)).toBe(true);
    expect(p.now()).toBeLessThan(60_000);
  });
});
