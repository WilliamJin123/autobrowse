import { describe, expect, it } from "vitest";
import type { FlowPage } from "../src/browser/flow.js";
import { npmTrustedPublisher } from "../src/browser/flows/npm-trusted-publisher.js";

const OLD = "old-org/tool";
const NEW = "someone/tool";
const input = {
  package: "@someone/tool",
  owner: "someone",
  repo: "tool",
  workflow: "release.yml",
  replaces: OLD,
};

/** npm's settings page: its connections in order, one Delete button each, gone at the click. */
function page(start: string[], o: { buttons?: number; stuck?: boolean } = {}) {
  let rows = [...start];
  let banner = "";
  const clicks: { name?: string; nth?: number }[] = [];
  const fp = {
    open: async () => {},
    wait: async () => {},
    has: async (h: { name?: string }) => /add trusted publisher/i.test(h.name ?? ""),
    text: async () =>
      `${banner}\nEstablish a trust between your package and CI\n${rows
        .map((r) => `${r}\nrelease.yml\nPermissions: npm publish npm stage publish\nEdit Delete`)
        .join("\n")}\nAdd trusted publisher connection\nPackage access`,
    page: { getByRole: () => ({ count: async () => o.buttons ?? rows.length }) },
    act: async (_op: unknown, h: { name?: string; nth?: number }) => {
      clicks.push(h);
      if (!/^Delete/.test(h.name ?? "")) return;
      if (o.stuck) {
        banner = "Two-Factor Authentication\nVerifying...";
        return;
      }
      rows = rows.filter((_, i) => i !== h.nth);
      banner = "Trusted Publisher connection successfully deleted";
    },
    human: (why: string) => {
      throw new Error(why);
    },
  } as unknown as FlowPage;
  return { fp, rows: () => rows, clicks };
}

describe("npm trusted publisher, for a repo that moved", () => {
  it.each([[[OLD, NEW]], [[NEW, OLD]]])("deletes the old address only: %j", async (start) => {
    const p = page(start);
    await npmTrustedPublisher.run(p.fp, input);
    expect(p.rows()).toEqual([NEW]);
  });

  it("says to wait when npm's key page never finishes", async () => {
    const p = page([OLD, NEW], { stuck: true });
    await expect(npmTrustedPublisher.run(p.fp, input)).rejects.toThrow(/wait some hours/);
  });

  it("deletes nothing when the old address is gone already", async () => {
    const p = page([NEW]);
    await npmTrustedPublisher.run(p.fp, input);
    expect(p.clicks).toEqual([]);
  });

  it("stops before a click when the buttons do not match the list", async () => {
    const p = page([OLD, NEW], { buttons: 3 });
    await expect(npmTrustedPublisher.run(p.fp, input)).rejects.toThrow(/do not match/);
    expect(p.rows()).toEqual([OLD, NEW]);
  });

  it("refuses to replace the connection it was asked to make", async () => {
    const p = page([NEW]);
    await expect(npmTrustedPublisher.run(p.fp, { ...input, replaces: NEW })).rejects.toThrow(
      /nothing to replace/,
    );
  });
});
