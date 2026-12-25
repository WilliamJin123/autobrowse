/**
 * The CLI's runner parks a used browser, as the worker does: a multi-step `try` launches
 * Chrome once, not once per step. No browser starts.
 */
import { describe, expect, it, vi } from "vitest";
import { localBackend } from "../src/app/backend.js";
import { loadSettings } from "../src/app/config.js";
import type { SessionPark } from "../src/browser/park.js";

const seen = vi.hoisted(() => ({ parks: [] as unknown[] }));

vi.mock("../src/browser/flow.js", async (orig) => {
  const m = await orig<typeof import("../src/browser/flow.js")>();
  return {
    ...m,
    flowRunner: (o: Parameters<typeof m.flowRunner>[0], r: Parameters<typeof m.flowRunner>[1]) => {
      seen.parks.push(r?.park);
      return m.flowRunner(o, r);
    },
  };
});

const ingress = {} as never;
const settingsWith = (keep: string) =>
  loadSettings({
    RESTATE_INGRESS_URL: "http://127.0.0.1:8080",
    BROWSER: "local",
    BROWSER_KEEP_MINUTES: keep,
  });

describe("localBackend", () => {
  it("gives the runner a park and closes it on closeBrowsers", async () => {
    seen.parks.length = 0;
    const local = localBackend(settingsWith("10"), ingress);
    await local({ headless: true });
    const park = seen.parks[0] as SessionPark | undefined;
    expect(park).toBeDefined();
    if (!park) return;
    const closeAll = vi.spyOn(park, "closeAll");
    await local.closeBrowsers();
    expect(closeAll).toHaveBeenCalledOnce();
  });

  it("parks nothing when BROWSER_KEEP_MINUTES is 0", async () => {
    seen.parks.length = 0;
    const local = localBackend(settingsWith("0"), ingress);
    await local({ headless: true });
    expect(seen.parks).toEqual([undefined]);
    await local.closeBrowsers();
  });
});
