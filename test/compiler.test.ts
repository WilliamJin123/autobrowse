import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compile, writeRendered } from "../src/compiler/index.js";
import { lintFiles, lintText } from "../src/compiler/lint.js";
import { type Outline, outlineSchema } from "../src/compiler/outline.js";
import { polish } from "../src/compiler/polish.js";
import { render, renderOp } from "../src/compiler/render.js";
import { structure } from "../src/compiler/structure.js";
import { fakeLlm } from "../src/llm/fake.js";
import type { LocatorHints, Recording } from "../src/recorder/types.js";

const h = (p: Partial<LocatorHints>): LocatorHints => ({
  tag: "input",
  role: null,
  name: null,
  text: null,
  placeholder: null,
  id: null,
  testId: null,
  href: null,
  inputType: null,
  ...p,
});

/** A domain purchase as the recorder would see it: search, pause for 2FA, buy, then a shell leg. */
const recording: Recording = {
  name: "buy-domain",
  site: "cloudflare",
  startedAt: "2026-09-19T10:00:00Z",
  finishedAt: "2026-09-19T10:05:00Z",
  trace: null,
  terminal: "terminal.log",
  commands: ["gh auth login", "gh secret set X --body y"],
  actions: [
    { t: 0, kind: "navigate", url: "https://dash.cloudflare.com/register" },
    {
      t: 1,
      kind: "input",
      url: "https://dash.cloudflare.com/register",
      target: h({ role: "textbox", name: "Domain" }),
      value: "wren-six.com",
      redacted: false,
    },
    {
      t: 2,
      kind: "press",
      url: "https://dash.cloudflare.com/register",
      target: h({ role: "textbox", name: "Domain" }),
      key: "Enter",
    },
    { t: 3, kind: "navigate", url: "https://dash.cloudflare.com/results?q=x" },
    {
      t: 3.5,
      kind: "read",
      url: "https://dash.cloudflare.com/results?q=x",
      target: h({ tag: "td", role: "cell", name: "$9.77" }),
      as: "priceText",
      value: "$9.77",
    },
    { t: 4, kind: "note", url: "https://dash.cloudflare.com/results?q=x", text: "Checkout" },
    {
      t: 5,
      kind: "input",
      url: "https://dash.cloudflare.com/results?q=x",
      target: h({ role: "textbox", name: "Card CVV", inputType: "password" }),
      value: "<redacted>",
      redacted: true,
    },
    { t: 6, kind: "pause", url: "https://dash.cloudflare.com/results?q=x" },
    { t: 7, kind: "resume", url: "https://dash.cloudflare.com/results?q=x" },
    {
      t: 8,
      kind: "click",
      url: "https://dash.cloudflare.com/results?q=x",
      target: h({
        tag: "button",
        role: "button",
        name: "Complete purchase",
        text: "Complete purchase",
      }),
    },
    {
      t: 9,
      kind: "submit",
      url: "https://dash.cloudflare.com/results?q=x",
      target: h({ tag: "form" }),
    },
  ],
};

describe("structure", () => {
  it("splits steps at navigations and notes, types inputs, flags irreversible clicks and pauses", () => {
    const o = structure(recording);
    expect(o.steps.map((s) => [s.name, s.kind, s.irreversible])).toEqual([
      ["register", "browser", false],
      ["results", "browser", false],
      ["checkout", "browser", true],
      ["terminal", "terminal", false],
    ]);
    const results = o.steps[1];
    if (results?.kind !== "browser") throw new Error("expected browser step");
    expect(results.ops).toEqual([
      { kind: "read", goal: "read $9.77 as priceText", hints: expect.anything(), as: "priceText" },
    ]);
    expect(o.fields).toEqual([{ key: "domain", label: "Domain", example: "wren-six.com" }]);
    expect(o.secrets).toEqual([{ key: "cardCvv", label: "Card CVV" }]);
    const checkout = o.steps[2];
    if (checkout?.kind !== "browser") throw new Error("expected browser step");
    expect(checkout.url).toBe("https://dash.cloudflare.com/results?q=x");
    expect(checkout.ops.map((op) => op.kind)).toEqual(["fill", "human", "click"]);
    expect(checkout.description).toBe("Checkout");
    const terminal = o.steps[3];
    if (terminal?.kind !== "terminal") throw new Error("expected terminal step");
    expect(terminal.description).toMatch(/1 need a person \(gh auth login\)/);
  });
});

describe("render", () => {
  it("keeps secrets out of fx.run and journals only exit codes", () => {
    const { files } = render(structure(recording));
    const src = files["index.ts"] ?? "";
    expect(src).toContain('const cardCvv = await deps.secrets.get("cardCvv");');
    expect(src).not.toMatch(/fx\.run\([^)]*secrets/);
    expect(src).toContain("({ code: r.code })");
    expect(src).toContain('gate("send"');
    expect(src).toContain("throw new NeedsHuman(");
    expect(src).toContain("irreversible: true");
    expect(src).toContain(
      'out.priceText = await fp.read({ tag: "td", role: "cell", name: "$9.77" });',
    );
    expect(src).toContain("return done(JSON.stringify(out));");
  });

  it("keeps a read's regex group, and nothing when it does not match", () => {
    const line = renderOp({
      kind: "read",
      goal: "read the price",
      hints: { role: "cell", name: "$9.77" },
      as: "price",
      match: "\\$([\\d.]+)",
    });
    expect(line).toContain(
      '.match(new RegExp("\\\\$([\\\\d.]+)", "i")); if (m) out.price = m[1] ?? m[0];',
    );
  });
});

describe("records", () => {
  /** A search typed on the home page, then a list read on the results page the search led to. */
  const rec: Recording = {
    ...recording,
    name: "search-list",
    commands: [],
    terminal: null,
    actions: [
      { t: 0, kind: "navigate", url: "https://s.test/" },
      {
        t: 1,
        kind: "input",
        url: "https://s.test/",
        target: h({ role: "searchbox", name: "Search" }),
        value: "web scraping",
        redacted: false,
      },
      {
        t: 2,
        kind: "note",
        url: "https://s.test/?q=web%20scraping&sort=top",
        text: "Read the stories.",
      },
      {
        t: 3,
        kind: "records",
        url: "https://s.test/?q=web%20scraping&sort=top",
        op: {
          kind: "records",
          goal: "the stories",
          as: "stories",
          fields: [{ key: "title", says: "its title" }],
          key: "title",
          code: "return [...root.querySelectorAll('h2')].map((h) => ({ title: h.textContent }));",
          min: 2,
          sample: [{ title: "A" }],
        },
      },
    ],
  };

  it("renders a list read as its checked code, on the page the step started, the query encoded", async () => {
    const out = await compile(rec);
    const src = out.files["index.ts"] ?? "";
    const step = out.outline.steps[1];
    if (step?.kind !== "browser") throw new Error("browser step expected");
    const field = out.outline.fields[0]?.key as string;
    expect(step.url).toBe(`https://s.test/?q={${field}}&sort=top`);
    expect(src).toContain(`?q=\${encodeURIComponent(input.${field})}&sort=top`);
    expect(src).toContain("out.stories = await records(fp, {");
    expect(src).toContain("code: `return [...root.querySelectorAll('h2')]");
    expect(src).toContain("const out: Record<string, unknown> = {};");
    expect(src).not.toContain("web scraping");
  });

  it("keeps code a template cannot hold as a string", () => {
    const line = renderOp({
      ...(rec.actions[3] as { op: Extract<Parameters<typeof renderOp>[0], { kind: "records" }> })
        .op,
      code: "return [`a`].map((title) => ({ title }));",
    });
    expect(line).toContain('code: "return [`a`].map((title) => ({ title }));"');
  });
});

describe("hover", () => {
  it("a journaled hover becomes a hover act", () => {
    const menu = h({ tag: "button", role: "button", name: "Account" });
    const o = structure({
      ...recording,
      terminal: null,
      commands: [],
      actions: [
        { t: 0, kind: "navigate", url: "https://dash.cloudflare.com/" },
        { t: 1, kind: "hover", url: "https://dash.cloudflare.com/", target: menu },
      ],
    });
    const step = o.steps[0];
    if (step?.kind !== "browser") throw new Error("expected browser step");
    const op = step.ops[0];
    expect(op).toMatchObject({ kind: "hover", goal: "hover over Account" });
    expect(renderOp(op as Parameters<typeof renderOp>[0])).toContain(
      'await fp.act({ kind: "hover" }',
    );
  });
});

describe("keep", () => {
  it("renders a minted secret through the input sink, never the journaled result", () => {
    const rec: Recording = {
      ...recording,
      name: "mint-key",
      commands: [],
      terminal: null,
      actions: [
        { t: 0, kind: "navigate", url: "https://x.test/keys" },
        {
          t: 1,
          kind: "click",
          url: "https://x.test/keys",
          target: h({ tag: "button", role: "button", name: "Create key" }),
        },
        {
          t: 2,
          kind: "keep",
          url: "https://x.test/keys",
          target: { ...h({ tag: "p", role: null, name: null }), css: "[role=dialog] p", nth: 1 },
          env: "X_API_KEY",
        },
      ],
    };
    const o = structure(rec);
    expect(o.steps[0]?.kind === "browser" && o.steps[0].ops.at(-1)).toMatchObject({
      kind: "keep",
      env: "X_API_KEY",
    });
    const src = render(o).files["index.ts"] ?? "";
    // Numbers stay numbers: `nth: "1"` would not typecheck against the locator hints.
    expect(src).toContain(
      'await input.sink.put("X_API_KEY", await fp.read({ tag: "p", css: "[role=dialog] p", nth: 1 }));',
    );
    expect(src).toContain("sink: SecretSink;");
    expect(src).toContain("{ sink: deps.sink }");
    expect(src).not.toContain("JSON.stringify(out)");
  });
});

describe("url fields", () => {
  it("a {field} in a step url is a plan field: templated, declared, and refused when it is not", () => {
    const o = structure({
      ...recording,
      name: "open-project",
      commands: [],
      terminal: null,
      actions: [
        { t: 0, kind: "navigate", url: "https://x.test/apis?project=p1" },
        {
          t: 1,
          kind: "click",
          url: "https://x.test/apis?project=p1",
          target: h({ role: "button", name: "Enable" }),
        },
      ],
    });
    const step = o.steps[0];
    if (step?.kind !== "browser") throw new Error("browser step expected");
    step.url = "https://x.test/apis?project={project}";
    o.fields.push({ key: "project", label: "Project id", example: "p1" });
    const src = render(o).files["index.ts"] ?? "";
    expect(src).toContain(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the generated source, not a template here
      "await fp.open(`https://x.test/apis?project=${encodeURIComponent(input.project)}`);",
    );
    expect(src).toContain("project: plan.project");
    expect(src).toContain("  project: string;");
    expect(() => outlineSchema.parse({ ...o, fields: [] })).toThrow(/\{project\}/);
  });
});

describe("operator defaults", () => {
  /** A signup that types a handle, then clicks the page's "<handle> Instagram" heading as the account. */
  const rec: Recording = {
    ...recording,
    name: "signup-x",
    commands: [],
    terminal: null,
    actions: [
      { t: 0, kind: "navigate", url: "https://x.test/signup" },
      {
        t: 1,
        kind: "input",
        url: "https://x.test/signup",
        target: h({ name: "Handle" }),
        value: "acmeco",
        redacted: false,
      },
      {
        t: 2,
        kind: "input",
        url: "https://x.test/signup",
        target: h({ name: "Email" }),
        value: "me@example.com",
        redacted: false,
      },
      { t: 3, kind: "navigate", url: "https://x.test/acmeco/home" },
      {
        t: 4,
        kind: "click",
        url: "https://x.test/acmeco/home",
        target: h({ tag: "a", role: "link", name: "acmeco Instagram" }),
      },
      {
        t: 5,
        kind: "click",
        url: "https://x.test/acmeco/home",
        target: h({ tag: "button", role: "button", name: "me@example.com menu" }),
      },
    ],
  };
  const known = [{ value: "me@example.com", kind: "account" }];

  it("a typed value or the account in a URL or hint becomes {field}; the plan file keeps the values", async () => {
    const out = await compile(rec, { known });
    const src = out.files["index.ts"] ?? "";
    const step = out.outline.steps[1];
    if (step?.kind !== "browser") throw new Error("browser step expected");
    const handle = out.outline.fields.find((f) => /handle/i.test(f.label))?.key as string;
    const email = out.outline.fields.find((f) => /email/i.test(f.label))?.key as string;
    expect(step.url).toBe(`https://x.test/{${handle}}/home`);
    expect(step.ops.map((op) => ("hints" in op ? op.hints.name : null))).toEqual([
      `{${handle}} Instagram`,
      `{${email}} menu`,
    ]);
    // Every typed value lands in the defaults and leaves the outline: the module names no one.
    expect(out.defaults).toEqual({ [handle]: "acmeco", [email]: "me@example.com" });
    expect(out.outline.fields.map((f) => f.example)).toEqual([null, null]);
    expect(src).not.toContain("acmeco");
    expect(src).not.toContain("me@example.com");
    expect(out.lint).toEqual([]);
    expect(src).toContain(`name: \`\${input.${handle}} Instagram\``);
  });

  it("only a whole value is replaced: never part of a host, a word or another field's mark", async () => {
    const type = (t: number, name: string, value: string): Recording["actions"][number] => ({
      t,
      kind: "input",
      url: "https://amazon.com/",
      target: h({ role: "textbox", name }),
      value,
      redacted: false,
    });
    const click = (t: number, name: string): Recording["actions"][number] => ({
      t,
      kind: "click",
      url: "https://amazon.com/",
      target: h({ tag: "a", role: "link", name }),
    });
    const { outline } = await compile({
      ...rec,
      actions: [
        { t: 0, kind: "navigate", url: "https://amazon.com/" },
        type(1, "Shop", "amazon"),
        type(2, "Kind", "shop"),
        type(3, "Two words", "red shoes"),
        {
          t: 4,
          kind: "navigate",
          url: "https://amazon.com/s/amazon?k=red%20shoes&n=amazonian&u=red+shoes",
        },
        click(5, "Visit amazon.com"),
        click(6, "amazonian birds"),
        click(7, "All of amazon, here"),
        click(8, "workshop"),
        { t: 9, kind: "navigate", url: "https://amazon.com/" },
        click(10, "Home"),
      ],
    });
    const steps = outline.steps.filter((s) => s.kind === "browser");
    expect(steps.map((s) => s.url)).toEqual([
      "https://amazon.com/",
      "https://amazon.com/s/{shop}?k={twoWords}&n=amazonian&u={twoWords}",
      "https://amazon.com/",
    ]);
    expect(steps[0]?.name).toBe("amazon-com");
    expect(steps[2]?.description).toBe("on amazon.com");
    expect(steps[1]?.ops.map((op) => ("hints" in op ? op.hints?.name : null))).toEqual([
      "Visit amazon.com",
      "amazonian birds",
      "All of {shop}, here",
      "workshop",
    ]);
  });

  it("a value that is the whole host, a piece of a path or a whole amount is the plan's", async () => {
    const type = (t: number, name: string, value: string): Recording["actions"][number] => ({
      t,
      kind: "input",
      url: "https://x.test/",
      target: h({ role: "textbox", name }),
      value,
      redacted: false,
    });
    const { outline } = await compile({
      ...rec,
      actions: [
        { t: 0, kind: "navigate", url: "https://x.test/" },
        type(1, "Shop", "acme.myshop.test"),
        type(2, "Repo", "widget"),
        type(3, "Amount", "100"),
        {
          t: 4,
          kind: "navigate",
          url: "https://acme.myshop.test/me/widget.git/widget-settings?u=widget.com",
        },
        {
          t: 5,
          kind: "click",
          url: "https://acme.myshop.test/",
          target: h({ tag: "button", role: "button", name: "Pay $100.00 not 100.50" }),
        },
      ],
    });
    expect(outline.steps[1]).toMatchObject({
      url: "https://{shop}/me/{repo}.git/{repo}-settings?u=widget.com",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a `$` before a field mark
      ops: [{ hints: { name: "Pay ${amount}.00 not 100.50" } }],
    });
  });

  it("the lint names the place and the kind of personal data left, never the value", () => {
    const hits = lintFiles(
      {
        "index.ts": 'const a = "me@acme.io";\nconst b = "acmeco";',
        "index.test.ts": '"x@acme.io"',
      },
      [{ value: "acmeco", kind: "account" }],
      { knownOnly: ["index.test.ts"] },
    );
    expect(hits).toEqual([
      { file: "index.ts", line: 1, kind: "email" },
      { file: "index.ts", line: 2, kind: "known:account" },
    ]);
    expect(lintText("see 203.0.113.7, you@example.com, Chrome/129.0.0.0")).toEqual([]);
  });
});

describe("billing", () => {
  it("makes a step that fills a card field wait for the person, whatever it clicks", () => {
    const rec: Recording = {
      ...recording,
      name: "pay",
      commands: [],
      terminal: null,
      actions: [
        { t: 0, kind: "navigate", url: "https://x.test/billing" },
        {
          t: 1,
          kind: "input",
          url: "https://x.test/billing",
          target: h({ tag: "input", role: "textbox", name: "Card number" }),
          value: "<redacted>",
          redacted: true,
        },
        {
          t: 2,
          kind: "click",
          url: "https://x.test/billing",
          target: h({ tag: "button", role: "button", name: "Continue" }),
        },
      ],
    };
    const o = structure(rec);
    expect(o.steps[0]?.irreversible).toBe(true);
    expect(o.secrets.map((s) => s.key)).toEqual(["cardNumber"]);
  });
});

describe("polish", () => {
  it("applies names, descriptions, proofs and irreversible upgrades only", async () => {
    const o = structure(recording);
    const llm = fakeLlm([
      {
        description: "Buy a domain at Cloudflare",
        steps: [
          { index: 0, name: "Search Domain", proof: "registrar API lists it" },
          { index: 2, irreversible: false, name: "search-domain" },
          { index: 9, name: "ghost" },
        ],
      },
    ]);
    const { outline } = await polish(o, llm);
    expect(outline.description).toBe("Buy a domain at Cloudflare");
    expect(outline.steps[0]?.name).toBe("search-domain");
    expect(outline.steps[0]?.proof).toBe("registrar API lists it");
    expect(outline.steps[2]?.name).toBe("checkout"); // collision kept the old name
    expect(outline.steps[2]?.irreversible).toBe(true); // never downgraded
    expect(outline.steps).toHaveLength(4);
  });
  it("renames an opaque plan field everywhere it is read, never onto a taken or bad key", async () => {
    const o = structure(recording);
    o.fields.push({ key: "field1", label: "field1", example: "p1" });
    const step = o.steps[0];
    if (step?.kind !== "browser") throw new Error("expected a browser step");
    step.url = "https://x.test/{field1}";
    step.ops.push({
      kind: "fill",
      goal: "fill field1",
      hints: { role: "textbox" },
      value: { from: "plan", field: "field1" },
    });
    const llm = fakeLlm([
      {
        fields: [
          { key: "field1", name: "Project Id" },
          { key: "domain", name: "project-id" },
          { key: "ghost", name: "x" },
          { key: "cardCvv", name: "1bad" },
        ],
        steps: [],
      },
    ]);
    const { outline } = await polish(o, llm);
    expect(outline.fields.map((f) => f.key)).toEqual(["domain", "projectId"]);
    const first = outline.steps[0];
    if (first?.kind !== "browser") throw new Error("expected a browser step");
    expect(first.url).toBe("https://x.test/{projectId}");
    expect(first.ops.at(-1)).toMatchObject({ value: { from: "plan", field: "projectId" } });
    expect(
      first.ops.find(
        (op) => op.kind === "fill" && op.value.from === "plan" && op.value.field === "domain",
      ),
    ).toBeDefined();
    expect(() => outlineSchema.parse(outline)).not.toThrow();
  });
});

describe("polish, a renamed field", () => {
  const press = (name: string) => ({
    kind: "press" as const,
    goal: `press Enter in ${name}`,
    hints: h({ role: "textbox", name }),
    key: "Enter",
  });
  const base = (): Outline =>
    outlineSchema.parse({
      name: "x",
      site: "x",
      description: "x",
      fields: [{ key: "field1", label: "field1", example: null }],
      secrets: [{ key: "password", label: "password" }],
      steps: [
        {
          kind: "browser",
          name: "go",
          description: "open {field1}",
          irreversible: true,
          proof: null,
          url: null,
          ops: [press("{field1} Instagram")],
        },
      ],
    });
  const rename = async (o: Outline, name: string) =>
    (await polish(o, fakeLlm([{ fields: [{ key: "field1", name }], steps: [] }]))).outline;

  it("changes in hints, goals and descriptions too, so the outline still loads", async () => {
    const out = await rename(base(), "handle");
    expect(() => outlineSchema.parse(out)).not.toThrow();
    expect(out.steps[0]).toMatchObject({
      description: "open {handle}",
      ops: [{ goal: "press Enter in {handle} Instagram", hints: { name: "{handle} Instagram" } }],
    });
  });

  it("keeps the key the agent's code reads, and never takes a secret's", async () => {
    const o = base();
    const step = o.steps[0];
    if (step?.kind !== "browser") throw new Error("browser step expected");
    step.ops.push({
      kind: "code",
      goal: "code",
      as: "rows",
      code: "return plan.field1",
      plan: ["field1"],
    });
    const out = await rename(o, "handle");
    expect(() => outlineSchema.parse(out)).not.toThrow();
    expect(out.fields[0]?.key).toBe("field1");
    expect((await rename(base(), "password")).fields[0]?.key).toBe("field1");
  });
});

/** The agent's code row, as explore journals it: a loop over pages, its plan as given. */
const coded: Recording = {
  ...recording,
  name: "pages-loop",
  commands: [],
  terminal: null,
  actions: [
    { t: 0, kind: "navigate", url: "https://s.test/" },
    {
      t: 1,
      kind: "code",
      url: "https://s.test/",
      as: "titles",
      plan: { pages: "3" },
      code: 'for (let p = 1; p <= Number(plan.pages); p++) {\n  await fp.open("https://s.test/" + p);\n  rows.push({ p, title: await fp.read({ css: "h1" }) });\n}',
    },
  ],
};

describe("code", () => {
  it("renders the agent's code as runCode, its plan a plan field", async () => {
    const out = await compile(coded);
    const src = out.files["index.ts"] ?? "";
    // The example goes to the operator's defaults, as a typed value does.
    expect(out.outline.fields).toEqual([
      { key: "pages", label: "pages for the code", example: null },
    ]);
    expect(src).toContain(
      "out.titles = (await runCode(fp, { plan: { pages: input.pages }, code: `for",
    );
    expect(src).toMatch(/import \{[^}]*runCode/);
    expect(src).toContain("pages: z.string()");
  });
});

/** Steps a person named with words that code already uses, and secrets that do the same. */
const reserved: Recording = {
  name: "reserved-words",
  site: "x",
  startedAt: "2026-09-19T10:00:00Z",
  finishedAt: "2026-09-19T10:05:00Z",
  trace: null,
  terminal: null,
  commands: [],
  actions: [
    ...[
      "New",
      "Delete",
      "Done",
      "fx",
      "Workflow",
      "undefined",
      "Search",
      "Search flow",
      "a 1",
      "a1",
    ].flatMap((text, i): Recording["actions"] => [
      { t: i * 2, kind: "note", url: "https://x.test/", text },
      {
        t: i * 2 + 1,
        kind: "click",
        url: "https://x.test/",
        target: h({ tag: "button", role: "button", name: `Open ${i}` }),
      },
    ]),
    { t: 90, kind: "note", url: "https://x.test/", text: "Sign in" },
    ...["Done", "Deps", "Delete", "Delete secret"].map((name, i): Recording["actions"][number] => ({
      t: 91 + i,
      kind: "input",
      url: "https://x.test/",
      target: h({ role: "textbox", name }),
      value: "[redacted]",
      redacted: true,
    })),
    {
      t: 95,
      kind: "desktop",
      url: "",
      redacted: true,
      op: { op: "type", window: { app: "A", title: "" }, secret: "hands" },
    },
  ],
};

describe("compile", () => {
  it("a step keeps its name when its code needs a safe one", async () => {
    const src = (await compile(reserved)).files["index.ts"] ?? "";
    for (const name of ["new", "delete", "done", "search-flow"])
      expect(src).toContain(`name: "${name}",`);
  });

  it.each([
    ["a recording", recording],
    ["a code row", coded],
    ["reserved words", reserved],
  ])(
    "emits a workflow and test that typecheck against the library (%s)",
    async (_, rec) => {
      const dir = await mkdtemp(join(import.meta.dirname, ".generated-"));
      try {
        const lib = join(import.meta.dirname, "../src/index.ts");
        const out = await compile(rec, { lib });
        const files = await writeRendered(dir, out);
        const config = ts.readConfigFile(
          join(import.meta.dirname, "../tsconfig.json"),
          ts.sys.readFile,
        );
        const parsed = ts.parseJsonConfigFileContent(
          config.config,
          ts.sys,
          join(import.meta.dirname, ".."),
        );
        const program = ts.createProgram(files, {
          ...parsed.options,
          noEmit: true,
          allowImportingTsExtensions: true,
          types: ["node"],
        });
        const diagnostics = ts
          .getPreEmitDiagnostics(program)
          .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
        expect(diagnostics).toEqual([]);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    60_000,
  );
});

describe("field kinds", () => {
  it("types a plan field by the input it fills or uploads; a field in two kinds stays text", async () => {
    const { z } = await import("zod");
    const fill = (field: string, inputType: string | null) => ({
      kind: "fill" as const,
      goal: `fill ${field}`,
      hints: h({ role: "textbox", name: field, inputType }),
      value: { from: "plan" as const, field },
    });
    const o = outlineSchema.parse({
      name: "kinds",
      site: "x",
      description: "Fill typed inputs",
      fields: ["mail", "site", "day", "count", "note", "mixed", "photo"].map((key) => ({
        key,
        label: key,
        example: null,
      })),
      secrets: [],
      steps: [
        {
          name: "form",
          description: "the form",
          irreversible: false,
          proof: null,
          kind: "browser",
          url: "https://x.test/form",
          ops: [
            fill("mail", "email"),
            fill("site", "url"),
            fill("day", "date"),
            fill("count", "number"),
            fill("note", "text"),
            fill("mixed", "email"),
            fill("mixed", null),
            {
              kind: "upload" as const,
              goal: "upload photo",
              hints: h({ role: "button", name: "Upload" }),
              file: { from: "plan" as const, field: "photo" },
            },
          ],
        },
      ],
    });
    const files = render(o).files;
    const src = files["index.ts"] ?? "";
    const zodOf = (key: string) =>
      src.match(new RegExp(`^  ${key}: (.+)\\.describe`, "m"))?.[1] ?? "";
    expect(zodOf("mail")).toBe("z.email()");
    expect(zodOf("site")).toBe("z.url()");
    expect(zodOf("day")).toBe("z.iso.date()");
    expect(zodOf("note")).toBe("z.string().min(1)");
    expect(zodOf("mixed")).toBe("z.string().min(1)");
    expect(zodOf("photo")).toBe("fileField()");
    expect(src).toMatch(/import \{[^}]*\bfileField\b/);
    const num = new Function("z", `return ${zodOf("count")}`)(z) as import("zod").ZodType;
    expect(num.safeParse("12").success).toBe(true);
    expect(num.safeParse("twelve").success).toBe(false);
    // The rendered test's example plan parses: each typed field gets a valid sample.
    expect(files["index.test.ts"]).toContain('mail: "you@example.com"');
    expect(files["index.test.ts"]).toContain('day: "2026-01-31"');
  });
});
