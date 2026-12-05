/** A token's env name under one account: `GMAIL_REFRESH_TOKEN__W_WREN_COM`. No imports: light callers (src/mail) use it. */
export function accountEnv(name: string, account?: string | null): string {
  if (!account) return name;
  return `${name}__${account
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .toUpperCase()}`;
}
