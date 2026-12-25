---
type: object
cluster: auth
universe: live
status: verified
verified: 2026-09-28 @ 70aefc3
entity: src/auth/providers.ts
---

# Identity provider

A sign-in reused by every site that shows its button: `IdentityProvider` in `src/auth/providers.ts` (google, github, microsoft). Google's is the walk in `src/auth/google.ts`.

## Why this shape

"Sign in with Google" on any site lands on the same pages, so one sign-in serves all of them. The registry is filled at import time by the file that owns each sign-in, so nothing cycles (`registerProvider` in `src/auth/providers.ts`).

## Shape

- `PROVIDERS`, `IdentityProvider { site, host, buttons, signIn }`, `registerProvider`, `providerOf` — `src/auth/providers.ts`
- Google, GitHub, Microsoft: `src/auth/{google,github,microsoft}.ts` register only; `walkInPlace` (`src/auth/providers.ts`) runs the repo walk (`src/walks/logins/{google,github,microsoft}.ts`) in place on the page the button opened. `signInToGoogle` is that walk for a direct caller
- Google's walk: second step by the kit's `WAY_RANK` (`src/auth/sign-in-kit.ts`): password → TOTP → SMS → passkey → Tap Yes (a mailed code ranks above SMS in the kit; Google's is not mapped yet); a passkey page shown first goes to the list once while a better way is open (WA-1543); its apps (gmail, drive, calendar, docs, sheets, google-admin) come from `WALK_APPS.google` in `src/auth/sites.ts`

## Connected to

- **owned-by:** the registry
- **joins:** [[site-login]] (`via`, `oauthLogin`), [[sign-in-context]], [[screen]], the OAuth consent flows (`src/browser/flows/oauth-consent.ts`)
- **looks-like-but-is-not:** `IdentityProvider` in `src/auth/identities.ts:18` (where an account lives: google or microsoft)

## If you change this

- **Hits:** `src/auth/login.ts:288-360` (`oauthLogin`, `landAfterOauth`), `src/auth/sites.ts`, `src/browser/flows/*-oauth-consent.ts`, `src/sites/account-policy.ts` (`consentProviderOf`), `test/login-walks.test.ts`.
- **Does not hit:** `src/auth/identities.ts`; site API tokens.

## Surfaces

| Surface | Role |
|---|---|
| site logins with `via` | call `signIn` |

## See

- Source: `src/auth/providers.ts`, `src/auth/google.ts`
- Design: `designs/2026-09-27-screens.md`
