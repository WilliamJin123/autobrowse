# Sign up and sign in

Login is the profile's job: a session opens signed in through the site's stored
login (`autobrowse login <site>` signs in by itself: password, the
Google button, TOTP, mail or SMS codes). If a wall stays up, say so and stop.

## Before a signup

1. Does the address already have an account? `autobrowse known <site>`
   asks the site's forgot-password page and reads the inbox; nothing changes.
2. The site's own agent path: `/agent-signup.md`, `/.well-known/agent-access.json`,
   `/llms.txt` (`autobrowse read <url>`). Telnyx has one.
3. Which address: the accounts policy's `signup` account unless told otherwise
   (accounts.md). Wren's accounts sign up on Wren's addresses.

## The signup agent

```sh
autobrowse signup <site> --email <address> --name "…" --handle <handle> [--headed]
```

The password is minted and stored first, then an agent fills the form placing
email, password, code and phone by name; it never sees them. `--by-hand` for a
page with a bot check: William's browser, password on the clipboard.

This is a headless loop for unattended runs. From a chat, sign up in explore
instead (yourself; the `browser` subagent when it is a side chore): `start.sh <site> <url> ""
--signup <address> --headed` mints and stores the password the same way.

## By hand in explore: secrets by name

`place` types a secret only when the session was opened with the flag that
gives it (flags go after the port in `start.sh`). Codes need no flag:

| Secret | Flag |
|---|---|
| `code` | none: the code mailed to the address this session last typed or placed. `--codes <inbox>` or `--signup` fixes the inbox |
| `code@<address>` | none: the code mailed to that address (`code@w3jin@uwaterloo.ca`) |
| `email`, `password`, `phone` (E.164), `phoneLocal` (no country code) | `--signup <address>` |
| `password` | `--new-password <address>` |
| `<site>.username`, `.password`, `.code`, `.phone`, `.phoneLocal` | none: any stored login, looked up when placed (one stored mid-session works at once), only where the host's registrable name is the site's (x.com for `x`). `--login <site>` also allows hosts that contain the name (signin.aws.amazon.com) |
| `card.number`, `.exp`, `.expMonth`, `.expYear`, `.cvc`, `.name`, `.postal` (`card@<label>.…`) | none: payment-gated |
| `card.code` (`card@<label>.code`) | none: the bank's 3-D Secure text, from the paired phone's Messages. Only after a `place card.*` this session, inside the payment yes (or a live `spend --grant`), within 10 min of the card. Any host or frame |
| `profile.taxId`, `.name`, `.firstName`, `.lastName`, `.birthday`, `.gender`, `.email`, `.phone`, `.phoneLocal`, `.address1` … `.countryName` (`profile@<id>.…` picks one) | none: the Mac's wallet profiles; any host |

A missing secret's error names the flag.

### Emailed codes

- A page asks for a code we emailed or texted: `place` it. Never open the mail or ask William. An answer's `oneTimeCode` names the exact `place`.
- The code is read from the address's inbox: its own Gmail token, the Workspace, or the inbox it forwards to (`MAIL_FORWARDS`, filtered by `To`). `autobrowse accounts list` reads each one live.
- "no inbox here reads it": forward the address (`autobrowse settings set mailForwards "<address>=<inbox>"`, `;` between pairs, `*=<inbox>` for every other address) or connect its Gmail.
- "no new code arrived": press the page's send or resend button, then `place` again. A typed code is never typed again.

Billing email, phone and tax id need no `place`: once a card lands, and again
before a spend click, explore sets every such field to the card owner's
profile (the answer says `billing: [...]`). Never type another email there.

Phone: a separate country picker → pick the country, then `phoneLocal`. One box
that reads the country from the digits (a flag changes as you type) → `phone`;
the local number there is read as another country.

A key or token the site shows after signup: `keep` it (explore.md).
