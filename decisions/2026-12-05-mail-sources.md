---
title: "Emailed codes and links: one mail module, a source list per account, sources raced"
status: current
date: 2026-12-05
area: Sign-in
replaces: [2026-12-04-email-code-routes]
replaced_by: []
covers: [src/mail/mailbox.ts, src/mail/registry.ts, src/mail/race.ts, src/mail/match.ts, src/mail/sources/, src/mail/email.ts, src/app/services-mail.ts]
verified: pending
sources: [designs/2026-12-04-email-codes.md]
---
## Problem

The owner (WA-1588, 12-05): one call should give the code or link for an address, with the forward, the token and the mailbox under it. The route was strings (`web:<login>`, `MAIL_FORWARDS`, a token found by env name). The forward answered only when the mailbox read threw, never when it found nothing. careers read Gmail by its own token and never saw the UW mailbox.

## Options

- A. A source list per account: `accounts.json` `mail: [{via, …}]`; a registry maps `via` to a `MailSource`. Picked.
- B. One provider per domain (a UW provider holds the mailbox plus the forward): less config, but the forward is the owner's setup, not the domain's.
- C. Keep the route strings: no migration, but each new kind adds parsing.

Ranked by: no missed code, no code typed twice, a new kind is one file, migration cost.

## Choice

A. Sources race, not chain: each is read at its own pace (Gmail 3 s, Outlook on the web 10 s) and the first matching mail wins. A source that throws is skipped for that read; its error goes in the miss report. Every code and link read goes through `mailbox()`: `codesFor`, `accounts code|link|mail`, `signupInbox`. A miss throws `MailMiss` with each source's result and the code mails turned away.

The calls ship on `@william_jin/autobrowse/email`, not `./mail` as the design first said: `./mail` is a pure piece (`test/pieces.test.ts`, wren imports it) and the no-argument `emailCode` loads this install's settings. `./mail` keeps the readers only.

## When to switch

A provider that lets the tenant consent (Microsoft Graph for UW): add `graph` as one file in `sources/`. If wren needs `emailCode` from `./mail`, re-export it there and give the piece check a named exception.
