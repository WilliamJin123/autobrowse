import { describe, expect, it } from "vitest";
import { ALL_GUARDS, parseGuards } from "../src/engine/guards.js";
import { runFlow } from "../src/engine/run.js";
import { fakeEffects, scriptedAnswers } from "./fakes.js";
import { orderDeps, orderWorkflow } from "./order-demo.js";

const plan = () => orderWorkflow.plan.parse({ domain: "nine.test", users: ["will"] });

describe("guards", () => {
  it("parses all, none, and lists; rejects unknown names", () => {
    expect(parseGuards(undefined)).toEqual(ALL_GUARDS);
    expect(parseGuards("none").size).toBe(0);
    expect([...parseGuards("purchase, password")]).toEqual(["purchase", "password"]);
    expect(() => parseGuards("teleport")).toThrow(/unknown guard/);
  });
  it("with the purchase guard on, the run waits at the gate", async () => {
    const out = await runFlow(fakeEffects().fx, orderWorkflow, orderDeps(), plan());
    expect(out.status).toBe("waiting");
  });
  it("with the purchase guard off, the gate answers itself and the run buys", async () => {
    const deps = orderDeps();
    const out = await runFlow(fakeEffects().fx, orderWorkflow, deps, plan(), () => null, {
      guards: parseGuards("password,irreversible"),
    });
    expect(out.results.buy?.status).toBe("done");
    expect(deps.calls).toContain("buy nine.test");
  });
});

describe("password guard", () => {
  const two = () => orderWorkflow.plan.parse({ domain: "nine.test", users: ["will", "hello"] });
  it("asks before resetting an existing inbox and stops when declined", async () => {
    const deps = orderDeps({ users: new Set(["will"]) });
    const answers = scriptedAnswers({
      purchase: [{ approved: true }],
      password: [{ approved: false, note: "keep it" }],
    });
    const out = await runFlow(fakeEffects().fx, orderWorkflow, deps, two(), answers.answer);
    expect(answers.asked).toContain("password");
    expect(out.status).toBe("rejected");
    expect(deps.calls.filter((c) => c.startsWith("addUser"))).toEqual([]);
  });
  it("does not ask when every user is new", async () => {
    const answers = scriptedAnswers({ purchase: [{ approved: true }] });
    await runFlow(fakeEffects().fx, orderWorkflow, orderDeps(), two(), answers.answer);
    expect(answers.asked).not.toContain("password");
  });
});
