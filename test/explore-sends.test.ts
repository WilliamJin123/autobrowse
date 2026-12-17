import { describe, expect, it } from "vitest";
import { isSend, readSends, type Sent } from "../src/explore/sends.js";

const post = (o: Partial<Sent> = {}): Sent => ({
  method: "POST",
  url: "https://recruiting2.ultipro.com/x/OpportunityApply/SubmitApplication",
  status: 200,
  ...o,
});

describe("explore: what a submit click sent", () => {
  it("beacons, pings and reads are no send; an unknown host is", () => {
    expect(isSend("POST", "https://rum.smartrecruiters.com/sink/")).toBe(false);
    expect(isSend("POST", "https://api-js.datadome.co/js/")).toBe(false);
    expect(isSend("POST", "https://a.example.com/x", "ping")).toBe(false);
    expect(isSend("GET", "https://a.example.com/apply")).toBe(false);
    expect(isSend("POST", "https://a.example.com/application")).toBe(true);
  });
  it("nothing left and the page did not move: not sent", () => {
    expect(readSends([], false)).toMatchObject({ verdict: "not_sent" });
    expect(readSends([], true)).toEqual({ verdict: "sent" });
  });
  it("bounced to sign-in or refused: not sent (UKG 12-15, 12-16)", () => {
    const login = post({ status: 302, location: "/x/Account/Login?redirectUrl=%2Fx" });
    expect(readSends([login], true)).toMatchObject({
      verdict: "not_sent",
      reason: expect.stringMatching(/sign-in/),
    });
    expect(readSends([post({ refused: true })], false)).toMatchObject({ verdict: "not_sent" });
  });
  it("any doubt reads as sent", () => {
    expect(readSends([post()], false)).toEqual({ verdict: "sent" });
    expect(readSends([post({ status: null })], false)).toEqual({ verdict: "sent" });
    expect(readSends([post({ status: 302, location: "/thanks" })], true).verdict).toBe("sent");
    expect(readSends([post({ refused: true }), post()], false)).toEqual({ verdict: "sent" });
  });
});
