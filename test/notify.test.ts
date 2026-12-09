import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { notifyOn } from "../src/app/notify.js";

const file = (body: object) => {
  const p = join(mkdtempSync(join(tmpdir(), "notify-")), "settings.json");
  writeFileSync(p, JSON.stringify(body));
  return p;
};

describe("notifyOn", () => {
  it("on by default", () => {
    expect(notifyOn({ SETTINGS_FILE: join(tmpdir(), "none", "settings.json") })).toBe(true);
  });
  it("settings.json off wins over the env", () => {
    expect(notifyOn({ SETTINGS_FILE: file({ notify: "off" }), AUTOBROWSE_NOTIFY: "on" })).toBe(
      false,
    );
  });
  it("env off with no setting", () => {
    expect(notifyOn({ SETTINGS_FILE: file({}), AUTOBROWSE_NOTIFY: "off" })).toBe(false);
  });
  it("read per call: a change holds with no restart", () => {
    const p = file({ notify: "off" });
    expect(notifyOn({ SETTINGS_FILE: p })).toBe(false);
    writeFileSync(p, JSON.stringify({ notify: "on" }));
    expect(notifyOn({ SETTINGS_FILE: p })).toBe(true);
  });
});
