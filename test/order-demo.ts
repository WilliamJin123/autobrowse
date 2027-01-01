import { z } from "zod";
import { defineWorkflow, done, rejected, type StepDef, skipped } from "../src/engine/workflow.js";

/** An order in four steps for the engine's tests: a look, a paid buy, a password, a publish. */
export interface Deps {
  /** Every act on the outside world, in order. */
  calls: string[];
  /** Items already bought. */
  owned: Set<string>;
  /** Users that exist; `add-users` resets one only after the `password` gate. */
  users: Set<string>;
  /** Thrown by the next looks, to exercise the host's error handling. */
  failCheckWith: Error | null;
  /** How many looks throw it; default every one until cleared. */
  failCheckTimes: number;
  addUser: (name: string) => Promise<void>;
  publish: (item: string) => Promise<void>;
}

export const orderDeps = (over: Partial<Deps> = {}): Deps => {
  const deps: Deps = {
    calls: [],
    owned: new Set(),
    users: new Set(),
    failCheckWith: null,
    failCheckTimes: Number.POSITIVE_INFINITY,
    addUser: async (name) => {
      deps.calls.push(`addUser ${name}`);
      deps.users.add(name);
    },
    publish: async (item) => void deps.calls.push(`publish ${item}`),
    ...over,
  };
  return deps;
};

export const plan = z.object({
  domain: z.string().regex(/^[a-z0-9.-]+$/),
  users: z.array(z.string()).default([]),
  buy: z.boolean().default(true),
  dryRun: z.boolean().default(false),
});
export type Plan = z.infer<typeof plan>;

type Memo = { owned?: boolean };
type Step<S extends string> = StepDef<Plan, Deps, Memo, S>;

const check: Step<"check"> = {
  name: "check",
  async run({ fx, deps, plan, memo }) {
    memo.owned = await fx.run("look", async () => {
      if (deps.failCheckWith && deps.failCheckTimes-- > 0) throw deps.failCheckWith;
      return deps.owned.has(plan.domain);
    });
    return done(memo.owned ? "already owned" : "free");
  },
};

const buy: Step<"buy"> = {
  name: "buy",
  irreversible: true,
  harmless: (_plan, memo) => memo.owned === true,
  async run({ fx, deps, plan, memo, gate }) {
    if (memo.owned) return skipped("already owned");
    if (!plan.buy) throw new Error(`${plan.domain} is not owned and buy=false`);
    const answer = gate("purchase", `Buy ${plan.domain}?`);
    if (!answer.approved) return rejected(answer.note ?? "purchase declined");
    await fx.run("buy", async () => {
      deps.calls.push(`buy ${plan.domain}`);
      deps.owned.add(plan.domain);
    });
    memo.owned = true;
    return done("bought");
  },
};

const users: Step<"add-users"> = {
  name: "add-users",
  async run({ fx, deps, plan, gate }) {
    // Read inside an effect: a replay must see what the first turn saw.
    const resets = await fx.run("existing users", async () =>
      plan.users.filter((u) => deps.users.has(u)),
    );
    if (resets.length > 0) {
      const answer = gate("password", `Reset the password of ${resets.join(", ")}?`);
      if (!answer.approved) return rejected(answer.note ?? "password reset declined");
    }
    for (const u of plan.users) await fx.run(`user ${u}`, () => deps.addUser(u));
    return done(`${plan.users.length} users`);
  },
};

const publish: Step<"publish"> = {
  name: "publish",
  async run({ fx, deps, plan }) {
    await fx.run("publish", () => deps.publish(plan.domain));
    return done("published");
  },
};

export const orderWorkflow = defineWorkflow<Deps, Memo>()({
  name: "order",
  description: "Buy a name and set it up",
  plan,
  steps: [check, buy, users, publish],
  emptyMemo: () => ({}),
});
export type OrderWorkflow = typeof orderWorkflow;
