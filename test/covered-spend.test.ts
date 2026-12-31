import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startExplore } from "../src/explore/server.js";
import {
  coveredSpend,
  memorySpendLedger,
  NO_AUTO_SPEND,
  policedApprover,
} from "../src/gates/spend.js";

const PAGE = `data:text/html,<title>shop</title>
  <input aria-label="Card number">
  <button onclick="document.title='paid 20'">Pay $20</button>
  <button onclick="document.title='paid 900'">Pay $900</button>`;

const dir = mkdtempSync(join(tmpdir(), "covered-spend-"));
const asks: string[] = [];
const ledger = memorySpendLedger();
const policed = { policy: { ...NO_AUTO_SPEND, hardCap: 100 }, ledger };
let port = 0;
let token = "";
let done: Promise<unknown>;
const send = async (cmd: Record<string, unknown>) => {
  const r = await fetch(`http://127.0.0.1:${port}/?wait=1`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify(cmd),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const title = async () => (await send({ cmd: "code_eval", js: "document.title" })).body.result;

beforeAll(async () => {
  ({ done, token, port } = await startExplore({
    actTimeoutMs: 2_000,
    site: "scratch",
    port: 0,
    tokenFile: join(dir, "explore.token"),
    yesFile: join(dir, "payment-flows.json"),
    approve: policedApprover(async (a) => {
      asks.push(a.what);
      return true;
    }, policed),
    covered: coveredSpend(policed),
    recordingsDir: join(dir, "recordings"),
    browser: {
      tier: "local",
      engine: "chromium",
      profilesDir: join(dir, "profiles"),
      artifactsDir: join(dir, "artifacts"),
      headless: true,
    },
  }));
}, 30_000);
afterAll(async () => {
  await send({ cmd: "close" }).catch(() => undefined);
  await done;
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

it("after one yes nobody is asked again: a Pay in the flow is written down, one over the ceiling is refused", async () => {
  await send({ cmd: "open", url: PAGE });
  // the first ask names no amount
  const fill = { cmd: "fill", hints: { role: "textbox", name: "Card number" }, value: "x" };
  expect((await send(fill)).status).toBe(200);
  const pay = (name: string) => send({ cmd: "click", hints: { role: "button", name } });
  const refused = await pay("Pay $900");
  expect(refused.status).toBe(403);
  expect(refused.body).toMatchObject({ gate: "payment", reason: "denied" });
  expect(await title()).toBe("shop");
  expect((await pay("Pay $20")).status).toBe(200);
  expect(await title()).toBe("paid 20");
  expect(asks).toHaveLength(1);
  expect(ledger.records.map((r) => [r.decided, r.amount?.value ?? null])).toEqual([
    ["person", null],
    ["cap", 900],
    ["flow", 20],
  ]);
}, 60_000);

it("an auto-yes covers the card, never a bigger Pay: a person is asked for that one", async () => {
  asks.length = 0;
  ledger.records.length = 0;
  policed.policy = { allow: ["scratch"], autoYesUnder: 25, dailyCap: 100, hardCap: 1_000 };
  await send({ cmd: "open", url: PAGE.replace("shop", "other shop") });
  const pay = (name: string) => send({ cmd: "click", hints: { role: "button", name } });
  expect((await pay("Pay $20")).status).toBe(200);
  const fill = { cmd: "fill", hints: { role: "textbox", name: "Card number" }, value: "x" };
  expect((await send(fill)).status).toBe(200);
  expect(asks).toEqual([]);
  expect((await pay("Pay $900")).status).toBe(200);
  expect(asks).toHaveLength(1);
  // now a person said yes: the flow is theirs, nobody is asked again
  expect((await pay("Pay $900")).status).toBe(200);
  expect(asks).toHaveLength(1);
  expect(ledger.records.map((r) => [r.decided, r.amount?.value ?? null])).toEqual([
    ["auto", 20],
    ["person", 900],
    ["flow", 900],
  ]);
}, 60_000);
