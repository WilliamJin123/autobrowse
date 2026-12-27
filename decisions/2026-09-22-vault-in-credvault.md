---
title: "Secrets in credvault (own package); autobrowse keeps origin-bound use"
status: current
date: 2026-09-22
area: Trust
replaces: []
replaced_by: []
covers: [src/auth/keep.ts, src/auth/guard.ts]
verified: b16131a
sources: [designs/2026-09-22-vault-split.md, designs/2026-09-22-observability.md]
---
## Problem

autobrowse was both browser and secret store, with different change reasons and consumers: wren's worker needs the secrets, never the browser.

## Options

- Signatures or ZK proofs per credential use: rejected (09-22); the store's reader would hold the signing key. Tamper evidence on the ledgers was the real gap.

## Choice

credvault: sealed file (key in Keychain), SSM env store for keys and env, one S3 file for the logins (since 2026-12-27; credvault's own card says why), [hash-chained](../how-it-works/hash-chain.md) audit ledger, TOTP, password generator. autobrowse keeps origin binding: a secret is typed only on its site's origins; every use, allowed or refused, is audited. Vault names (Keychain item, env prefix) are frozen; a rename strands stored data.

## When to switch

Not recorded.
