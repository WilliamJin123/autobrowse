import { describe, expect, it } from "vitest";
import { memoryEffects, runFlow } from "../../index.js";
import { dayButton, planSchema, workflow } from "./index.js";

const EXAMPLE = { where: "Lisbon", checkIn: "2030-11-20", checkOut: "2030-11-22" };
const deps = () => ({ browser: { run: async () => undefined as never } });

describe("airbnb-search", () => {
  it("names a day as the calendar's button does", () => {
    expect(dayButton("2026-11-20")).toBe("/^20, Friday, November 2026\\./");
  });

  it("dry run plans and stops before anything irreversible", async () => {
    const plan = planSchema.parse({ ...EXAMPLE, dryRun: true });
    const out = await runFlow(memoryEffects().fx, workflow, deps(), plan);
    expect(out.status).toBe("done");
  });

  it("rejects a past check-in before any browser opens", async () => {
    let opened = false;
    const plan = planSchema.parse({ ...EXAMPLE, checkIn: "2020-01-02", checkOut: "2020-01-04" });
    const out = await runFlow(
      memoryEffects().fx,
      workflow,
      {
        browser: {
          run: async () => {
            opened = true;
            return undefined as never;
          },
        },
      },
      plan,
    );
    expect(out.status).toBe("rejected");
    expect(opened).toBe(false);
  });

  it("refuses a check-out on or before check-in", () => {
    expect(planSchema.safeParse({ ...EXAMPLE, checkOut: EXAMPLE.checkIn }).success).toBe(false);
  });
});
