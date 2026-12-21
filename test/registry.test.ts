import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addFlow,
  REGISTRY_API,
  REGISTRY_MARK,
  REPROOF_PLAN,
  reproofPlanned,
} from "../src/workflows/registry.js";

describe("addFlow", () => {
  it("copies a registry flow with the library import set for this install", async () => {
    const root = mkdtempSync(join(tmpdir(), "flows-"));
    const files: Record<string, string> = {
      "index.json": JSON.stringify({
        flows: [{ name: "acme-signup", site: "acme", files: ["index.ts", "outline.json"] }],
      }),
      "flows/acme-signup/index.ts": `import { a } from "@william_jin/autobrowse";`,
      "flows/acme-signup/outline.json": "{}",
    };
    const f = (async (url: string, init?: RequestInit) => {
      expect((init?.headers as Record<string, string> | undefined)?.authorization).toBe("Bearer t");
      const body = files[url.slice(REGISTRY_API.length + 1).replace(/\?ref=main$/, "")];
      return body === undefined ? new Response(null, { status: 404 }) : new Response(body);
    }) as typeof fetch;
    await expect(addFlow("acme-signup", { root, lib: "x", fetch: f, token: null })).rejects.toThrow(
      /private; sign in/,
    );
    await addFlow("acme-signup", { root, lib: "../../index.js", fetch: f, token: "t" });
    expect(readFileSync(join(root, "acme-signup/index.ts"), "utf8")).toBe(
      `import { a } from "../../index.js";`,
    );
    await expect(addFlow("acme-signup", { root, lib: "x", fetch: f, token: "t" })).rejects.toThrow(
      /exists/,
    );
    await expect(addFlow("nope", { root, lib: "x", fetch: f, token: "t" })).rejects.toThrow(
      /no flow nope/,
    );
  });
});

describe("reproofPlanned", () => {
  it("proves flows with a plan; a broken registry flow opens one issue", async () => {
    const root = mkdtempSync(join(tmpdir(), "reproof-"));
    for (const [name, mark, plan] of [
      ["ok-flow", true, true],
      ["bad-flow", true, true],
      ["own-flow", false, true],
      ["no-plan", true, false],
    ] as const) {
      mkdirSync(join(root, name));
      if (mark) writeFileSync(join(root, name, REGISTRY_MARK), "{}");
      if (plan) writeFileSync(join(root, name, REPROOF_PLAN), '{"a":1}');
    }
    const proved: string[] = [];
    const calls: string[] = [];
    const proof = (status: string, ok?: boolean) => ({
      at: "2026-11-10T00:00:00.000Z",
      status,
      steps: [{ name: "read", status, detail: "x" }],
      output: null,
      ...(ok === undefined ? {} : { expect: { ok, failed: ok ? [] : ["rows: empty"] } }),
    });
    const rows = await reproofPlanned(
      root,
      async (name) => {
        proved.push(name);
        return name === "ok-flow"
          ? proof("done")
          : name === "own-flow"
            ? proof("done", false)
            : proof("failed");
      },
      async (_cmd, args) => {
        calls.push(`${args[0]} ${args[1]}`);
        return args[1] === "list" ? "[]" : "";
      },
    );
    expect(proved).toEqual(["bad-flow", "ok-flow", "own-flow"]);
    expect(rows.map((r) => [r.name, r.state])).toEqual([
      ["bad-flow", "broken"],
      ["ok-flow", "ready"],
      ["own-flow", "off_fixture"],
    ]);
    expect(calls).toEqual(["issue list", "issue create"]);
  });
});
