import { describe, expect, it } from "vitest";
import { verifyCloudflareToken } from "../src/clients/cloudflare.js";
import { httpClient } from "../src/clients/http.js";
import { fakeFetch } from "./fakes.js";

describe("verifyCloudflareToken", () => {
  const verdict = async (answer: { status?: number; body?: unknown }) => {
    const { fetch, calls } = fakeFetch(() => answer);
    const ok = await verifyCloudflareToken(httpClient({ fetch }), "t0ken");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer t0ken");
    return ok;
  };
  it("is true only for an active token, and never throws on a bad one", async () => {
    expect(await verdict({ body: { success: true, result: { status: "active" } } })).toBe(true);
    expect(await verdict({ body: { success: true, result: { status: "disabled" } } })).toBe(false);
    expect(await verdict({ status: 401, body: { success: false } })).toBe(false);
  });
});
