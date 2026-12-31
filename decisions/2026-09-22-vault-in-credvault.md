---
title: "Secrets in credvault (own package); autobrowse keeps their use"
status: current
date: 2026-09-22
area: Trust
replaces: []
replaced_by: []
covers: [src/auth/keep.ts, src/auth/guard.ts]
verified: 259e14c7
sources: [designs/2026-09-22-vault-split.md, designs/2026-09-22-observability.md]
---
## Problem

autobrowse was both browser and secret store, with different change reasons and consumers: wren's worker needs the secrets, never the browser.

## Options

- Signatures or ZK proofs per credential use: rejected (09-22); the store's reader would hold the signing key. Tamper evidence on the ledgers was the real gap.

## Choice

credvault: sealed file (key in Keychain), SSM env store for keys and env, one S3 file for the logins (since 2026-12-27; credvault's own card says why), [hash-chained](../how-it-works/hash-chain.md) audit ledger, TOTP, password generator. autobrowse decides where a secret is typed; every use, allowed or refused, is audited. Since 12-06 a [login's fields go on any host](2026-12-06-login-fields-on-any-host.md); every other secret keeps to its site's hosts. Vault names (Keychain item, env prefix) are frozen; a rename strands stored data.

## When to switch

Not recorded.
