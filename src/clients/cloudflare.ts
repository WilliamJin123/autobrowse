/** Cloudflare's token check: the API's own verdict on a token the bootstrap minted or holds. */
import type { HttpClient } from "./http.js";

const API = "https://api.cloudflare.com/client/v4";

/** `GET /user/tokens/verify` with the candidate token: active or not. Never throws on a bad token. */
export async function verifyCloudflareToken(http: HttpClient, token: string): Promise<boolean> {
  const r = await http.json<{ success?: boolean; result?: { status?: string } }>(
    `${API}/user/tokens/verify`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  return r.ok && r.body?.success === true && r.body.result?.status === "active";
}
