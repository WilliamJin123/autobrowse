---
title: Secrets live in credvault; autobrowse keeps only what needs a page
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

autobrowse was two things: a browser that signs in, and the place its secrets live. They change for different reasons and have different users: wren's worker needs the secrets and never the browser.

## Options

Signatures or zero-knowledge proofs on each credential use were rejected (09-22): one party reads the store and would hold the signing key too. Tamper evidence on the ledgers was what was missing.

## Choice

The vault is its own package, credvault: the sealed file (key in the Keychain), the SSM env store, the hash-chained audit ledger, TOTP and the password generator. SSM is the truth since credvault 0.4.0. autobrowse keeps what needs a page: a secret is typed only on its own site's origins, and every use, allowed or refused, is an audit line. The vault names (Keychain item, env prefix) never change, since a change strands what is stored.

## When to switch

Not recorded.
