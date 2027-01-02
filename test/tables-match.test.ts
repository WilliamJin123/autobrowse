import { expect, it, vi } from "vitest";
import { claimWhileTablesMatch } from "../src/app/tables-match.js";

const NEWER = { tables: 20, library: 19 };
const OLDER = { tables: 18, library: 19 };
const worker = (gap: { tables: number; library: number } | null) => {
  const d = {
    now: gap,
    gap: async () => d.now,
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    alert: vi.fn(async (_: string) => {}),
    say: vi.fn(),
  };
  return { d, look: claimWhileTablesMatch(d) };
};

it("claims once when the versions are equal, with no alert", async () => {
  const { d, look } = worker(null);
  await look();
  await look();
  expect(d.start).toHaveBeenCalledOnce();
  expect(d.alert).not.toHaveBeenCalled();
});

it("does not start on other tables, says so once, and starts when they match", async () => {
  const { d, look } = worker(OLDER);
  await look();
  await look();
  expect(d.start).not.toHaveBeenCalled();
  expect(d.stop).not.toHaveBeenCalled();
  expect(d.alert).toHaveBeenCalledOnce();
  expect(d.alert.mock.calls[0]?.[0]).toMatch(/version 18.*knows 19.*migrate/);
  d.now = null;
  await look();
  expect(d.start).toHaveBeenCalledOnce();
});

it("stops when the tables change under it, and a second gap alerts again", async () => {
  const { d, look } = worker(null);
  await look();
  d.now = NEWER;
  await look();
  await look();
  expect(d.stop).toHaveBeenCalledOnce();
  expect(d.alert).toHaveBeenCalledOnce();
  expect(d.alert.mock.calls[0]?.[0]).toMatch(/version 20.*knows 19.*Update/);
  d.now = null;
  await look();
  d.now = NEWER;
  await look();
  expect(d.start).toHaveBeenCalledTimes(2);
  expect(d.stop).toHaveBeenCalledTimes(2);
  expect(d.alert).toHaveBeenCalledTimes(2);
});

it("a start that failed is tried again on the next look", async () => {
  const { d, look } = worker(null);
  d.start.mockRejectedValueOnce(new Error("no database"));
  await expect(look()).rejects.toThrow("no database");
  await look();
  expect(d.start).toHaveBeenCalledTimes(2);
});
