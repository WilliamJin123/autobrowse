import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

const run = (body: string) => {
  const t = Date.now();
  const r = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `import { leave } from "./src/app/leave.ts"; ${body}`,
    ],
    { encoding: "utf8", timeout: 20_000 },
  );
  return { status: r.status, out: r.stdout, ms: Date.now() - t };
};

it("a closed session's process leaves while a read it gave up on still runs", () => {
  const r = run(
    'setTimeout(() => {}, 60_000); process.exitCode = 3; leave(200); console.log("closed");',
  );
  expect(r).toMatchObject({ status: 3, out: "closed\n" });
  expect(r.ms).toBeLessThan(15_000);
}, 30_000);

it("work that ends in time is not cut", () => {
  const r = run('setTimeout(() => console.log("wrote"), 100); leave(5_000);');
  expect(r).toMatchObject({ status: 0, out: "wrote\n" });
}, 30_000);
