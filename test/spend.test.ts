import { describe, expect, it } from "vitest";
import { askLine } from "../src/gates/ask.js";
import { paymentAmount } from "../src/gates/payment.js";
import {
  type Amount,
  amountIn,
  coveredSpend,
  memoryGrants,
  memorySpendLedger,
  NO_AUTO_SPEND,
  policedApprover,
  type SpendPolicy,
  spentToday,
} from "../src/gates/spend.js";

describe("amountIn", () => {
  it("reads the money on a button, or nothing", () => {
    expect(amountIn("Buy $20 of credits")).toEqual({ value: 20, currency: "USD" });
    expect(amountIn("Pay US$1,250.50")).toEqual({ value: 1250.5, currency: "USD" });
    expect(amountIn("Subscribe for €9.99/mo")).toEqual({ value: 9.99, currency: "EUR" });
    expect(amountIn("Confirm order 45.00 GBP")).toEqual({ value: 45, currency: "GBP" });
    expect(amountIn("Add 500 credits")).toBeNull();
    expect(amountIn("Buy now")).toBeNull();
    expect(paymentAmount({ role: "button", name: "Top up $5" })).toEqual({
      value: 5,
      currency: "USD",
    });
  });

  it("puts the amount in the ask", () => {
    expect(
      askLine({
        what: 'press "Buy"',
        url: "https://x.test/b",
        site: "x",
        amount: amountIn("$20") as Amount,
      }),
    ).toBe(
      'autobrowse on x wants to press "Buy" (20.00 USD) at https://x.test/b. Reply yes or no.',
    );
  });
});

describe("policedApprover", () => {
  const ask = (site: string, text: string) => ({
    what: `press "${text}", which spends`,
    url: `https://${site}.test/billing`,
    site,
    ...((a) => (a ? { amount: a } : {}))(amountIn(text)),
  });
  const policy: SpendPolicy = {
    allow: ["anthropic"],
    autoYesUnder: 25,
    dailyCap: 40,
    hardCap: 500,
  };
  function setup(p = policy, answer = true) {
    const asked: string[] = [];
    const ledger = memorySpendLedger();
    let t = 0;
    const approve = policedApprover(
      async (a) => {
        asked.push(a.what);
        return answer;
      },
      { policy: p, ledger, now: () => new Date(Date.UTC(2026, 8, 22, 12, t++)) },
    );
    return { approve, asked, ledger };
  }

  it("says yes alone under the cap on an allowed site, until the day's cap", async () => {
    const { approve, asked, ledger } = setup();
    expect(await approve(ask("anthropic", "Buy $20 of credits"))).toBe(true);
    expect(asked).toEqual([]);
    expect(await approve(ask("anthropic", "Buy $20 of credits"))).toBe(true); // 40 = cap
    expect(await approve(ask("anthropic", "Buy $5 of credits"))).toBe(true); // asked: 45 > 40
    expect(asked).toEqual(['press "Buy $5 of credits", which spends']);
    expect(ledger.records.map((r) => r.decided)).toEqual(["auto", "auto", "person"]);
  });

  it("asks for other sites, unknown amounts, and anything over the auto line", async () => {
    const { approve, asked } = setup();
    await approve(ask("openai", "Buy $5 of credits"));
    await approve(ask("anthropic", "Buy now"));
    await approve(ask("anthropic", "Buy $30 of credits"));
    expect(asked).toHaveLength(3);
  });

  it("refuses over the ceiling without asking, and writes the person's no down", async () => {
    const { approve, asked, ledger } = setup(policy, false);
    expect(await approve(ask("anthropic", "Pay $1,000"))).toBe(false);
    expect(asked).toEqual([]);
    expect(await approve(ask("anthropic", "Pay $100"))).toBe(false);
    expect(asked).toHaveLength(1);
    expect(ledger.records.map((r) => [r.decided, r.allowed])).toEqual([
      ["cap", false],
      ["denied", false],
    ]);
  });

  it("with no policy every ask goes to the person", async () => {
    const { approve, asked } = setup(NO_AUTO_SPEND);
    expect(await approve(ask("anthropic", "Buy $1 of credits"))).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it("a grant covers the paying page's domain under any profile, and * covers every site", async () => {
    const grants = memoryGrants();
    const now = new Date(Date.UTC(2026, 9, 15, 12));
    const until = new Date(now.getTime() + 3_600_000).toISOString();
    await grants.add({
      site: "posthog.com",
      max: null,
      until,
      note: "William",
      at: now.toISOString(),
    });
    const at = (site: string, url: string) => ({ what: "press Upgrade", url, site });
    const asked: string[] = [];
    const approve = policedApprover(
      async (a) => {
        asked.push(a.site);
        return false;
      },
      { policy, ledger: memorySpendLedger(), grants, now: () => now },
    );
    expect(await approve(at("google@wren", "https://us.posthog.com/organization/billing"))).toBe(
      true,
    );
    expect(await approve(at("google@wren", "https://evilposthog.com/billing"))).toBe(false);
    await grants.add({ site: "*", max: null, until, note: "William: all", at: now.toISOString() });
    expect(await approve(at("npm", "https://www.npmjs.com/settings/billing"))).toBe(true);
    expect(asked).toEqual(["google@wren"]);
  });

  it("a yes given ahead covers the site's asks until it lapses; the hard cap still refuses", async () => {
    const grants = memoryGrants();
    const now = new Date(Date.UTC(2026, 8, 27, 12));
    await grants.add({
      site: "cloudflare",
      max: null,
      until: new Date(now.getTime() + 3_600_000).toISOString(),
      note: "William: go ahead",
      at: now.toISOString(),
    });
    const asked: string[] = [];
    const ledger = memorySpendLedger();
    let t = now.getTime();
    const approve = policedApprover(
      async (a) => {
        asked.push(a.what);
        return false;
      },
      {
        policy,
        ledger,
        grants,
        now: () => {
          t += 60_000;
          return new Date(t);
        },
      },
    );
    expect(await approve(ask("cloudflare", "Add payment method"))).toBe(true);
    expect(await approve(ask("cloudflare@wren", "Purchase $12.18"))).toBe(true);
    expect(await approve(ask("cloudflare", "Pay $1,000"))).toBe(false);
    expect(await approve(ask("npm", "Pay $5"))).toBe(false);
    expect(asked).toHaveLength(1);
    t += 3_600_000;
    expect(await approve(ask("cloudflare", "Purchase $12.18"))).toBe(false);
    expect(ledger.records.map((r) => r.decided)).toEqual([
      "granted",
      "granted",
      "cap",
      "denied",
      "denied",
    ]);
    // A max per purchase: an ask with no amount on it is the person's.
    await grants.add({
      site: "npm",
      max: 10,
      until: new Date(t + 3_600_000).toISOString(),
      note: "x",
      at: new Date(t).toISOString(),
    });
    expect(await approve(ask("npm", "Pay $5"))).toBe(true);
    expect(await approve(ask("npm", "Subscribe"))).toBe(false);
    expect(await grants.revoke("npm")).toBe(1);
  });
});

describe("an act its payment flow's yes covers", () => {
  const now = () => new Date(Date.UTC(2026, 8, 22, 12));
  const at = (what: string, charges: boolean, n: number | null, url = "https://shop.test/pay") => ({
    what,
    url,
    site: "shop",
    charges,
    ...(n === null ? {} : { amount: { value: n, currency: "USD" } }),
  });
  function setup() {
    const ledger = memorySpendLedger();
    const o = { policy: { ...NO_AUTO_SPEND, hardCap: 100 }, ledger, now };
    return { ledger, first: policedApprover(async () => true, o), covered: coveredSpend(o) };
  }

  it("is refused over the hard ceiling, else written as `flow`; a billing field is not written", async () => {
    const { ledger, covered } = setup();
    expect(await covered(at("fill the card", false, null))).toBe(true);
    expect(await covered(at("press Pay", true, 101))).toBe(false);
    expect(await covered(at("press Pay", true, 100))).toBe(true);
    expect(await covered(at("press Pay", true, null))).toBe(true);
    expect(ledger.records.map((r) => [r.decided, r.allowed, r.amount?.value ?? null])).toEqual([
      ["cap", false, 101],
      ["flow", true, 100],
      ["flow", true, null],
    ]);
  });

  it("one purchase over several buttons counts once; the next one counts too", async () => {
    const { ledger, first, covered } = setup();
    // the checkout's total grows by the tax; Buy, then Confirm, is one purchase
    await first(at("start paying on shop.test: press Checkout (one yes)", false, 18));
    await covered(at("press Buy", true, 20));
    await covered(at("press Confirm", true, 20));
    expect(await spentToday(ledger, now())).toBe(20);
    await covered(at("press Buy", true, 20));
    await covered(at("press Confirm", true, 20));
    expect(await spentToday(ledger, now())).toBe(40);
    await covered(at("press Pay", true, 5));
    expect(await spentToday(ledger, now())).toBe(45);
    // another site's checkout is its own
    await first(at("press Pay", true, 7, "https://other.test/pay"));
    expect(await spentToday(ledger, now())).toBe(52);
  });

  it("the button that got the yes, pressed again, is a second purchase", async () => {
    const { ledger, first, covered } = setup();
    await first(at("start paying on shop.test: press Buy (one yes)", true, 20));
    await covered(at("press Buy", true, 20));
    expect(await spentToday(ledger, now())).toBe(40);
  });
});
