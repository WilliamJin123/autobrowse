/**
 * One login can own several channels. `w@wren.com/Wren Review` is the channel of that title on that
 * login: its own token, client and channel id (each an `accountEnv` name), the login's profile.
 */
export function seatOf(account: string): { address: string; channel: string | null } {
  const at = account.indexOf("/", Math.max(0, account.indexOf("@")));
  const channel = at < 0 ? "" : account.slice(at + 1).trim();
  return channel ? { address: account.slice(0, at), channel } : { address: account, channel: null };
}

/** A token's env name under one account: `GMAIL_REFRESH_TOKEN__W_WREN_COM`. No imports: light callers (src/mail) use it. */
export function accountEnv(name: string, account?: string | null): string {
  if (!account) return name;
  return `${name}__${account
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .toUpperCase()}`;
}
