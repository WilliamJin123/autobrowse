---
title: "Account roles as aliases over stable keys; no rekey"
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

A site can have several accounts (main, alt, admin). Callers pick one without knowing usernames, and stored data must not move.

## Options

- Rekey by username: rejected; env and SSM names can't hold `_` or case, and profiles, SSM and wren all key on the current keys.
- Roles on existing keys: picked; zero migration.

## Choice

Keys are immutable. Entries carry roles: one account per role per site, a duplicate assignment is rejected. An exact key beats a role. A password change keeps roles. Roles (which account) and purposes (which sending address) are separate. Access scopes match exact names and fail closed.

## When to switch

Not recorded.
