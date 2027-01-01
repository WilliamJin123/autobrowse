import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { memoryAudit } from "credvault";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { compile } from "../src/compiler/index.js";
import { memorySink } from "../src/deps/sink.js";
import { fakeDesktop, fakeWindow } from "../src/desktop/types.js";
import {
  journalFileFor,
  pageChange,
  readJournal,
  samePage,
  shortUrl,
  startExplore,
} from "../src/explore/server.js";
import { fileOf, memoryFiles } from "../src/files/store.js";
import type { Charge, Receipt } from "../src/money/charges.js";
import type { Contacts } from "../src/money/profile.js";
import { parseCardLine } from "../src/money/wallet.js";
import { onlyLooked } from "../src/recorder/scripts.js";
import { loadRecording } from "../src/recorder/store.js";
import { clearRun, keepRun } from "../src/runs/capture.js";
import { readRun } from "../src/runs/log.js";
import { shipShots } from "../src/shots/ship.js";
import { sendCut } from "./send-cut.js";

const sink = memorySink();
const desktop = fakeDesktop([
  fakeWindow("w-1", "Settings", "Sharing", [
    ["checkbox", "Remote Login"],
    ["button", "Buy"],
    ["textfield", "Password"],
  ]),
]);

/** A 1x1 PNG as a licence's front: synthetic. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const files = memoryFiles();

const PAGE = `data:text/html,${encodeURIComponent(
  `<label>Domain <input id="d"></label><label>Password <input type="password" id="p"></label><button id="go" onclick="document.title='clicked';this.after(Object.assign(document.createElement('p'),{textContent:'Payment successful'}))">Buy now</button><button id="co" onclick="document.title='checkout'">Checkout</button><input type="submit" id="done" value="Complete Order" onclick="event.preventDefault();document.title='ordered'"><p id="key">sk-ant-minted-key-1234567890abcdefghijklmnopqrstuvwxyz</p>`,
)}`;

describe("shortUrl", () => {
  it("keeps the path, drops a long query, leaves short URLs whole", () => {
    expect(shortUrl("https://a.test/x?y=1")).toBe("https://a.test/x?y=1");
    const oauth = `https://accounts.google.com/signin/oauth/v2/consentsummary?part=${"x".repeat(2000)}`;
    expect(shortUrl(oauth)).toBe("https://accounts.google.com/signin/oauth/v2/consentsummary?…");
    expect(shortUrl(`https://a.test/${"p".repeat(300)}`)).toHaveLength(151);
  });
});

describe("samePage", () => {
  it("ignores the hash and a trailing slash, not the query", () => {
    expect(samePage("https://x.com/compose/post", "https://x.com/compose/post/#a")).toBe(true);
    expect(samePage("https://x.com/a?p=1", "https://x.com/a?p=2")).toBe(false);
    expect(samePage("about:blank", "https://x.com/")).toBe(false);
  });
});

describe("explore mode", () => {
  let dir: string;
  let port: number;
  let done: Promise<void>;
  let token: string;
  /** The person behind the payment gate: says yes, remembers what was asked. */
  const asks: string[] = [];
  let answer: boolean | null = true;
  /** Where placed secrets may land; the test page is a data: URL, so its host is "". */
  let allowHost = (_host: string) => true;
  const audit = memoryAudit();
  // Stripe's public test Visa, never a real card.
  const visa = parseCardLine("4242424242424242 09/30 321 Jane Roe", {
    label: "main",
    kind: "credit",
  });
  const charges: Array<[Charge, Receipt, Contacts?]> = [];
  const send = async (cmd: Record<string, unknown>, wait = false) => {
    const r = await fetch(`http://127.0.0.1:${port}/${wait ? "?wait=1" : ""}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify(cmd),
    });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "explore-"));
    port = 0; // the OS picks; startExplore answers the bound port
    ({ done, token, port } = await startExplore({
      actTimeoutMs: 2_000, // a miss fails fast
      site: "scratch",
      port,
      desktop,
      sink,
      tokenFile: join(dir, "explore.token"),
      yesFile: join(dir, "payment-flows.json"),
      // `code` stands for the code mailed to the address the session typed (WA-1572): synthetic
      secrets: async (name, ask) =>
        name === "minted"
          ? "Placed-Value-77"
          : (name === "code" && ask?.address === "me@uni.example") || name === "code@me@uni.example"
            ? "424242"
            : null,
      secretHosts: (host) => allowHost(host),
      audit,
      profiles: async () => ({ id: "w", name: "Jane Roe", birthday: "1999-04-07", gender: "Male" }),
      cards: async ({ label }) => {
        if (label && label !== "main") throw new Error(`no card "${label}" in the wallet`);
        return { ...visa, tell: { email: "card-owner@x.co" } };
      },
      files,
      charges: async (c, r, tell) => {
        charges.push(tell ? [c, r, tell] : [c, r]);
        return ["email", "text"];
      },
      approve: async (ask) => {
        asks.push(ask.what);
        return answer;
      },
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
    expect(existsSync(join(dir, "explore.token"))).toBe(false); // gone with the session
    await new Promise((r) => setTimeout(r, 500)); // Chrome still flushes its profile
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("leaves the bearer token in an owner-only file for the session's life", async () => {
    const file = join(dir, "explore.token");
    expect(await readFile(file, "utf8")).toBe(token);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    // Beside it, who serves the port (`autobrowse browsers`): idle-closes, so not held.
    const info = JSON.parse(await readFile(join(dir, "explore.json"), "utf8"));
    expect(info).toMatchObject({ port, pid: process.pid, site: "scratch", held: false });
  });

  it("runs page commands one after another, however they arrive", async () => {
    await send({ cmd: "open", url: PAGE });
    const slow = send({
      cmd: "code_eval",
      js: "new Promise(r => setTimeout(() => { window.__order = 'slow'; r('slow') }, 400))",
    });
    const fast = send({ cmd: "code_eval", js: "window.__order" });
    const [a, b] = await Promise.all([slow, fast]);
    expect(a.body.result).toBe("slow");
    expect(b.body.result).toBe("slow"); // the second waited for the first
    // Session controls do not queue: a pause lands even behind a slow act.
    const busy = send({ cmd: "code_eval", js: "new Promise(r => setTimeout(r, 600))" });
    const t0 = Date.now();
    await send({ cmd: "url" });
    expect(Date.now() - t0).toBeLessThan(400);
    await busy;
  });

  it("refuses to place a window on a headless session", async () => {
    const r = await send({ cmd: "window", x: 40, y: 60, w: 800, h: 600 });
    expect(r.status).toBe(500);
    expect(r.body.error).toMatch(/headless.*--headed/);
  });

  it("compacts a long eval answer: TOON, then an even cut, the whole in a file", async () => {
    const small = await send({ cmd: "code_eval", js: "'a b '.repeat(25)" });
    expect(small.body).toEqual({ result: "a b ".repeat(25), page: "data:" });
    // Same-shape rows over the budget as JSON, under it as TOON: nothing left out, no file.
    const rows = await send({
      cmd: "code_eval",
      js: "Array.from({length: 300}, (_, i) => ({id: i, name: 'row ' + i}))",
      limit: 6_000,
    });
    expect(rows.body.format).toBe("toon");
    expect(rows.body.result as string).toMatch(/^\[300\]\{id,name\}:/);
    expect(rows.body.whole).toBeUndefined();
    // Far over: an even cut with each kept row's place, both ends kept, the whole on disk.
    const big = await send({ cmd: "code_eval", js: "Array.from({length: 9000}, (_, i) => ({i}))" });
    const text = big.body.result as string;
    expect(text.length).toBeLessThanOrEqual(20_000);
    expect(text).toMatch(/^\[\d+\]\{_i,i\}:\n {2}0,0\n/);
    expect(text).toContain("8999,8999");
    const whole = big.body.whole as { chars: number; file: string };
    expect(JSON.parse(await readFile(whole.file, "utf8"))).toHaveLength(9000);
    const long = await send({ cmd: "code_eval", js: "'e f '.repeat(6000)" });
    expect((long.body.result as string).length).toBeLessThanOrEqual(20_000);
    expect(long.body.result as string).toMatch(/ …\d+ chars… /);
    const wide = await send({ cmd: "code_eval", js: "'c d '.repeat(7500)", limit: 40_000 });
    expect(wide.body).toEqual({ result: "c d ".repeat(7500), page: "data:" });
  });

  it("takes commands one at a time, journals the ones that work, and saves a compilable recording", async () => {
    const opened = await send({ cmd: "open", url: PAGE });
    // An act answers the URL short; `url` answers it whole.
    expect(opened.body, JSON.stringify(opened.body)).toHaveProperty("url", shortUrl(PAGE));
    expect((await send({ cmd: "url" })).body).toEqual({ url: PAGE });
    const aria = (await send({ cmd: "aria" })).body.aria as string;
    expect(aria).toContain('button "Buy now"');
    expect(aria).toContain('textbox "Domain"');

    const miss = await send({ cmd: "click", hints: { role: "button", name: "Purchase" } });
    expect(miss.status).toBe(500);
    expect(miss.body.error).toMatch(
      /^no element matches \{"role":"button".* after \d+ s; pick one from marks$/,
    );

    await send({ cmd: "fill", hints: { role: "textbox", name: "Domain" }, value: "x.com" });
    await send({
      cmd: "fill",
      hints: { role: "textbox", name: "Password" },
      value: "hunter2hunter2",
    });
    // A secret by name: the page gets the value, the socket and the journal never do.
    const placed = await send({
      cmd: "place",
      hints: { role: "textbox", name: "Domain" },
      secret: "minted",
    });
    expect(placed.body).toMatchObject({ ok: true, secret: "minted" });
    expect(
      (await send({ cmd: "code_eval", js: "document.querySelector('#d').value" })).body.result,
    ).toBe("Placed-Value-77");
    const unknown = await send({ cmd: "place", hints: { css: "#d" }, secret: "nope" });
    expect(unknown.status).toBe(500);
    expect(unknown.body.error).toMatch(/nope is not available now/);
    expect(unknown.body.error).toMatch(/no flag gives "nope"/);
    // A page off the bound hosts never gets the value; the refusal is in the ledger, the value is not.
    allowHost = () => false;
    await send({ cmd: "fill", hints: { css: "#d" }, value: "" });
    const leak = await send({ cmd: "place", hints: { css: "#d" }, secret: "minted" });
    expect(leak.status).toBe(500);
    expect(leak.body.error).toMatch(/scratch's minted is not typed on .*SIGNUP_ALSO_HOSTS/);
    expect(
      (await send({ cmd: "code_eval", js: "document.querySelector('#d').value" })).body.result,
    ).toBe("");
    allowHost = () => true;
    const uses = await audit.recent();
    expect(uses.map((u) => [u.by, u.allowed])).toEqual([
      ["place minted", true],
      ["place minted", false],
    ]);
    expect(JSON.stringify(uses)).not.toContain("Placed-Value-77");
    // "Buy now" spends: over the socket the person is asked once (202) and the same
    // command comes back after the reply; a no leaves the page untouched.
    const buy = { cmd: "click", hints: { role: "button", name: "Buy now" } };
    answer = false;
    const asked = await send(buy);
    expect(asked.status).toBe(202);
    expect(asked.body).toMatchObject({ gate: "payment", reason: "asked" });
    const refused = await send(buy);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ gate: "payment", reason: "denied" });
    expect((await send({ cmd: "code_eval", js: "document.title" })).body.result).not.toBe(
      "clicked",
    );
    // Silence is not a no: it says so, and the next send asks again.
    answer = null;
    expect((await send(buy)).status).toBe(202);
    const silent = await send(buy);
    expect(silent.status).toBe(403);
    expect(silent.body).toMatchObject({ gate: "payment", reason: "no-answer" });
    answer = true;
    // `?wait=1` holds the request until the answer: one request, the act done on a yes.
    expect((await send(buy, true)).status).toBe(200);
    expect((await send({ cmd: "code_eval", js: "document.title" })).body.result).toBe("clicked");
    expect(asks).toHaveLength(3); // once per answer (the no, the silence, then the yes); the missing "Purchase" asked nobody
    expect(asks[1]).toMatch(/^start paying on .*: press "Buy now", which spends \(one yes covers/);
    // The yes-and-click is a charge: told with the page it landed on as the receipt.
    expect(charges).toHaveLength(1);
    expect(charges[0]?.[0]).toMatchObject({
      site: "scratch",
      what: 'press "Buy now", which spends',
      card: "the card the site keeps (ending not known here)",
      outcome: "charged", // the page says paid; an unclear page is told nothing
    });
    expect(charges[0]?.[1].text).toContain("Buy now");
    expect(charges[0]?.[1].text).not.toContain("sk-ant-minted"); // masked like any transcript
    expect(charges[0]?.[1].png?.length).toBeGreaterThan(100);
    // A css-only click is judged by the button's own words: "Checkout" is no charge, "Complete
    // Order" (an input's value) is one; the yes above covers both (one yes per payment flow).
    expect((await send({ cmd: "click", hints: { css: "#co" } }, true)).status).toBe(200);
    expect(charges).toHaveLength(1);
    expect((await send({ cmd: "click", hints: { css: "#done" } }, true)).status).toBe(200);
    expect((await send({ cmd: "code_eval", js: "document.title" })).body.result).toBe("ordered");
    expect(asks).toHaveLength(3);
    expect(charges).toHaveLength(2);

    // A popup (an OAuth window) is listed and switched to; closing it returns to the main page.
    await send({ cmd: "code_eval", js: 'window.open("about:blank", "pop")' });
    await new Promise((r) => setTimeout(r, 500));
    const pages = (await send({ cmd: "pages" })).body.pages as Array<{ index: number }>;
    expect(pages).toHaveLength(2);
    expect((await send({ cmd: "page", index: 1 })).body).toHaveProperty("url", "about:blank");
    expect((await send({ cmd: "pages" })).body.pages).toMatchObject([
      { active: false },
      { active: true },
    ]);
    await send({ cmd: "code_eval", js: "window.close()" });
    await new Promise((r) => setTimeout(r, 300));
    expect((await send({ cmd: "pages" })).body.pages).toMatchObject([{ active: true }]);
    // A tab a command opened and the agent left closes when it goes back to the main page.
    await send({ cmd: "code_eval", js: 'window.open("about:blank", "left")' });
    await new Promise((r) => setTimeout(r, 500));
    await send({ cmd: "page", index: 1 });
    expect((await send({ cmd: "page", index: "main" })).body).toHaveProperty("closedTabs", 1);
    expect((await send({ cmd: "pages" })).body.pages).toHaveLength(1);
    expect((await send({ cmd: "page", index: 5 })).status).toBe(500);

    const bad = await send({ cmd: "nope" });
    expect(bad.status).toBe(400);
    const noToken = await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body: "{}" });
    expect(noToken.status).toBe(401);
    // nth picks among matches; css is the explicit last resort
    expect((await send({ cmd: "count", hints: { role: "textbox" } })).body.count).toBe(2);
    expect(
      (await send({ cmd: "code_eval", js: "document.querySelector('#p').value" })).body.result,
    ).toBe("hunter2hunter2");

    // A minted secret goes to the sink; the journal and the socket never carry it.
    const kept = await send({ cmd: "keep", hints: { css: "#key" }, env: "TEST_MINTED_KEY" });
    expect(kept.body).toEqual({ env: "TEST_MINTED_KEY", length: 54 });
    expect(sink.values.TEST_MINTED_KEY).toMatch(/^sk-ant-minted-key-/);
    // The same value again is no replace. Another value under the name: asked, nothing written,
    // nothing journaled, until the same command comes back with the yes.
    expect(
      (await send({ cmd: "keep", hints: { css: "#key" }, env: "TEST_MINTED_KEY" })).body,
    ).toEqual({ env: "TEST_MINTED_KEY", length: 54 });
    sink.values.TEST_HELD = "live-token-1";
    // A yes sent before any question is asked anyway: the answer is the question.
    const keepHeld = { cmd: "keep", hints: { css: "#key" }, env: "TEST_HELD" };
    const notKept = await send({ ...keepHeld, confirm: true });
    expect(notKept.body).toMatchObject({
      ok: false,
      kept: false,
      held: { env: "TEST_HELD", length: 12 },
    });
    expect(notKept.body.question).toContain("Nothing was written");
    expect(notKept.body.question).toContain("TEST_HELD in the store: 12 chars");
    expect(notKept.body.question).toContain("Is that intended?");
    expect(notKept.body.question).toContain('"confirm":true');
    expect(JSON.stringify(notKept.body)).not.toContain("live-token-1");
    expect(sink.values.TEST_HELD).toBe("live-token-1");
    // Without the yes it asks again.
    expect((await send(keepHeld)).body.ok).toBe(false);
    expect(sink.values.TEST_HELD).toBe("live-token-1");
    expect((await send({ ...keepHeld, confirm: true })).body).toEqual({
      env: "TEST_HELD",
      length: 54,
      replaced: true,
    });
    expect(sink.values.TEST_HELD).toMatch(/^sk-ant-minted-key-/);

    // Desktop acts share the session and the journal; looking is not journaled, typed secrets are hidden.
    const wins = (await send({ cmd: "os", act: { op: "windows" } })).body;
    expect(JSON.stringify(wins)).toContain('"title":"Sharing"');
    const tree = (await send({ cmd: "os", act: { op: "snapshot", window: "w-1" } })).body
      .tree as string;
    expect(tree).toContain('checkbox "Remote Login" @s1:e1');
    expect((await send({ cmd: "os", act: { op: "click", ref: "@s1:e1" } })).body).toEqual({
      ok: true,
    });
    expect((await send({ cmd: "os", act: { op: "click", ref: "@s9:e1" } })).status).toBe(500);
    await send({ cmd: "os", act: { op: "type", ref: "@s1:e3", secret: "minted" } });
    await send({ cmd: "os", act: { op: "shell", command: "true" } });
    const acted = () => desktop.calls.filter((c) => c.call !== "shot").map((c) => c.call);
    expect(acted()).toEqual(["click", "type", "shell"]);
    // A desktop "Buy" is gated like the page's: asked, refused on a no, done on a yes.
    const osBuy = { cmd: "os", act: { op: "click", ref: "@s1:e2" } };
    answer = false;
    expect((await send(osBuy)).body).toMatchObject({ gate: "payment", reason: "asked" });
    expect((await send(osBuy)).status).toBe(403);
    expect(acted()).toHaveLength(3);
    answer = true;
    expect((await send(osBuy, true)).status).toBe(200);
    expect(desktop.calls.at(-1)).toMatchObject({ call: "click", node: "Buy" });
    expect(asks.at(-1)).toMatch(
      /^start paying on app:Settings: press "Buy", which spends in Settings \(one yes/,
    );

    const saved = await send({ cmd: "save", name: "buy" });
    expect(saved.body.actions).toBe(16); // the ordering test's open is journaled too; a refused keep is not
    const rec = await loadRecording(join(dir, "recordings"), "buy");
    // (the page's own data: URL holds the fixture; the acts must not)
    expect(JSON.stringify(rec.actions.map(({ url: _u, ...a }) => a))).not.toContain(
      "sk-ant-minted",
    );
    const did = rec.actions.filter((a) => !onlyLooked(a));
    expect(did.map((a) => a.kind)).toEqual([
      "navigate",
      "navigate",
      "input",
      "input",
      "input",
      "input",
      "click",
      "click",
      "click",
      "keep",
      "keep",
      "keep",
      "desktop",
      "desktop",
      "desktop",
      "desktop",
    ]);
    const typed = did[13];
    expect(
      typed?.kind === "desktop" && typed.redacted && typed.op.op === "type" && typed.op.secret,
    ).toBe("minted");
    const pw = did[3];
    expect(pw?.kind === "input" && pw.value).toBe("<redacted>");
    const placedAct = did[4];
    expect(placedAct?.kind === "input" && placedAct.redacted && placedAct.value).toBe("<redacted>");
    expect(JSON.stringify(rec.actions)).not.toContain("Placed-Value");
    const compiled = await compile(rec);
    expect(compiled.outline.steps.length).toBeGreaterThan(0);
  }, 60_000);

  it("puts a card on a page after one yes per card and host", async () => {
    // (a new flow: the first test's yes covers PAGE itself)
    await send({ cmd: "open", url: `${PAGE}#card` });
    // The site prefilled its login email where the receipt goes.
    await send({
      cmd: "code_eval",
      js: `document.body.insertAdjacentHTML("beforeend", '<label>Email <input type="email" id="em" value="login@site.co"></label>')`,
    });
    answer = true;
    // A card field: one yes per card and host, then each field lands; the value never crosses the socket.
    const number = await send(
      { cmd: "place", hints: { role: "textbox", name: "Domain" }, secret: "card.number" },
      true,
    );
    expect(number.body).toMatchObject({ ok: true, secret: "card.number", billing: ["email"] });
    expect((await send({ cmd: "code_eval", js: "em.value" })).body.result).toBe("card-owner@x.co");
    expect(asks.at(-1)).toMatch(/^start paying on .*: put main: Visa credit ••4242 on /);
    await send({ cmd: "place", hints: { css: "#p" }, secret: "card@main.cvc" }, true);
    expect(asks.filter((a) => a.includes("put main"))).toHaveLength(1);
    expect((await send({ cmd: "code_eval", js: "[d.value, p.value].join(' ')" })).body.result).toBe(
      "4242424242424242 321",
    );
    const other = await send({ cmd: "place", hints: { css: "#p" }, secret: "card@debit.cvc" });
    expect(other.body.error).toMatch(/no card "debit"/);
    const cardUses = (await audit.recent()).filter((u) => u.by.startsWith("place card"));
    expect(cardUses.map((u) => u.allowed)).toEqual([true, true, false]);
    expect(JSON.stringify(cardUses)).not.toContain("4242424242424242");
    // Its charge is told to the card's own contacts, and the flow's yes covers the pay click.
    const asked = asks.length;
    await send({ cmd: "click", hints: { role: "button", name: "Buy now" } }, true);
    expect(asks).toHaveLength(asked);
    expect(charges.at(-1)?.[0].card).toMatch(/Visa credit ending 4242/);
    expect(charges.at(-1)?.[2]).toEqual({ email: "card-owner@x.co" });
  });
  it("uploads a paper from memory after one yes per file and host", async () => {
    await files.put(
      await fileOf(PNG, {
        name: "licence-front",
        kind: "paper",
        id: "drivers-licence",
        side: "front",
      }),
      PNG,
    );
    await send({
      cmd: "open",
      url: `data:text/html,${encodeURIComponent('<label>ID <input type="file" id="f"></label>')}`,
    });
    answer = true;
    const up = await send(
      { cmd: "upload", hints: { css: "#f" }, files: ["file:licence-front"] },
      true,
    );
    expect(up.status).toBe(200);
    expect(asks.at(-1)).toBe(
      "upload licence-front: paper drivers-licence front, png 0 KB; drivers-licence front to this page",
    );
    expect(
      (await send({ cmd: "code_eval", js: "[f.files[0].name, f.files[0].size].join(' ')" })).body
        .result,
    ).toBe(`drivers-licence-front.png ${PNG.length}`);
    const asked = asks.length;
    await send({ cmd: "upload", hints: { css: "#f" }, files: ["file:licence-front"] }, true);
    expect(asks).toHaveLength(asked);
    const missing = await send({ cmd: "upload", hints: { css: "#f" }, files: ["file:passport"] });
    expect(missing.body.error).toMatch(/no file passport/);
    const old = await send({ cmd: "upload", hints: { css: "#f" }, files: ["paper:licence-front"] });
    expect(old.body.error).toMatch(/is now file:licence-front/);
    const mixed = await send({
      cmd: "upload",
      hints: { css: "#f" },
      files: ["file:licence-front", "/tmp/x.png"],
    });
    expect(mixed.body.error).toMatch(/separate uploads/);
    const uses = (await audit.recent()).filter((u) => u.credential === "file:licence-front");
    expect(uses.map((u) => u.allowed)).toEqual([true, true]);
    const paperText = await send({ cmd: "read_file", name: "licence-front" });
    expect(paperText.body).toMatchObject({ text: null, why: "no text: an ID document" });
  });
  it("a doc uploads with no yes, and read_file gives its text", async () => {
    const resume = Buffer.from("# Resume\n\nSynthetic Person. Worked at Example Co, 2024-2026.\n");
    await files.put(
      await fileOf(resume, {
        name: "resume",
        kind: "doc",
        note: "a test resume",
        filename: "r.md",
      }),
      resume,
    );
    await send({
      cmd: "open",
      url: `data:text/html,${encodeURIComponent('<input type="file" id="f">')}`,
    });
    const asked = asks.length;
    answer = null; // nobody would answer: a doc needs no yes
    const up = await send({ cmd: "upload", hints: { css: "#f" }, files: ["file:resume"] });
    answer = true;
    expect(up.status).toBe(200);
    expect(asks).toHaveLength(asked);
    expect(
      (await send({ cmd: "code_eval", js: "[f.files[0].name, f.files[0].type].join(' ')" })).body
        .result,
    ).toBe("resume.md text/markdown");
    const listed = await send({ cmd: "files" });
    expect(listed.body.files).toContainEqual({
      name: "resume",
      kind: "doc",
      type: "md",
      size: "0 KB",
      note: "a test resume",
    });
    expect(JSON.stringify(listed.body)).not.toContain("Example Co");
    const read = await send({ cmd: "read_file", name: "resume" });
    expect(read.body).toMatchObject({ name: "resume", note: "a test resume" });
    expect(read.body.text).toContain("Worked at Example Co");
    // Over the limit: compacted, never cut mid-text; the whole kept in a file.
    const cut = await send({ cmd: "read_file", name: "resume", limit: 40 });
    expect(cut.body.text).toMatch(/^# Resume/);
    const whole = cut.body.whole as { file: string };
    expect(await readFile(whole.file, "utf8")).toContain("Worked at Example Co");
    const uses = (await audit.recent()).filter((u) => u.credential === "file:resume");
    expect(uses.map((u) => u.by)).toEqual(["upload file:resume", "read_file", "read_file"]);
  });
  it("an act answers what changed on the page; a batch runs in order and stops at the first failure", async () => {
    const grow = `data:text/html,${encodeURIComponent(
      `<input id="q" placeholder="Name"><button onclick="this.after(Object.assign(document.createElement('button'),{textContent:'Confirm '+q.value}))">Add</button>`,
    )}`;
    const opened = await send({ cmd: "open", url: grow });
    expect((opened.body.changed as { added: string[] }).added.join("\n")).toMatch(/text=Add/);
    const one = await send({ cmd: "click", hints: { role: "button", name: "Add" } });
    expect(one.body.changed).toEqual({ added: ["button text=Confirm"], gone: 0 });

    const both = await send({
      cmd: "batch",
      cmds: [
        { cmd: "fill", hints: { placeholder: "Name" }, value: "Ada" },
        { cmd: "click", hints: { role: "button", name: "Add" } },
        { cmd: "click", hints: { role: "button", name: "Nowhere" } },
        { cmd: "click", hints: { role: "button", name: "Add" } },
      ],
    });
    expect(both.status).toBe(200);
    expect(both.body.done).toHaveLength(2);
    expect(both.body.failed).toMatchObject({ at: 2, cmd: "click" });
    expect(both.body.changed).toEqual({
      added: ["button text=Confirm Ada"],
      gone: 0,
      changed: ["input id=q placeholder=Name: [empty] -> [filled]"],
    });

    const bad = await send({ cmd: "batch", cmds: [{ cmd: "url" }, { cmd: "close" }] });
    expect(bad.body.error).toMatch(/batch\[1\]: close cannot be batched/);
  }, 60_000);

  it("type after a click is that control's input; a stepper's second press is journaled as again", async () => {
    const page = `data:text/html,${encodeURIComponent(
      `<input id="w" aria-label="Where"><button onclick="n.textContent=(++window.k)+' guests'">Increase</button><div role="button" id="n">0 guests</div><button>Still</button><button id="m" aria-expanded="false" onclick="m.setAttribute('aria-expanded', String(m.getAttribute('aria-expanded')==='false'))">Menu</button><script>window.k=0</script>`,
    )}`;
    await send({ cmd: "open", url: page });
    await send({ cmd: "click", hints: { role: "textbox", name: "Where" } });
    expect((await send({ cmd: "type", text: "Lisbon" })).body).not.toHaveProperty("journaled");
    await send({ cmd: "click", hints: { role: "button", name: "Increase" } });
    await send({ cmd: "click", hints: { role: "button", name: "Increase" } });
    await send({ cmd: "click", hints: { role: "button", name: "Still" } });
    await send({ cmd: "click", hints: { role: "button", name: "Still" } });
    await send({ cmd: "click", hints: { role: "button", name: "Menu" } });
    await send({ cmd: "click", hints: { role: "button", name: "Menu" } });
    const { actions } = (await send({ cmd: "journal", last: 7 })).body as {
      actions: Array<{ kind: string; value?: string; again?: boolean; target: { name?: string } }>;
    };
    expect(actions.map((a) => [a.kind, a.target.name, a.value ?? a.again ?? null])).toEqual([
      ["input", "Where", "Lisbon"],
      ["click", "Increase", null],
      // The guest count changed: a second press, not a retry.
      ["click", "Increase", true],
      ["click", "Still", null],
      // Nothing changed: a retry, which the compiler collapses.
      ["click", "Still", null],
      ["click", "Menu", null],
      // It opened, though no control came or went: a second press closes it.
      ["click", "Menu", true],
    ]);
    // No click before it: typed, not journaled.
    await send({ cmd: "open", url: page });
    expect((await send({ cmd: "type", text: "x" })).body).toMatchObject({ journaled: false });
  }, 60_000);

  it("reload loads the page again and journals nothing (WA-1543)", async () => {
    await send({ cmd: "open", url: PAGE });
    const count = async () =>
      ((await send({ cmd: "journal" })).body as { actions: unknown[] }).actions.length;
    const before = await count();
    const r = (await send({ cmd: "reload" })).body as { url: string };
    expect(r.url.startsWith("data:text/html")).toBe(true);
    expect(await count()).toBe(before);
  });

  it("marks: numbers the controls in view, acts on one by its hints, and redraws when stale", async () => {
    const rows = `data:text/html,${encodeURIComponent(
      `<div>Row A <button onclick="document.title='a'">Save</button></div><div>Row B <button onclick="document.title='b'"><span>Save</span></button></div><div onclick="document.title='card'" style="cursor:pointer">Open card</div><button style="display:none">Hidden</button>`,
    )}`;
    await send({ cmd: "open", url: rows });
    const taken = (await send({ cmd: "marks" })).body as {
      file: string;
      marks: Array<{ n: number; role: string | null; name: string | null }>;
    };
    expect(statSync(taken.file).size).toBeGreaterThan(0);
    // Top to bottom; the span inside a button is the button's press; a hidden control has no mark.
    expect(taken.marks.map((m) => [m.role, m.name])).toEqual([
      ["button", "Save"],
      ["button", "Save"],
      [null, null],
    ]);
    // The boxes are gone once the picture is taken.
    const html = (await send({ cmd: "code_eval", js: "document.body.innerHTML" })).body;
    expect(JSON.stringify(html)).not.toMatch(/-layer/);

    const second = taken.marks[1] as { n: number };
    await send({ cmd: "click", hints: { mark: second.n } });
    expect((await send({ cmd: "code_eval", js: "document.title" })).body.result).toBe("b");
    const card = taken.marks[2] as { n: number };
    await send({ cmd: "click", hints: { mark: card.n } });
    expect((await send({ cmd: "code_eval", js: "document.title" })).body.result).toBe("card");
    const { actions } = (await send({ cmd: "journal", last: 2 })).body as {
      actions: Array<{ kind: string; target: Record<string, unknown> }>;
    };
    // Replayable: the control's own hints and its place among their matches, never a point.
    expect(actions[0]?.target).toMatchObject({ role: "button", name: "Save", nth: 1 });
    expect(actions[1]?.target).toMatchObject({ tag: "div", text: "Open card" });
    for (const a of actions) expect(a.target).not.toHaveProperty("mark");

    // A new page: the old marks are stale, and the answer is a fresh picture.
    await send({ cmd: "open", url: rows });
    const stale = await send({ cmd: "click", hints: { mark: second.n } });
    expect(stale.status).toBe(500);
    expect(stale.body.error).toMatch(/stale/);
    expect((stale.body.marks as { marks: unknown[] }).marks).toHaveLength(3);
    // A name the page lacks: the miss answers with the picture too.
    const miss = await send({ cmd: "click", hints: { role: "button", name: "Nowhere" } });
    expect(miss.status).toBe(500);
    expect(miss.body.hint).toMatch(/mark/);
    expect((miss.body.marks as { marks: unknown[] }).marks).toHaveLength(3);
  }, 60_000);

  it("marks: a control in an iframe gets a number in page order and acts through its frame", async () => {
    // The explore browser here loads no second server as a frame; test/frames.test.ts marks a
    // cross-site one.
    const box = `<span role="checkbox" aria-checked="false" tabindex="0" aria-label="Agree" onclick="this.setAttribute('aria-checked','true')" style="display:inline-block;width:24px;height:24px;border:1px solid"></span>`;
    const page = `data:text/html,${encodeURIComponent(
      `<button style="display:block;margin-top:100px">Top</button><iframe id="widget" style="display:block" width="300" height="80" srcdoc="${box.replaceAll('"', "&quot;")}"></iframe><button>Bottom</button>`,
    )}`;
    await send({ cmd: "open", url: page });
    const taken = (await send({ cmd: "marks" })).body as {
      marks: Array<{ n: number; role: string | null; name: string | null }>;
    };
    // The frame's offset is added: the checkbox sits between the page's buttons, not above them.
    expect(taken.marks.map((m) => m.name)).toEqual(["Top", "Agree", "Bottom"]);
    const agree = taken.marks[1] as { n: number };
    await send({ cmd: "click", hints: { mark: agree.n } });
    const { actions } = (await send({ cmd: "journal", last: 1 })).body as {
      actions: Array<{ target: Record<string, unknown> }>;
    };
    expect(actions[0]?.target).toMatchObject({
      role: "checkbox",
      name: "Agree",
      frame: "iframe#widget",
    });
    const { aria } = (await send({ cmd: "aria" })).body as { aria: string };
    expect(aria).toMatch(/checkbox "Agree" \[checked\]/);
  }, 60_000);

  it("aria refs act as hints, in the page and in a frame; since answers only the change", async () => {
    const inner = `<button onclick="document.title='inner'">Inner</button>`;
    const page = `data:text/html,${encodeURIComponent(
      `<button onclick="this.after(Object.assign(document.createElement('button'),{textContent:'Added'}));document.title='outer'">Outer</button><iframe id="w" srcdoc="${inner.replaceAll('"', "&quot;")}"></iframe>`,
    )}`;
    await send({ cmd: "open", url: page });
    // the srcdoc frame loads a moment after the page
    let aria = "";
    for (let i = 0; i < 20 && !/Inner/.test(aria); i++) {
      if (i) await new Promise((r) => setTimeout(r, 100));
      aria = ((await send({ cmd: "aria" })).body as { aria: string }).aria;
    }
    // page text inside the session's fence
    expect(aria).toMatch(/^<<page [0-9a-f]{12} data:>>\n/);
    expect(aria).toMatch(/\n<<end [0-9a-f]{12}>>$/);
    // a ref names its frame (`f12e2`); the main frame's too after other pages
    const outer = /button "Outer" \[ref=((?:f\d+)?e\d+)\]/.exec(aria)?.[1];
    const framed = /button "Inner" \[ref=((?:f\d+)?e\d+)\]/.exec(aria)?.[1];
    expect(outer && framed).toBeTruthy();
    await send({ cmd: "click", hints: { ref: outer } });
    expect((await send({ cmd: "code_eval", js: "document.title" })).body.result).toBe("outer");
    const { since } = (await send({ cmd: "aria", since: true })).body as {
      since: { added: string[]; gone: number };
    };
    expect(since.added.join("\n")).toMatch(/button "Added"/);
    expect(since.gone).toBe(0);
    // a plain snapshot between (meter, watch) replaces the stored ai one: refs still hold
    await send({ cmd: "aria", refs: false });
    await send({ cmd: "click", hints: { ref: framed } });
    const { actions } = (await send({ cmd: "journal", last: 2 })).body as {
      actions: Array<{ target: Record<string, unknown> }>;
    };
    // journaled as the control's own hints, never the ref
    expect(actions[0]?.target).toMatchObject({ role: "button", name: "Outer" });
    expect(actions[1]?.target).toMatchObject({ name: "Inner", frame: "iframe#w" });
    expect(actions[1]?.target).not.toHaveProperty("ref");
    const stale = await send({ cmd: "click", hints: { ref: "e9999" } });
    expect(JSON.stringify(stale.body)).toMatch(/ref e9999 is stale/);
    // snapshot since: nothing changed, nothing sent
    await send({ cmd: "snapshot" });
    expect((await send({ cmd: "snapshot", since: true })).body).toMatchObject({
      since: { added: [], gone: 0 },
    });
  }, 60_000);

  it("screenshot ifChanged keeps the last file when the page looks the same", async () => {
    await send({ cmd: "open", url: "data:text/html,<p>still</p>" });
    const first = (await send({ cmd: "screenshot" })).body as { file: string };
    const same = (await send({ cmd: "screenshot", ifChanged: true })).body;
    expect(same).toMatchObject({ file: first.file, unchanged: true, diff: 0 });
    await send({ cmd: "code_eval", js: "document.body.style.background = 'black'" });
    const moved = (await send({ cmd: "screenshot", ifChanged: true })).body as {
      file: string;
      diff: number;
    };
    expect(moved.file).not.toBe(first.file);
    expect(moved.diff).toBeGreaterThan(0.5);
  }, 60_000);

  it("reads a list as rows with the driver's code and journals the op a walk replays", async () => {
    const list = `data:text/html,${encodeURIComponent(
      "<ul><li><b>Acme</b> <a href='https://acme.test/'>site</a></li><li><b>Globex</b></li></ul>",
    )}`;
    await send({ cmd: "open", url: list });
    const records = {
      cmd: "records",
      as: "firms",
      goal: "firms on the list",
      fields: [
        { key: "name", says: "the firm" },
        { key: "site", says: "its link", optional: true },
      ],
    };
    const code = `return [...root.querySelectorAll("li")].map((li) => ({
      name: li.querySelector("b").textContent, site: li.querySelector("a")?.href }));`;
    const got = await send({ ...records, code });
    expect(got.body).toMatchObject({ as: "firms", rows: 2, min: 1 });
    expect(got.body.first).toContain('"site":"https://acme.test/"');
    const { actions } = (await send({ cmd: "journal", last: 1 })).body as {
      actions: Array<{ kind: string; op?: { kind: string; key: string; code: string } }>;
    };
    expect(actions[0]).toMatchObject({
      kind: "records",
      op: { kind: "records", key: "name", code },
    });
    // No code and no model: refused, nothing journaled.
    expect((await send(records)).body.error).toMatch(/send `code`/);
    expect((await send({ ...records, code: "return [];" })).body.error).toMatch(/no rows/);
  }, 60_000);

  it("journals a cut mark, a script that acts and a download; a script that only looks is not an act", async () => {
    const server = createServer((req, res) => {
      if (req.url === "/file")
        res.writeHead(200, {
          "content-type": "text/plain; charset=utf-8",
          "content-disposition": 'attachment; filename="../notes.txt"',
        });
      else res.writeHead(200, { "content-type": "text/html" });
      res.end(
        req.url === "/file"
          ? "the file"
          : "<a href='/file'>Notes</a><button onclick=\"document.title='hit'\">Go</button>",
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      await send({ cmd: "open", url: `${base}/` });
      const before = ((await send({ cmd: "journal" })).body as { total: number }).total;
      expect((await send({ cmd: "cut", name: "Bad Name" })).status).toBe(400);
      await send({ cmd: "cut", name: "dropbox" });
      await send({ cmd: "code_eval", js: "document.title" });
      await send({ cmd: "code_eval", js: "document.querySelector('button').click()" });
      expect((await send({ cmd: "code_eval", js: "document.title" })).body.result).toBe("hit");
      const got = (await send({ cmd: "download", as: "notes", hints: { text: "Notes" } })).body;
      expect(got).toMatchObject({ as: "notes", bytes: 8, type: "text/plain" });
      expect(await readFile(got.file as string, "utf8")).toBe("the file");
      expect(got.file).toMatch(/downloads\/notes-_notes\.txt$/);
      const { actions } = (await send({ cmd: "journal", last: 3 })).body as {
        actions: Array<Record<string, unknown>>;
      };
      expect(actions).toMatchObject([
        { kind: "cut", name: "dropbox" },
        {
          kind: "code_eval",
          target: null,
          js: "document.querySelector('button').click()",
          does: "acts",
          got: { empty: true },
        },
        { kind: "download", target: { text: "Notes" }, href: null, as: "notes" },
      ]);
      expect(((await send({ cmd: "journal" })).body as { total: number }).total).toBe(before + 3);
    } finally {
      server.close();
    }
  }, 60_000);

  it("scroll wheels the page, answers the room left, journals the scroll; dy 0 is refused", async () => {
    await send({
      cmd: "open",
      url: "data:text/html,<p>top</p><div style='height:4000px'></div><p>end</p>",
    });
    expect((await send({ cmd: "scroll", dy: 0 })).status).toBe(400);
    const got = (await send({ cmd: "scroll", dy: 600 })).body as {
      scroll: { above: number; below: number };
      moved: number;
      changed: unknown;
    };
    expect(got.moved).toBeGreaterThan(300);
    expect(got.scroll.above).toBeGreaterThan(300);
    expect(got.scroll.below).toBeGreaterThan(0);
    expect(got).toHaveProperty("changed");
    const back = (await send({ cmd: "scroll", dy: -2000 })).body as {
      scroll: { above: number };
      moved: number;
    };
    expect(back.scroll.above).toBe(0);
    // the top came first: it moved back only as far as it had gone
    expect(back.moved).toBe(-got.moved);
    const { actions } = (await send({ cmd: "journal", last: 2 })).body as {
      actions: Array<Record<string, unknown>>;
    };
    expect(actions).toMatchObject([
      { kind: "scroll", dy: 600, moved: got.moved },
      { kind: "scroll", dy: -2000, moved: back.moved },
    ]);
  }, 30_000);

  it("WA-1551: a page-point click lands on a canvas and journals its element; double, shift, sideways and zoom", async () => {
    await send({
      cmd: "open",
      url: `data:text/html,${encodeURIComponent(
        `<body style="margin:0"><canvas id="board" width="300" height="200" style="display:block"></canvas><div style="height:3000px"></div><script>
        window.log=[];const b=document.getElementById('board');
        b.addEventListener('click',e=>log.push(['click',e.offsetX,e.offsetY,e.detail,e.shiftKey]));
        b.addEventListener('dblclick',()=>log.push(['dbl']));
        b.addEventListener('wheel',e=>{e.preventDefault();log.push(['wheel',Math.sign(e.deltaX),Math.sign(e.deltaY),e.ctrlKey||e.metaKey])},{passive:false});
        </script>`,
      )}`,
    });
    expect((await send({ cmd: "click" })).status).toBe(400); // neither hints nor at
    expect((await send({ cmd: "click", at: { x: 120, y: 80 } })).status).toBe(200);
    expect((await send({ cmd: "click", at: { x: 30, y: 40 }, count: 2 })).status).toBe(200);
    expect((await send({ cmd: "click", at: { x: 60, y: 50 }, modifiers: ["Shift"] })).status).toBe(
      200,
    );
    expect((await send({ cmd: "scroll", dx: 240, at: { x: 150, y: 100 } })).status).toBe(200);
    expect(
      (
        await send({
          cmd: "scroll",
          dy: -120,
          at: { x: 150, y: 100 },
          modifiers: ["ControlOrMeta"],
        })
      ).status,
    ).toBe(200);
    const log = (await send({ cmd: "code_eval", js: "window.log" })).body.result as unknown[][];
    expect(log[0]).toEqual(["click", 120, 80, 1, false]);
    expect(log.filter((e) => e[0] === "dbl")).toHaveLength(1);
    expect(log).toContainEqual(["click", 60, 50, 1, true]);
    const wheels = log.filter((e) => e[0] === "wheel");
    expect(wheels.some((e) => e[1] === 1 && e[3] === false)).toBe(true); // sideways
    expect(wheels.some((e) => e[2] === -1 && e[3] === true)).toBe(true); // a zoom
    const { actions } = (await send({ cmd: "journal", last: 5 })).body as {
      actions: Array<Record<string, unknown>>;
    };
    expect(actions).toMatchObject([
      { kind: "click", target: { tag: "canvas" }, at: { x: 120, y: 80 }, point: { x: 120, y: 80 } },
      { kind: "click", target: { tag: "canvas" }, at: { x: 30, y: 40 }, count: 2 },
      { kind: "click", modifiers: ["Shift"] },
      { kind: "scroll", dx: 240, at: { x: 150, y: 100 } },
      { kind: "scroll", dy: -120, modifiers: ["ControlOrMeta"] },
    ]);
  }, 30_000);

  it("WA-1572: a code field is named once with its place; a bare code is the typed address's; a mailed code lands on any host", async () => {
    const opened = (
      await send({
        cmd: "open",
        url: `data:text/html,${encodeURIComponent(
          `<title>Navy Federal Careers</title><label>Email <input id="e"></label><label>Verification code <input id="c" autocomplete="one-time-code"></label><label>Promo code <input id="p"></label>`,
        )}`,
      })
    ).body as { oneTimeCode?: { next: string } };
    // no address typed yet: name it
    expect(opened.oneTimeCode?.next).toContain('"secret":"code@<the address the site sent it to>"');
    const filled = (await send({ cmd: "fill", hints: { css: "#e" }, value: "me@uni.example" }))
      .body as { oneTimeCode?: { seen: string; next: string } };
    expect(filled.oneTimeCode?.seen).toMatch(/one-time code/);
    expect(filled.oneTimeCode?.next).toContain('"secret":"code"');
    // said once per page and field
    const again = (await send({ cmd: "click", hints: { css: "#e" } })).body;
    expect(again).not.toHaveProperty("oneTimeCode");
    allowHost = () => false; // the session's hosts refuse; a mailed code lands anyway (William 12-05)
    try {
      expect((await send({ cmd: "place", hints: { css: "#c" }, secret: "code" })).status).toBe(200);
      const v = (await send({ cmd: "code_eval", js: "document.getElementById('c').value" })).body;
      expect(v.result).toBe("424242");
      // a code for an address never typed here: still placed (Oracle tenant, address typed on the company site)
      expect(
        (await send({ cmd: "place", hints: { css: "#p" }, secret: "code@me@uni.example" })).status,
      ).toBe(200);
      // a box that is not there: refused before the code is read, so the code is not spent (BAE 12-26)
      const gone = await send({
        cmd: "place",
        hints: { css: "#nope" },
        secret: "code@x@y.example",
      });
      expect(JSON.stringify(gone.body)).toMatch(/no element matches/);
      const other = await send({ cmd: "place", hints: { css: "#p" }, secret: "code@x@y.example" });
      expect(other.status).not.toBe(200);
      expect(JSON.stringify(other.body)).toMatch(/no new code arrived/);
      // a stored login's password keeps the guard
      const pw = await send({ cmd: "place", hints: { css: "#p" }, secret: "minted" });
      expect(JSON.stringify(pw.body)).toMatch(/not one of its origins/);
    } finally {
      allowHost = () => true;
    }
  }, 30_000);

  it("a resent act with the same id answers once and acts once (U6); dialogs show on the act (U7)", async () => {
    const page = `data:text/html,${encodeURIComponent(
      `<button onclick="n.textContent=+n.textContent+1">Add</button><p id="n">0</p>
       <button onclick="r.textContent=confirm('Sure?')">Ask</button><p id="r"></p>`,
    )}`;
    await send({ cmd: "open", url: page });
    const add = { cmd: "click", hints: { role: "button", name: "Add" }, id: "add-1" };
    const first = await send(add);
    expect(first.body.repeat).toBeUndefined();
    const again = await send(add);
    expect(again.status).toBe(first.status);
    expect(again.body.repeat).toBe(true);
    expect((await send({ cmd: "read", hints: { css: "#n" }, as: "n" })).body.text).toBe("1");
    expect((await send({ ...add, id: "bad id!" })).status).toBe(400);

    const ask = { cmd: "click", hints: { role: "button", name: "Ask" } };
    const no = await send(ask);
    expect(no.body.dialogs).toMatchObject([{ type: "confirm", message: "Sure?", answered: false }]);
    expect((await send({ cmd: "read", hints: { css: "#r" }, as: "r" })).body.text).toBe("false");
    expect((await send({ cmd: "dialog", accept: true })).body).toEqual({
      ok: true,
      next: "accept",
    });
    await send(ask);
    expect((await send({ cmd: "read", hints: { css: "#r" }, as: "r" })).body.text).toBe("true");
    const log = (await send({ cmd: "dialog" })).body.dialogs as { answered: boolean }[];
    expect(log.map((d) => d.answered)).toEqual([false, true]);
  });

  it("P3: a throw during an act comes back as pageErrors; errors lists and clears", async () => {
    const page = `data:text/html,${encodeURIComponent(
      `<button onclick="throw new TypeError('boom')">Break</button>`,
    )}`;
    await send({ cmd: "open", url: page });
    const out = await send({ cmd: "click", hints: { role: "button", name: "Break" } });
    expect(out.body.pageErrors).toEqual(["TypeError: boom"]);
    const log = (await send({ cmd: "errors", clear: true })).body as {
      errors: { message: string }[];
      total: number;
    };
    expect(log.errors.map((e) => e.message)).toEqual(["TypeError: boom"]);
    expect(log.total).toBe(1);
    expect((await send({ cmd: "errors" })).body.errors).toEqual([]);
  });

  it("U14: wait barriers, a download a click starts is saved, a re-rendered mark is found again", async () => {
    // A real origin: headless Chrome starts no download from a data: page.
    const srv = createServer((req, res) => {
      if (req.url === "/f") {
        res.writeHead(200, {
          "content-type": "text/csv",
          "content-disposition": 'attachment; filename="report.csv"',
        });
        return res.end("hello");
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<button onclick="setTimeout(()=>{s.textContent='Ready'},300)">Load</button><p id="s"></p>
       <a href="/f">Get file</a>
       <div id="w"><button onclick="document.title='only'">Only</button></div>
       <button onclick="w.innerHTML=w.innerHTML">Redraw</button>
       <div style="height:3000px"></div>`);
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const { port: at } = srv.address() as AddressInfo;
      await send({ cmd: "open", url: `http://127.0.0.1:${at}/` });
      await send({ cmd: "click", hints: { role: "button", name: "Load" } });
      expect((await send({ cmd: "wait", text: "Ready" })).status).toBe(200);
      const never = await send({ cmd: "wait", text: "Never", timeout: 300 });
      expect(never.status).toBe(500);
      expect(never.body.error).toMatch(/text not met/);
      expect((await send({ cmd: "wait", text: "a", gone: "b" })).body.error).toMatch(/one of/);

      const got = await send({ cmd: "click", hints: { role: "link", name: "Get file" } });
      const [file] = (got.body.downloads ?? []) as Array<{
        name: string;
        state: string;
        file: string;
        bytes: number;
      }>;
      expect(file).toMatchObject({ name: "report.csv", state: "saved", bytes: 5 });
      expect(readFileSync(file?.file ?? "", "utf8")).toBe("hello");

      const taken = (await send({ cmd: "marks" })).body as {
        marks: Array<{ n: number; name: string | null }>;
        scroll?: { above: number; below: number };
      };
      expect(taken.scroll?.below).toBeGreaterThan(1000);
      const only = taken.marks.find((m) => m.name === "Only") as { n: number };
      await send({ cmd: "click", hints: { role: "button", name: "Redraw" } });
      expect((await send({ cmd: "click", hints: { mark: only.n } })).status).toBe(200);
      expect((await send({ cmd: "code_eval", js: "document.title" })).body.result).toBe("only");
    } finally {
      srv.close();
    }
  }, 60_000);

  it("places a sealed date's parts: a month and a day dropdown get the option that fits, a year box the text; the value never comes back", async () => {
    const months = [
      "Month",
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ];
    const days = ["Day", ...Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0"))];
    const opt = (v: string, i: number) => `<option value="${i ? v : ""}">${v}</option>`;
    await send({
      cmd: "open",
      url: `data:text/html,${encodeURIComponent(
        `<label>Month <select id="m">${months.map(opt).join("")}</select></label>
         <label>Day <select id="d">${days.map(opt).join("")}</select></label>
         <label>Year <input id="y"></label>
         <label>Gender <select id="g"><option value="">Pick</option><option value="f">Female</option><option value="m">Male</option></select></label>
         <label>Mon <select id="short"><option>Jan</option><option>Feb</option></select></label>`,
      )}`,
    });
    for (const [css, secret] of [
      ["#m", "profile.birthday#month"],
      ["#d", "profile.birthday#day"],
      ["#y", "profile.birthday#year"],
      ["#g", "profile.gender"],
    ] as const) {
      const r = await send({ cmd: "place", hints: { css }, secret });
      expect(r.body).toMatchObject({ ok: true, secret });
      // the row's options stay; its choice is masked
      expect(JSON.stringify(r.body)).not.toMatch(/\[value=(?!<redacted>)|text=(?!<redacted>)|1999/);
    }
    const values = await send({
      cmd: "code_eval",
      js: "[m.value, d.value, y.value, g.value].join(' ')",
    });
    expect(values.body.result).toBe("April 07 1999 m");
    // t4wotc (12-17): plain buttons named "Month" + an icon-font glyph, a list of plain divs
    await send({
      cmd: "open",
      url: `data:text/html,${encodeURIComponent(
        `<style>button i::after{content:"\\e900"}</style>
         <button id="b" onclick="list.hidden=!list.hidden"><span>Month</span><i></i></button>
         <div id="list" hidden>${["Month", "Jan", "Apr"].map((v) => `<div onclick="b.firstChild.textContent='${v}';list.hidden=true"> ${v} </div>`).join("")}</div>`,
      )}`,
    });
    const secret = "profile.birthday#month";
    const none = await send({ cmd: "place", hints: { role: "button", name: "Mont" }, secret });
    expect(JSON.stringify(none.body)).toContain("no element matches");
    const glyph = await send({ cmd: "place", hints: { role: "button", name: "Month" }, secret });
    expect(glyph.body).toMatchObject({ ok: true, secret });
    const shown = await send({ cmd: "code_eval", js: "b.firstChild.textContent" });
    expect(shown.body.result).toBe("Apr");
    await send({
      cmd: "open",
      url: `data:text/html,${encodeURIComponent('<label>Mon <select id="short"><option>Jan</option><option>Feb</option></select></label>')}`,
    });
    // a list with no fitting option: refused, its options named, never the value
    const miss = await send({
      cmd: "place",
      hints: { css: "#short" },
      secret: "profile.birthday#month",
    });
    expect(miss.status).toBe(500);
    expect(miss.body.error).toMatch(
      /^place: profile\.birthday#month: no option fits; options: "Jan", "Feb"/,
    );
    expect(JSON.stringify(miss.body)).not.toMatch(/April|1999/);
    const uses = (await audit.recent()).filter((u) => u.by.startsWith("place profile"));
    expect(uses.map((u) => u.by)).toContain("place profile.birthday#year");
    expect(JSON.stringify(uses.map((u) => u.by))).not.toMatch(/April|1999|04-07/);
  }, 30_000);
});

describe("pause: a person's hand acts land in the journal", () => {
  it("journals clicks and typing between pause and resume, nothing outside", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-pause-"));
    const ex = await startExplore({
      actTimeoutMs: 2_000, // a miss fails fast
      site: "scratch",
      port: 0,
      recordingsDir: join(dir, "recordings"),
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    try {
      await ex.exec({ cmd: "open", url: PAGE });
      // Nobody to ask: a spending click is refused, not guessed.
      await expect(
        ex.exec({ cmd: "click", hints: { role: "button", name: "Buy now" } }),
      ).rejects.toThrow(/needs a person.*no channel/);
      await ex.exec({ cmd: "pause" });
      expect(ex.paused()).toBe(true);
      await new Promise((r) => setTimeout(r, 800)); // past HAND_GRACE_MS: events now are a person's
      // A person "clicks" and "types": real DOM events, as a hand would raise them.
      await ex.exec({
        cmd: "code_eval",
        js: `document.querySelector('input').focus(); document.querySelector('input').value='x.com'; document.querySelector('input').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('input').dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('button')['cl' + 'ick']();`, // a hand, not the agent's script (which the payment gate reads),
      });
      await new Promise((r) => setTimeout(r, 300));
      const resumed = (await ex.exec({ cmd: "resume" })) as { handActs: number };
      expect(resumed.handActs).toBeGreaterThanOrEqual(1);
      const journal = (await ex.exec({ cmd: "journal" })) as { actions: Array<{ kind: string }> };
      const kinds = journal.actions.map((a) => a.kind);
      const p = kinds.indexOf("pause");
      const r = kinds.indexOf("resume");
      expect(p).toBeGreaterThan(-1);
      expect(kinds.slice(p + 1, r)).toContain("click");
      const tail = (await ex.exec({ cmd: "journal", last: 1 })) as {
        total: number;
        actions: unknown[];
      };
      expect(tail).toMatchObject({ total: kinds.length, actions: [expect.anything()] });
    } finally {
      await ex.exec({ cmd: "close" }).catch(() => undefined);
      await ex.done;
      await new Promise((r) => setTimeout(r, 500));
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);
});

describe("a session nobody closes", () => {
  it("closes itself after its idle time, browser and all", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-idle-"));
    const ex = await startExplore({
      actTimeoutMs: 2_000, // a miss fails fast
      site: "scratch",
      port: 0,
      recordingsDir: join(dir, "recordings"),
      idleMinutes: 0.005, // 300 ms
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    try {
      const closed = await Promise.race([
        ex.done.then(() => true),
        new Promise<boolean>((r) => setTimeout(() => r(false), 5_000)),
      ]);
      expect(closed).toBe(true);
    } finally {
      await ex.exec({ cmd: "close" }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 500));
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 30_000);

  it("names the Claude session that started it; a close for an ended agent spares it while paused", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-owner-"));
    const tokenFile = join(dir, "explore-9000.token");
    const ex = await startExplore({
      actTimeoutMs: 2_000, // a miss fails fast
      site: "scratch",
      port: 0,
      recordingsDir: join(dir, "recordings"),
      idleMinutes: 0,
      tokenFile,
      owner: { session: "sess-1" },
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    try {
      const info = JSON.parse(await readFile(join(dir, "explore-9000.json"), "utf8"));
      expect(info.session).toBe("sess-1");
      await ex.exec({ cmd: "pause" });
      const left = {
        cmd: "close",
        keep: true,
        unlessPaused: true,
        why: "its agent ended",
      } as const;
      expect(await ex.exec(left)).toEqual({ ok: false, paused: true });
      expect(await ex.exec({ cmd: "url" })).toBeTruthy();
      await ex.exec({ cmd: "resume" });
      expect(await ex.exec(left)).toMatchObject({ ok: true });
      await ex.done;
    } finally {
      await ex.exec({ cmd: "close" }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 500));
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 30_000);

  it("never idle-closes while a command runs; idle counts from its end", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-idle-"));
    const ex = await startExplore({
      actTimeoutMs: 2_000, // a miss fails fast
      site: "scratch",
      port: 0,
      recordingsDir: join(dir, "recordings"),
      idleMinutes: 0.005, // 300 ms
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    try {
      let closed = false;
      void ex.done.then(() => {
        closed = true;
      });
      // Four idle times long, no page load.
      await ex.exec({ cmd: "code_eval", js: "new Promise(r => setTimeout(r, 1200))" });
      expect(closed).toBe(false);
      await Promise.race([ex.done, new Promise((r) => setTimeout(r, 5_000))]);
      expect(closed).toBe(true);
    } finally {
      await ex.exec({ cmd: "close" }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 500));
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 30_000);

  it("an act on a page that polls forever settles once the DOM is still, not at the 1.5 s cap", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-settle-"));
    // A live app: a request every 150 ms, so the network is never idle for 500 ms.
    const site = createServer((req, res) => {
      if (req.url === "/poll") return setTimeout(() => res.end("{}"), 50);
      res.setHeader("content-type", "text/html");
      res.end(
        `<button onclick="this.textContent='Done'">Go</button><script>setInterval(() => fetch('/poll'), 150)</script>`,
      );
    });
    await new Promise<void>((r) => site.listen(0, r));
    const port = (site.address() as { port: number }).port;
    const ex = await startExplore({
      actTimeoutMs: 2_000, // a miss fails fast
      site: "scratch",
      port: 0,
      recordingsDir: join(dir, "recordings"),
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    try {
      await ex.exec({ cmd: "open", url: `http://127.0.0.1:${port}/` });
      const t = Date.now();
      await ex.exec({ cmd: "click", hints: { role: "button", name: "Go" } });
      expect(Date.now() - t).toBeLessThan(1_400);
      expect(await ex.exec({ cmd: "text" })).toMatchObject({
        text: expect.stringContaining("Done"),
      });
    } finally {
      await ex.exec({ cmd: "close" }).catch(() => undefined);
      site.close();
      await new Promise((r) => setTimeout(r, 500));
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 30_000);
});

describe("a close with a verdict", () => {
  it("ends the run with it at once, under a command that blocks the page", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-verdict-"));
    const journalFile = journalFileFor(join(dir, "recordings"), "scratch", "test");
    const ex = await startExplore({
      site: "scratch",
      port: 0,
      recordingsDir: join(dir, "recordings"),
      runs: join(dir, "runs"),
      journalFile,
      idleMinutes: 0,
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    try {
      await ex.exec({ cmd: "open", url: PAGE });
      // a character cut between two chunks of the request stays whole
      await sendCut(ex, '{"cmd":"note","text":"é"}');
      expect(readJournal(journalFile).at(-1)).toMatchObject({ text: "é" });
      const long = ex
        .exec({ cmd: "code_eval", js: "const t = Date.now(); while (Date.now() - t < 40000); 1" })
        .catch(() => "cut");
      const queued = ex.exec({ cmd: "done", outcome: "achieved" }).catch(() => "cut");
      const note = ex.exec({ cmd: "note", text: "late" }).catch(() => "cut");
      await new Promise((r) => setTimeout(r, 500));
      const t0 = Date.now();
      expect(await ex.exec({ cmd: "close", outcome: "achieved", summary: "3 invoices" })).toEqual({
        ok: true,
      });
      await ex.done;
      expect(Date.now() - t0).toBeLessThan(18_000);
      await Promise.all([long, queued, note]);
      expect(existsSync(journalFile)).toBe(false);
      const runs = (await readdir(join(dir, "runs", "scratch"))).filter((f) =>
        f.endsWith(".jsonl"),
      );
      // one run, ended once: nothing after the verdict opens another
      expect(runs).toHaveLength(1);
      const ends = readRun(join(dir, "runs", "scratch", runs[0] as string)).filter(
        (r) => r.kind === "end",
      );
      expect(ends).toMatchObject([{ outcome: "achieved", summary: "3 invoices" }]);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);
});

describe("a session that dies", () => {
  it("resumed, it never writes over a screenshot it has, gaps and proofs counted", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-shots-"));
    const recordingsDir = join(dir, "recordings");
    const journalFile = journalFileFor(recordingsDir, "scratch", "test");
    const shots = join(recordingsDir, ".explore-scratch");
    await mkdir(shots, { recursive: true });
    const row = { t: 1, kind: "note", url: "about:blank", text: "x" };
    await writeFile(journalFile, `${JSON.stringify(row)}\n`);
    // 0000 and 0001 were dropped (unchanged shots); a proof took 0004; the desktop's own count
    const kept = ["0002.png", "0003.png", "proof-0004-390.png", "proof-0004.json", "os-0001.png"];
    for (const f of kept) await writeFile(join(shots, f), "kept");
    const ex = await startExplore({
      site: "scratch",
      port: 0,
      recordingsDir,
      journalFile,
      desktop: fakeDesktop([]),
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    try {
      for (let i = 0; i < 4; i++) await ex.exec({ cmd: "screenshot" });
      await ex.exec({ cmd: "os", act: { op: "shot" } });
      for (const f of kept) expect(await readFile(join(shots, f), "utf8")).toBe("kept");
    } finally {
      await ex.exec({ cmd: "close" });
      await ex.done;
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 30_000);

  it("leaves its journal; the next one resumes it on the last page; close drops it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-resume-"));
    const journalFile = journalFileFor(join(dir, "recordings"), "scratch", "test");
    const start = (idleMinutes = 0) =>
      startExplore({
        actTimeoutMs: 2_000, // a miss fails fast
        site: "scratch",
        port: 0,
        recordingsDir: join(dir, "recordings"),
        journalFile,
        idleMinutes,
        tokenFile: join(dir, "explore.token"),
        browser: {
          tier: "local",
          engine: "chromium",
          profilesDir: join(dir, "profiles"),
          artifactsDir: join(dir, "artifacts"),
          headless: true,
        },
      });
    try {
      const first = await start(0.005); // dies idle after 300 ms: not a close
      expect(first.resumedFrom).toBeNull();
      await first.exec({ cmd: "open", url: PAGE });
      await first.exec({ cmd: "note", text: "on the form" });
      await first.done;
      const left = readJournal(journalFile);
      expect(left.length).toBeGreaterThanOrEqual(2);
      const second = await start();
      expect(second.resumedFrom).toEqual({ acts: left.length, url: left.at(-1)?.url });
      // Never idle-closes: held, and `browsers` says so.
      const info = JSON.parse(await readFile(join(dir, "explore.json"), "utf8"));
      expect(info.held).toBe(true);
      await second.exec({ cmd: "note", text: "after the crash" });
      const j = (await second.exec({ cmd: "journal" })) as { total: number };
      expect(j.total).toBe(left.length + 1);
      // `browsers stop` closes and keeps the journal; a plain close drops it.
      await second.exec({ cmd: "close", keep: true });
      await second.done;
      expect(existsSync(join(dir, "explore.json"))).toBe(false);
      expect(readJournal(journalFile)).toHaveLength(left.length + 1);
      const third = await start();
      await third.exec({ cmd: "close" });
      await third.done;
      expect(readJournal(journalFile)).toEqual([]);
    } finally {
      await new Promise((r) => setTimeout(r, 500));
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);
});

describe("pageChange", () => {
  it("diffs rows as a multiset and caps what it returns", () => {
    expect(pageChange(["a", "b", "b"], ["b", "c", "c"])).toEqual({ added: ["c", "c"], gone: 2 });
    const many = Array.from({ length: 45 }, (_, i) => `r${i}`);
    expect(pageChange([], many)).toMatchObject({ gone: 0, more: 5 });
  });
  it("a row whose state alone changed is changed, not added and gone (P6)", () => {
    const box = "input type=checkbox aria=Remember me";
    const name = "input type=text placeholder=Name";
    expect(
      pageChange(
        [box, `${name} [empty]`, "button text=Save [disabled]"],
        [`${box} [checked]`, `${name} [filled]`, "button text=Save", "a text=Next"],
      ),
    ).toEqual({
      added: ["a text=Next"],
      gone: 0,
      changed: [
        `${box}: [] -> [checked]`,
        `${name}: [empty] -> [filled]`,
        "button text=Save: [disabled] -> []",
      ],
    });
  });
});

describe("help without a pause", () => {
  it("a person's acts between two commands are journaled and the next answer says so, once", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-help-"));
    const ex = await startExplore({
      actTimeoutMs: 2_000, // a miss fails fast
      site: "scratch",
      port: 0,
      recordingsDir: join(dir, "recordings"),
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    try {
      await ex.exec({ cmd: "open", url: PAGE });
      // The agent's own act is never help.
      const own = (await ex.exec({
        cmd: "fill",
        hints: { role: "textbox", name: "Domain" },
        value: "x.com",
      })) as object;
      expect(own).not.toHaveProperty("helped");
      // A person types a code and clicks on, after the agent's command has ended.
      await ex.exec({
        cmd: "code_eval",
        js: `setTimeout(() => { const i = document.querySelector('#d'); i.focus(); i.value = '123456'; i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); const b = document.querySelector('#co'); b.textContent = 'Verified'; b['cl' + 'ick'](); }, 1200)`,
      });
      await new Promise((r) => setTimeout(r, 2000));
      const next = (await ex.exec({ cmd: "count", hints: { role: "button" } })) as {
        helped?: { acts: number; note: string; changed?: { added: string[] } };
        count: number;
      };
      expect(next.count).toBeGreaterThan(0);
      expect(next.helped?.acts).toBeGreaterThanOrEqual(1);
      expect(next.helped?.note).toMatch(/do not redo/);
      expect(next.helped?.changed?.added.join(" ")).toContain("Verified");
      const again = (await ex.exec({ cmd: "count", hints: { role: "button" } })) as object;
      expect(again).not.toHaveProperty("helped");
      const journal = (await ex.exec({ cmd: "journal" })) as {
        actions: Array<{ kind: string; text?: string }>;
      };
      const kinds = journal.actions.map((a) => a.kind);
      expect(kinds).toContain("input");
      expect(journal.actions.some((a) => a.kind === "note" && /by hand/.test(a.text ?? ""))).toBe(
        true,
      );
    } finally {
      await ex.exec({ cmd: "close" }).catch(() => undefined);
      await ex.done;
      await new Promise((r) => setTimeout(r, 500));
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);
});

describe("a missed act in the history", () => {
  it("records what it aimed at and why the locator missed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-miss-"));
    const ex = await startExplore({
      actTimeoutMs: 2_000, // a miss fails fast
      site: "scratch",
      port: 0,
      recordingsDir: join(dir, "recordings"),
      runs: join(dir, "runs"),
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    try {
      await ex.exec({
        cmd: "open",
        url: `data:text/html,${encodeURIComponent(
          `<button>Go</button><div style="position:fixed;inset:0;background:#0001"></div>`,
        )}`,
      });
      await expect(
        ex.exec({ cmd: "click", hints: { role: "button", name: "Go" } }),
      ).rejects.toThrow(/Timeout/);
      const [file] = readdirSync(join(dir, "runs", "scratch"));
      const missed = readRun(join(dir, "runs", "scratch", file as string)).find(
        (r) => r.kind === "cmd" && r.cmd === "click",
      );
      expect(missed).toMatchObject({ ok: false, target: 'button "Go"', miss: "covered" });
    } finally {
      await ex.exec({ cmd: "close" }).catch(() => undefined);
      await ex.done;
      await new Promise((r) => setTimeout(r, 500));
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);
});

describe("what the model saw, for training", () => {
  it("keeps masked answers, the tree after an act, pictures and marks boxes; packs them at the end; a ship clears them", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-obs-"));
    const runs = join(dir, "runs");
    const ex = await startExplore({
      actTimeoutMs: 2_000, // a miss fails fast
      site: "scratch",
      port: 0,
      recordingsDir: join(dir, "recordings"),
      runs,
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    try {
      await ex.exec({
        cmd: "open",
        url: `data:text/html,${encodeURIComponent(
          `<main><label>Note <input></label><button>Go</button></main>`,
        )}`,
      });
      await ex.exec({
        cmd: "fill",
        hints: { role: "textbox", name: "Note" },
        value: "sk-fake0000000000000000000000",
      });
      await ex.exec({ cmd: "aria", raw: true });
      // Same screen: the fill took its picture, the click takes none.
      await ex.exec({ cmd: "click", hints: { role: "button", name: "Go" } });
      await ex.exec({ cmd: "marks" });
      await ex.exec({ cmd: "done", outcome: "achieved" });
      await new Promise((r) => setTimeout(r, 1_000));
      const site = join(runs, "scratch");
      const runFile = readdirSync(site).find((f) => /^\d{8}-\d{6}-[0-9a-f]{4}\.jsonl$/.test(f));
      const rows = readRun(join(site, runFile as string));
      const cmds = rows.filter((r) => r.kind === "cmd");
      const click = cmds.find((r) => r.cmd === "click");
      expect(click).toMatchObject({ obs: expect.any(String), after: expect.any(String) });
      expect(cmds.find((r) => r.cmd === "fill")?.pics?.length).toBe(1);
      expect(click?.pics).toBeUndefined();
      const marked = cmds.find((r) => r.cmd === "marks");
      expect(marked?.pics?.length).toBe(1);
      expect(marked?.boxes?.length).toBe(2);
      const end = rows.find((r) => r.kind === "end");
      expect(end).toMatchObject({ pic: expect.any(String) });
      // Packed at the end; nothing leaves the mask.
      const packed = readdirSync(site).filter((f) => f.endsWith(".jsonl.zst"));
      expect(packed).toHaveLength(1);
      expect(readdirSync(site).some((f) => f.endsWith(".obs.jsonl"))).toBe(false);
      const text = zstdDecompressSync(await readFile(join(site, packed[0] as string))).toString();
      expect(text).not.toContain("sk-fake0000000000000000000000");
      const lines = text
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { h: string; text: string });
      const hashes = new Set(lines.map((l) => l.h));
      expect(hashes.has(click?.obs as string)).toBe(true);
      expect(hashes.has(click?.after as string)).toBe(true);
      const blobs = readdirSync(join(runs, "blobs"));
      expect(blobs.length).toBeGreaterThanOrEqual(2);
      // Shipped, then cleared: the texts and pictures go, the run file stays.
      const put: string[] = [];
      const report = await shipShots({
        roots: [{ name: "runs", dir: runs, keep: keepRun, clear: clearRun }],
        store: { put: async (key) => void put.push(key) },
        ledgerFile: join(dir, "ledger.tsv"),
        machine: "m",
      });
      expect(put.some((k) => k.endsWith(".jsonl.zst"))).toBe(true);
      expect(put.some((k) => k === `m/runs/scratch/${runFile}`)).toBe(true);
      expect(report.cleared).toBe(blobs.length + 1);
      expect(readdirSync(join(runs, "blobs"))).toHaveLength(0);
      expect(readdirSync(site).filter((f) => f.endsWith(".zst"))).toHaveLength(0);
      expect(existsSync(join(site, runFile as string))).toBe(true);
    } finally {
      await ex.exec({ cmd: "close" }).catch(() => undefined);
      await ex.done;
      await new Promise((r) => setTimeout(r, 500));
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);
});

describe("a session that cannot open", () => {
  it("fails the start with the reason, never hangs", async () => {
    const dir = await mkdtemp(join(tmpdir(), "explore-fail-"));
    await expect(
      startExplore({
        actTimeoutMs: 2_000, // a miss fails fast
        site: "scratch",
        port: 0,
        recordingsDir: join(dir, "recordings"),
        browser: {
          tier: "browserbase",
          engine: "chromium",
          profilesDir: join(dir, "profiles"),
          artifactsDir: join(dir, "artifacts"),
          headless: true,
        },
      }),
    ).rejects.toThrow(/needs BROWSERBASE_API_KEY/);
    await rm(dir, { recursive: true, force: true });
  });
});

describe("network and html", () => {
  const was = process.env.AUTOBROWSE_NETWORK;
  beforeAll(() => {
    process.env.AUTOBROWSE_NETWORK = "1";
  });
  afterAll(() => {
    if (was === undefined) delete process.env.AUTOBROWSE_NETWORK;
    else process.env.AUTOBROWSE_NETWORK = was;
  });

  it("open: the start page again before any look is not loaded twice; after a look it is", async () => {
    const { createServer } = await import("node:http");
    let loads = 0;
    const server = createServer((_req, res) => {
      loads++;
      res.setHeader("content-type", "text/html");
      res.end("<p>compose</p>");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/compose`;
    const dir = await mkdtemp(join(tmpdir(), "explore-open-"));
    try {
      const ex = await startExplore({
        actTimeoutMs: 2_000,
        site: "scratch",
        port: 0,
        recordingsDir: join(dir, "recordings"),
        browser: {
          tier: "local",
          engine: "chromium",
          profilesDir: join(dir, "profiles"),
          artifactsDir: join(dir, "artifacts"),
          headless: true,
        },
      });
      await ex.exec({ cmd: "open", url }); // start.sh <site> <url>
      await ex.exec({ cmd: "goal", text: "draft a post" });
      expect(await ex.exec({ cmd: "open", url: `${url}#top` })).toMatchObject({ stayed: true });
      expect(loads).toBe(1);
      await ex.exec({ cmd: "text" });
      expect(await ex.exec({ cmd: "open", url })).not.toHaveProperty("stayed");
      expect(loads).toBe(2);
      await ex.exec({ cmd: "close" });
      await ex.done;
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);

  it("lists the page's calls redacted, shows one, saves and diffs pages, and diffs against the last session", async () => {
    const { createServer } = await import("node:http");
    let version = 1;
    const server = createServer((req, res) => {
      if (req.url?.startsWith("/api/ads")) {
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify(
            version === 1
              ? { ads: [{ advertiser: "Acme" }], session: "s3cr3t" }
              : { ads: [{ advertiser: "Acme", url: "https://acme.test" }] },
          ),
        );
        return;
      }
      res.setHeader("content-type", "text/html");
      res.end(
        `<ul><li>ad ${version}</li></ul><script>fetch("/api/ads?q=roof&token=abc").then(r=>r.json())</script>`,
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const dir = await mkdtemp(join(tmpdir(), "explore-net-"));
    const session = () =>
      startExplore({
        actTimeoutMs: 2_000, // a miss fails fast
        site: "scratch",
        port: 0,
        recordingsDir: join(dir, "recordings"),
        browser: {
          tier: "local",
          engine: "chromium",
          profilesDir: join(dir, "profiles"),
          artifactsDir: join(dir, "artifacts"),
          headless: true,
        },
      });
    type Calls = { calls: string[]; file: string };
    const callsOf = async (ex: Awaited<ReturnType<typeof session>>) => {
      await expect
        .poll(async () => ((await ex.exec({ cmd: "network", all: true })) as Calls).calls.length)
        .toBe(2);
      return (await ex.exec({ cmd: "network", all: true })) as Calls;
    };
    try {
      const one = await session();
      await one.exec({ cmd: "open", url });
      const listed = await callsOf(one);
      expect(listed.calls[0]).toMatch(/^\d+ GET 127\.0\.0\.1:\d+ \(page\) 200 /);
      expect(listed.calls[1]).toMatch(/GET 127\.0\.0\.1:\d+\/api\/ads 200 .*\{ads,session\}$/);
      // JSON calls only by default
      expect(((await one.exec({ cmd: "network" })) as Calls).calls).toHaveLength(1);
      const id = Number(listed.calls[1]?.split(" ")[0]);
      expect(await one.exec({ cmd: "network", find: "acme" })).toMatchObject({
        found: [{ id, paths: ["ads[0].advertiser"] }],
      });
      const part = (await one.exec({ cmd: "network", id, pick: "ads[0]" })) as { body: string };
      expect(JSON.parse(part.body)).toEqual({ advertiser: "Acme" });
      const call = (await one.exec({ cmd: "network", id })) as { url: string; body: string };
      expect(call.url).toContain("token=%3Credacted%3E");
      expect(call.body).toContain('"<redacted>"');
      expect(call.body).not.toContain("s3cr3t");
      const first = (await one.exec({ cmd: "html", diff: true })) as {
        file: string;
        reason: string;
      };
      expect(first.reason).toBe("no earlier save of this page");
      expect(await readFile(first.file, "utf8")).toContain("<script></script>");
      version = 2;
      await one.exec({ cmd: "open", url });
      const second = (await one.exec({ cmd: "html", diff: true })) as {
        diff: { added: string[]; removed: string[] };
      };
      expect(second.diff).toMatchObject({ added: ["<li>ad 2</li>"], removed: ["<li>ad 1</li>"] });
      await one.exec({ cmd: "close" });
      await one.done;
      expect(existsSync(listed.file)).toBe(true);

      const two = await session();
      await two.exec({ cmd: "open", url });
      await callsOf(two);
      const d = (await two.exec({ cmd: "network", diff: true })) as {
        diff: { added: string[]; gone: string[]; changed: { added: string[]; gone: string[] }[] };
      };
      expect(d.diff.added).toEqual([]);
      expect(d.diff.gone).toEqual([]);
      expect(d.diff.changed).toEqual([
        // Session one saw both versions; this one only the second.
        expect.objectContaining({ added: [], gone: ["session"] }),
      ]);
      await two.exec({ cmd: "close" });
      await two.done;
    } finally {
      server.close();
      await new Promise((r) => setTimeout(r, 500));
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 90_000);
});
