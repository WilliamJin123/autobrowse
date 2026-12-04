import { describe, expect, it } from "vitest";
import { holderOfDir, openPlan } from "../src/app/open-profile.js";
import { SITE_LOGINS } from "../src/auth/sites.js";

// WA-1575: a person opens a stored account's own profile; never beside a driven browser
describe("autobrowse open", () => {
  const base = { profileDir: "/p/instagram@lana", exit: null, holder: null, logins: SITE_LOGINS };

  it("opens the site's home, or the URL given", () => {
    expect(openPlan("instagram@lana", undefined, base)).toEqual({
      open: true,
      urls: ["https://www.instagram.com/"],
      again: false,
    });
    expect(openPlan("instagram@lana", "https://www.instagram.com/lana/", base)).toMatchObject({
      urls: ["https://www.instagram.com/lana/"],
    });
  });

  it("refuses a profile with an exit and one an automated browser holds", () => {
    expect(openPlan("x@wren", undefined, { ...base, exit: "mobile" })).toMatchObject({
      open: false,
      why: expect.stringMatching(/mobile exit/),
    });
    const driven = { pid: 7, command: "Chromium --remote-debugging-pipe --user-data-dir=/p/x" };
    expect(openPlan("x", undefined, { ...base, holder: driven })).toMatchObject({ open: false });
  });

  it("a window of ours holds it: the URL goes to that window", () => {
    const mine = { pid: 8, command: "Google Chrome for Testing --user-data-dir=/p/instagram@lana" };
    expect(openPlan("instagram@lana", undefined, { ...base, holder: mine })).toMatchObject({
      open: true,
      again: true,
    });
  });

  it("names the holder's command", () => {
    const procs = [{ pid: 3, ppid: 1, command: "Chrome --user-data-dir=/p/a", rss: 0 }];
    expect(holderOfDir(procs, "/p/a", () => 3)).toEqual({
      pid: 3,
      command: "Chrome --user-data-dir=/p/a",
    });
    expect(holderOfDir(procs, "/p/a", () => null)).toBeNull();
  });
});
