---
title: Accounts carry roles; keys never change
status: current
date: 2026-10-02
area: Trust
replaces: []
replaced_by: []
covers: [src/auth/roles.ts, src/auth/accounts.ts]
verified: b16131a
sources: [designs/2026-10-02-account-roles.md]
---
## Problem

One site may have several accounts (main, alt, admin). Callers must say which one to use without knowing the usernames, and nothing stored may move.

## Options

Rekeying entries by username was rejected: env and SSM names cannot carry `_` or case, and profiles, SSM params and wren's names all key on the current keys. No rekey means no data moved and no loss risk.

## Choice

Keys stay. An entry carries roles; one account holds a role per site, and a put that would give a role twice is refused. Exact key wins over role, so a key never reads another entry. A new password keeps the roles. Roles say which account on one site; purposes say which address a call runs as: kept apart. Access scopes match names as given and fail closed.

## When to switch

Not recorded.
