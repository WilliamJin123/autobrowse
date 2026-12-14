import { describe, expect, it } from "vitest";
import { commandHelp, commandSchema } from "../src/explore/commands.js";

describe("cmd help", () => {
  it("lists every command the schema takes, with its keys, and how frames are reached", () => {
    const rows = commandHelp().split("\n");
    for (const o of commandSchema.options) {
      const cmd = (o as unknown as { shape: { cmd: { value: string } } }).shape.cmd.value;
      expect(
        rows.some((r) => r === cmd || r.startsWith(`${cmd} `)),
        cmd,
      ).toBe(true);
    }
    expect(rows).toContain("fill hints value goal?");
    expect(rows.find((r) => r.startsWith("hints:"))).toContain("frame");
    expect(rows.find((r) => r.startsWith("iframes:"))).toContain('frame "<chain>"');
  });
});
