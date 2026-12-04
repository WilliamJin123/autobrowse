---
title: "Emailed codes: each address read by its route (own token, Workspace, or MAIL_FORWARDS filtered by To)"
status: current
date: 2026-12-04
area: Sign-in
replaces: []
replaced_by: []
covers: [src/auth/inbox-route.ts, src/auth/codes.ts, src/app/services-signin.ts]
verified: 19c8abf
sources: [designs/2026-12-04-email-codes.md]
---
## Problem

The owner (WA-1572, 12-04): agents miss emailed 2FA codes and logins fail. Codes were read only from an address's own Gmail token or the Workspace. `w3jin@uwaterloo.ca` forwards to a Gmail, but nothing mapped one to the other. A bare `code` needed `--codes` at session start. One shared inbox serves many parallel applications.

## Options

- A. A forward map (`MAIL_FORWARDS`) plus per-address tokens; reads of a forward filter by `to:<address>`; `*` sends every other address to one dump inbox: picked.
- B. Every address forwards to one dump inbox with one token: A with only `*` set.
- C. Each provider's API (Microsoft Graph for Outlook): UWaterloo's tenant needs admin consent for Mail.Read.
- D. IMAP with app passwords: Microsoft 365 turned off basic auth; one more secret per mailbox.

Ranked by: works for the addresses in hand, exact under parallel runs, no new secret to keep.

## Choice

A. One seam (`inboxRoute`) answers for `--codes`, `<site>.code`, `code@<address>` and sign-ins. A picked code is the newest after the ask, from a mail that speaks of a code, the page's sender first; a code typed once is spent for every process on the Mac (hashes in `codes-typed.json`, 1 h).

## When to switch

A forward that rewrites `To` (forward-as-attachment), or a provider that lets us read without forwarding: give that address its own reader in `inboxRoute`.

## Later: a mailbox read in its browser (WA-1583, 12-04)

Waterloo's forward began to drop Greenhouse mail (its rewritten sender passes 64 characters; design "Reading a mailbox in its browser"). An address marked `inbox: "web"` in accounts.json now routes first to its signed-in mailbox: `{read: "web:<login>"}`, read by the `outlookInbox` flow (the page's `FindConversation` list). The forward stays for everything else. Switch back when the forward carries every sender again, or a token becomes possible.
