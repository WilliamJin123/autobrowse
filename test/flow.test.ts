import { describe, expect, it } from "vitest";
import { KEYS, nextStep, runFlow as run } from "../src/engine/run.js";
import { fakeEffects, NeedsHuman, scriptedAnswers } from "./fakes.js";
import { type Deps, orderDeps, orderWorkflow } from "./order-demo.js";

const STEPS = orderWorkflow.steps.map((s) => s.name);
const runFlow = (
  fx: ReturnType<typeof fakeEffects>["fx"],
  deps: Deps,
  plan: ReturnType<typeof orderWorkflow.plan.parse>,
  answer?: Parameters<typeof run>[4],
) => run(fx, orderWorkflow, deps, plan, answer);

const plan = (over: Record<string, unknown> = {}) =>
  orderWorkflow.plan.parse({ domain: "new.test", users: ["will", "hello"], ...over });

describe("runFlow", () => {
  it("runs end to end after the purchase is approved", async () => {
    const deps = orderDeps();
    const { fx } = fakeEffects();
    const { answer, asked } = scriptedAnswers({ purchase: [{}] });
    const out = await runFlow(fx, deps, plan(), answer);
    expect(out.status).toBe("done");
    expect(asked).toEqual(["purchase"]);
    expect(Object.keys(out.results)).toEqual([...STEPS]);
    expect(deps.calls).toEqual([
      "buy new.test",
      "addUser will",
      "addUser hello",
      "publish new.test",
    ]);
  });

  it("skips the purchase for an owned item and never opens a gate", async () => {
    const deps = orderDeps({ owned: new Set(["new.test"]) });
    const { fx } = fakeEffects();
    const { answer, asked } = scriptedAnswers({});
    const out = await runFlow(fx, deps, plan(), answer);
    expect(out.status).toBe("done");
    expect(asked).toEqual([]);
    expect(out.results.buy?.status).toBe("skipped");
  });

  it("stops as rejected when the purchase is declined", async () => {
    const deps = orderDeps();
    const { fx } = fakeEffects();
    const { answer } = scriptedAnswers({ purchase: [{ approved: false, note: "too pricey" }] });
    const out = await runFlow(fx, deps, plan(), answer);
    expect(out.status).toBe("rejected");
    expect(out.results.buy).toMatchObject({ status: "rejected", detail: "too pricey" });
    expect(deps.calls).toEqual([]);
  });

  it("dry run plans up to the first irreversible step", async () => {
    const deps = orderDeps();
    const { fx } = fakeEffects();
    const out = await runFlow(fx, deps, plan({ dryRun: true }));
    expect(out.status).toBe("planned");
    expect(out.results.check?.status).toBe("done");
    expect(out.results.buy?.status).toBe("planned");
    expect(deps.calls).toEqual([]);
  });

  it("waits at a human gate when a step needs one, then retries the step", async () => {
    let attempts = 0;
    const deps = orderDeps({ owned: new Set(["new.test"]) });
    deps.publish = async () => {
      attempts += 1;
      deps.calls.push("publish");
      if (attempts === 1) {
        const err = new NeedsHuman("admin: login page");
        err.artifacts = { screenshot: "/shots/x.png", trace: "/shots/x.zip" };
        throw err;
      }
    };
    const { fx, state } = fakeEffects();
    // First: nobody answers, so the flow stops waiting with the artifacts on the gate.
    const waiting = await runFlow(fx, deps, plan());
    expect(waiting.status).toBe("waiting");
    expect(waiting.results.publish).toMatchObject({
      status: "needs-human",
      screenshot: "/shots/x.png",
      trace: "/shots/x.zip",
    });
    expect(state.get(KEYS.gate)).toMatchObject({ name: "human", step: "publish" });
    // Then the person does the thing and approves: the step reruns, nothing before it does.
    const { answer, asked } = scriptedAnswers({ human: [{}] });
    const before = deps.calls.length;
    const out = await runFlow(fx, deps, plan(), answer);
    expect(out.status).toBe("done");
    expect(asked).toEqual(["human"]);
    expect(deps.calls.slice(before)).toEqual(["publish"]);
    expect(state.get(KEYS.gate)).toBeUndefined();
  });

  it("a human gate can also be rejected", async () => {
    const deps = orderDeps({ owned: new Set(["new.test"]) });
    deps.publish = async () => {
      throw new NeedsHuman("nope");
    };
    const { fx } = fakeEffects();
    const { answer } = scriptedAnswers({ human: [{ approved: false, note: "later" }] });
    const out = await runFlow(fx, deps, plan(), answer);
    expect(out.status).toBe("rejected");
    expect(out.results.publish).toMatchObject({ status: "rejected", detail: "later" });
  });

  it("resumes after a failure without redoing finished steps", async () => {
    const deps = orderDeps();
    const add = deps.addUser;
    deps.addUser = async () => {
      throw new Error("quota");
    };
    const { fx, state } = fakeEffects();
    const { answer } = scriptedAnswers({ purchase: [{}] });
    const first = await runFlow(fx, deps, plan(), answer);
    expect(first.status).toBe("failed");
    expect(first.results["add-users"]).toMatchObject({ status: "failed", detail: "Error: quota" });
    const before = deps.calls.length;
    deps.addUser = add;
    const second = await runFlow(fx, deps, plan());
    expect(second.status).toBe("done");
    expect(deps.calls.slice(before)[0]).toBe("addUser will");
    expect(
      (state.get(KEYS.results) as Record<string, { status: string }>)["add-users"]?.status,
    ).toBe("done");
  });
});

describe("nextStep", () => {
  it("skips done and skipped, retries needs-human, stops at a verdict", () => {
    const r = (status: string) => ({ status: status as never, detail: "", at: "" });
    const next = (results: Record<string, ReturnType<typeof r>>) =>
      nextStep(orderWorkflow, results);
    expect(next({})).toBe("check");
    expect(next({ check: r("done"), buy: r("skipped") })).toBe("add-users");
    expect(next({ check: r("done"), buy: r("needs-human") })).toBe("buy");
    expect(next({ check: r("done"), buy: r("rejected") })).toBeNull();
    expect(next({ check: r("done"), buy: r("failed") })).toBe("buy");
    expect(next({ check: r("done"), buy: r("planned") })).toBe("buy");
    expect(next(Object.fromEntries(STEPS.map((s) => [s, r("done")])))).toBeNull();
  });
});
