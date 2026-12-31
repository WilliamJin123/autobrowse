---
title: "A login's fields go on any host; every fill audited, a canary refused"
status: current
date: 2026-12-06
area: Trust
replaces: []
replaced_by: []
extends: [2026-09-22-vault-in-credvault]
covers: [src/auth/guard.ts, src/auth/signup.ts]
verified: 259e14c7
sources: [commit 2d0b40ae, "owner, 2026-12-06 and 2026-12-10 (notes in src/auth/signup.ts and src/app/cli-record.ts)"]
---
## Problem

A password was typed only on a host that carries its site's name. Workday tenants and signups that hand off to another host carry other names, so good sign-ins were refused.

## Options

Not recorded. Before: origin binding for every secret.

## Choice

A login's name, password and codes go on any host: stored logins since 12-06, minted ones since 12-10. The cost: a look-alike page can get a password. What stays is detection. Every fill is a line in the [hash-chained](../how-it-works/hash-chain.md) audit ledger with its page, and a canary login is refused. The host check stays for a login's other details, and for each secret of a compiled workflow.

## When to switch

Not recorded.
