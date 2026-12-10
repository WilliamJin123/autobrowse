---
type: process
status: verified
verified: 2026-09-28 @ 70aefc3
consumes: [site-login, credential, sign-in-context, identity-provider, screen]
produces: [session]
---

# sign-in

A flow meets a login wall; the runner signs in with what the vault holds and tries the page again.

## Input → Movement → Output

A `FlowPage` on a wall, the site name and, when known, the account. The runner's `login` hook resolves the site's spec, picks a method (password, or a provider button), builds a `SignInContext`, runs the spec's `signIn` (a form or a walk), and answers second factors from the vault, an inbox or the phone. `signed-in` retries the open; `no-credential` or `unknown-site` hands off as `NeedsHuman`.

## Why this shape

If flows signed in themselves, every flow would carry every site's quirks and every secret path. One hook means one guard (the password is typed only on the spec's origins), one audit row per typed secret, one place a wall is recognised, and one walk per site that branches.

## Steps

1. The runner sees a wall after navigation and calls `runner.login(fp, site, account)`; a second wall while signing in is not retried. Explore's `open` passes `signIn: "url"`: a wall seen only in the text (`Wall.by`) returns to the agent, who runs `<site>-login` — `src/browser/flow.ts:97-100,512-523`
2. `loginProvider` resolves the spec (`resolveLogin`), lists methods (`methodsOf`: password first, then each `via`) — `src/auth/login.ts:558-652,429,654`
3. `signInContext` binds the credential, the code sources and the phone notifier — `src/auth/login.ts:504`; codes: `src/auth/codes.ts:121-215`, inbox lock `:237`; emailed codes: `mailCodeSource` over the account's raced mail sources — `src/mail/mailbox.ts:191`
4. The page is bound to the spec's origins (`boundPage`, `passwordDomains`) so a fill of the password on any other host is refused and recorded — `src/auth/guard.ts:88`, `src/auth/login.ts:423`
5. `spec.signIn(ctx)`: `formLogin` for a form, a walk built from its spec (`src/auth/login.ts:212`), `oauthLogin` presses the provider button and hands to `providerOf(via).signIn` (`:272`, `providerOf` in `src/auth/providers.ts`), a repo walk for a branching site (`src/walks/logins/*.ts`, run by `src/walks/flow.ts`; `walk()` in `src/browser/screens.ts`)
6. A method that throws `LoginFailed` yields to the next; none left → `no-credential` — `src/auth/login.ts:184,585-636`
7. The runner retries the open; a wall still there is a person's (`NeedsHuman`) — `src/browser/flow.ts:512-533`

## Accounts on per-company portals (`fp.account`)

A compiled flow on a portal where each company holds its own accounts (UltiPro, SuccessFactors, Avature) calls `fp.account({ login: "<ats>@<company>", email })` on the sign-in page. The runner's `account` hook (`accountProvider`, `src/auth/account.ts`; `localAccount` builds it on this install) signs in once with the stored login; none stored: mints a 20-character password, stores it, fills the sign-up form; refused or "exists": a reset by mail with a fresh minted password, stored first. Reset and verify links come from the caller's `MailReader` (careers reads its own Gmail). No reset mail means no account there: it makes one. A lockout, a failed reset or a Google login stops with `sign-in refused:`. Careers designs/2026-12-10-compile-unblock.md D1.

## If you change this

- **Hits:** every spec in `src/auth/sites.ts`, the repo walks (`src/walks/logins/*.ts`), `src/app/services-state.ts:269` (`loginFor`), compiled workflows and site browser legs (they meet walls through the same hook), `autobrowse login`, `accounts check`, `test/login-walks.test.ts`, `test/site-fakes.ts`.
- **Does not hit:** API legs (tokens, never a wall), the engine.

## Surfaces

| Surface | Role |
|---|---|
| the runner | calls, on a wall |
| `autobrowse login <site>` (manual only, never scheduled) | calls for one site or all |

## See

- Objects: [[site-login]], [[credential]], [[sign-in-context]], [[identity-provider]], [[screen]], [[guard]]
- Source: `src/auth/login.ts`, `src/browser/flow.ts`
