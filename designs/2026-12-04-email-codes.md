# Email codes: one route per address (WA-1572)

William, 12-04: "agents sometimes don't properly realize they are able to fetch 2 factor email six digit codes from emails like w3jinwaterloo ... it fails a lot and logins fail too." His idea: dedicated forwarding and API tokens; settings that allow many tokens; for him, Outlook forwards and Gmail has tokens.

## Goal

An agent that meets a "we emailed you a code" page types the code with one `place`, in any session, for any address the owner has. It never reads the mail. When it cannot, the error names the fix.

## What fails today (measured 12-04)

| Finding | Evidence |
|---|---|
| Reading works. Gmail tokens answer for bootlegman101oof, jinwilliam.jin, william@wrenautomation.com and will@williamjin.dev. | probe of `gmailFor().recent()`, all under 1.2 s |
| Extraction works. Workday, Oracle, Greenhouse, Goldman, Uber, GitHub and Microsoft code mails all give the right code. | `extractCode` over 60 days of code mail in 3 inboxes |
| `w3jin@uwaterloo.ca` has no reader. Its mail forwards to bootlegman101oof@gmail.com with `To: w3jin@uwaterloo.ca` kept. Nothing maps one to the other. `<site>.code` asks Gmail for the Waterloo address and fails: "GOOGLE_SERVICE_ACCOUNT is required". | `to:w3jin@uwaterloo.ca` in bootlegman matches; `deliveredto:` does not |
| A bare `code` needs `--codes <inbox>` when the session starts. A careers agent on an Oracle or Workday tenant has no stored login and no flag, so it has no path. | audit.jsonl: 0 code placements on any ATS host; bootlegman got 30+ "Confirm your identity" codes in 60 days |
| One inbox serves many applications. The newest code after `since` may be another session's. | careers/gmail.mjs matches the company "never the latest code: two applies share one inbox" |
| `william@wren-automation.net`'s token is dead: "invalid_grant: Account has been deleted". `accounts list` still shows "✓ consent". | probe |

## Options

| | How | For | Against |
|---|---|---|---|
| A. Forward map plus per-address tokens (chosen) | `MAIL_FORWARDS` maps an address to the inbox it forwards to; reads filter by `to:<address>`. An address with its own token reads itself. `*=<inbox>` sends every other address to one dump inbox. | Uses the forwarding and tokens that exist. One owner can keep inboxes apart; another can dump all in one. The `to:` filter keeps a shared inbox exact. | One more setting. A forward that rewrites `To` (an Outlook "forward as attachment" rule) needs `*` or its own token. |
| B. One dump inbox for everything | Every address forwards to one Gmail; one token. | One token to keep alive. | Forwarding must be set on every mailbox (Gmail asks to verify each). Personal mail mixes in. Other owners lose separation. It is A with only `*` set. |
| C. Each provider's own API | Microsoft Graph for Outlook, Gmail API for Gmail. | No forwarding. | UWaterloo's tenant needs admin consent for third-party Mail.Read. A second OAuth provider to keep. |
| D. IMAP with app passwords | `ImapReader` exists. | One protocol. | Microsoft 365 turned off basic auth; Gmail app passwords need 2-step and are one more secret each. |

Priorities, in order: works for the addresses William has now, then exact under parallel runs, then no new secret to keep. A wins on all three. B is a setting of A (`*`), so it stays open.

## How it works

1. **Route** (`src/auth/inbox-route.ts`, one seam): an address resolves to `{read, to}`.
   - A `MAIL_FORWARDS` entry for the address: read that inbox, `to` = the address.
   - Else an address with its own token, or in the Workspace domain: read itself, `to` = null.
   - Else a `*` entry: read the dump inbox, `to` = the address.
   - Else no route: the error says "forward it (MAIL_FORWARDS) or connect its Gmail".
   `codesFor` and `signupInbox` both use it, so `--codes`, `<site>.code`, `code@<address>` and sign-ins agree.
2. **Read**: `recent(inbox, since, {to})` adds `to:<address>` to the Gmail query.
3. **Pick**: newest code after `since`, never one already typed. "Typed" is a file shared by every process on the Mac, kept 1 hour. When the page's title or host shares a word with a mail's sender or subject ("Navy Federal"), that mail goes first.
4. **Place**:
   - `place{secret:"code@<address>"}`: the code sent to that address, in any session, no flag.
   - `place{secret:"code"}` with no `--codes`: the last address this session typed or placed into a page.
   - Hosts: any. A mailed code (`code`, `code@<address>`) lands on any host (William 12-05: a Honeywell code was refused on its Oracle tenant, the address was typed on another host). Passwords and authenticator codes keep the host guard.
5. **Teach**: an answer whose page shows an empty one-time-code field adds `code: {seen, next}`, as `captcha` does. `next` names the exact `place`.
6. **Live readiness**: `accounts list` reads each inbox once and shows a dead token as dead.

## States (one code ask)

| State | Shows | Enters on | Next |
|---|---|---|---|
| routed | — | `place` of a code name | waiting; no route |
| no route | error: the address and the fix | no forward, no token, no `*` | — |
| waiting | — (poll every 3 s, up to 90 s) | route found | typed; timed out |
| typed | `{ok, secret}`; the code joins the typed file | a code newer than `since`, not typed before | — |
| timed out | error: "not arrived in <inbox> (to <address>)" | 90 s | — |

## The account record (12-04)

William: each email account names its browser profile (`google@wren` is william@wrenautomation.com) and whether it has a token, or can never have one (w3jin@uwaterloo.ca: the school owns the Outlook tenant, so codes come by the forward to bootlegman).

`accounts.json` entries gain two stored fields; `accounts list --json` adds three computed ones.

| Field | Stored or read | Says |
|---|---|---|
| `profile` | stored | The browser profile signed in as the address. Unset: the credential whose username it is. |
| `tokenBlocked` | stored | Why no mail token can be made. |
| `token` | read | `kept` (a consent in env), `workspace` (the service account), `none`, or `blocked`. |
| `codes` | read | `inboxRoute`: `{read, to}` (own inbox, or the forward's inbox by To); null: nothing reads it. |
| `inboxError` | read | The live read failed (a dead or deleted token). |

The forward stays in `MAIL_FORWARDS`: one source; `*` belongs to no account. The record's profile also names its credential, so `outlook@uw` counts as w3jin's login.

## Reading a mailbox in its browser (WA-1583)

**Why.** Since about 2026-12-03 23:30 UTC no Greenhouse mail reaches bootlegman (inbox, spam or trash), yet it lands in the Waterloo inbox. Waterloo's forward rewrites the envelope sender to `w3jin+SRS=<hash>=<tt>=<original domain>=<original local part>@connect.uwaterloo.ca` (before: a short hash at `uofwaterloo.onmicrosoft.com`). Greenhouse's envelope is `bounce+<id>-w3jin=uwaterloo.ca@us.greenhouse-mail.io`, so the rewritten local part is about 81 characters, past the 64 that mail allows. Every copy that arrived since then is 36 to 60 characters. Waterloo's inbox has no bounce notices: the loss is silent. 7 careers runs ended "security code (none found)" (Point72, Stripe, Coinbase, The Nuclear Company, OneEthos, Akuna, StackAV). The cause is inferred from the headers; only Waterloo's logs can prove it.

| | How | For | Against |
|---|---|---|---|
| A. Read the mailbox in its signed-in profile (chosen) | A compiled read flow opens Outlook on the web in `microsoft@uw` and keeps the page's own list call (`FindConversation`): sender, subject, time, a 250-character preview that holds the code. | Sees every mail, whatever the forward does. No new secret. The sign-in is the Outlook walk plus the university's (Duo texts; texts are free). | A browser per read: about 15 s from a cold CLI, less with the browser kept between polls. Duo signs it out after some weeks; the next read signs in again. |
| B. An inbox rule that forwards (not redirects) code mail | Exchange sends the copy as w3jin, so the envelope is short. | No browser. | Changes his mailbox (his yes). Still rides Waterloo's transport, which changed once without notice. Not tested. |
| C. Each caller reads Outlook itself | careers adds its own reader. | — | A second code path per caller; the next tool repeats it. |
| D. Forward first, mailbox second | Poll bootleg; open the mailbox only after N s with nothing. | Gmail answers in about 1 s. | Every Greenhouse code waits out N s first. The mailbox already answers in a poll or two, and the forward still answers when the mailbox cannot (below). |

Priorities, in order: every code arrives, then one way to ask for a code, then no change to his mailbox. A wins.

**How.**
- `accounts.json` `inbox: "web"` with `profile` names it (`accounts add <address> --inbox web`). w3jin: `profile: outlook@uw`, whose sign-in keeps its session in the `microsoft@uw` profile (the credential `microsoft@uw`; moved from `outlook@uw` 12-04, and LEARN uses it too).
- `inboxRoute` reads a web entry first: `{read: "web:outlook@uw", to: null, or: <the forward route>}`. Its mailbox holds all of its mail; a forward can drop some.
- A poll whose mailbox read fails (the profile is busy or signed out) reads `or`, the forward, for that poll (`messageSource`). Dell, Oracle and Workday codes keep the forward's speed then.
- `routedMailReader` (services-signin.ts) runs `outlookInbox` for `web:` reads and Gmail for the rest. One runner per process, its browser kept between polls. Each read writes the list to `web-inbox/<login>.json`; a process the profile turns away (another holds it) reads that file while it is under 20 s old, else the forward answers.
- A spent code is keyed by the address, not the inbox read: one code, whichever inbox showed it.
- `autobrowse accounts code <address> --since <iso> --match <company>` waits for the code by the address's route and prints it; `--match` takes only mail that names the company, since a shared inbox holds other runs' codes (`--prefer` only orders). `accounts mail <address>` prints the mail as JSON. A caller names the address the application used, never an inbox.
- Signed out: the read stops on the sign-in page in about 3 s and says `autobrowse login outlook@uw`; the poll falls to the forward. `outlook@uw` maps to the `microsoft@uw` profile in flows; explore and `open outlook@uw` still open the old `outlook@uw` profile, which is signed out.
- The Outlook sign-in: the app opens `outlook.office.com/mail/` (signed out, `outlook.live.com` shows Microsoft's product page, with no wall). It ends only on the mailbox (outlook.live/office.com or outlook.cloud.microsoft). Its sign-in also runs on `adfs.uwaterloo.ca`, with the university's screens (`walks/logins/uwaterloo.ts`, shared with LEARN). Microsoft's "Do you trust uwaterloo.ca?" is a screen of the Microsoft walk. `login` signs in on a wall that a script redirect reaches after the open settles.
- Not read: Junk Email (the code mails seen sit in the inbox).

## v2: one mail module, a source list per account (2026-12-05, WA-1588)

William, 12-05: "the abstraction should be 'use this function in the code to solve this 2 factor flow'. Under the abstraction is all this email forwarding logic (only needed for uw) + fallback, vs api token for other gmail accounts, and an extendible design pattern for future emails with different domains." Also: the function gives the code and never types it; the matching "should be better, have more fallbacks"; migrate the accounts for him and verify.

### What fails today (12-05)

| Finding | Evidence |
|---|---|
| careers reads Gmail by its own token (`careers/gmail.mjs`): Greenhouse codes, Oracle PINs, Workday/iCIMS/RippleMatch verify links, replies. It never sees the UW mailbox, and it never marks a code as typed. | Vertiv's "Confirm your identity" sat in the UW mailbox only (12-05) |
| The route is strings: `web:<login>` in `read`, `MAIL_FORWARDS` in env, a token found by env name. A new kind of inbox adds more parsing. | `inbox-route.ts` |
| The forward answers only when the mailbox read throws, never when it returns no match. | `messageSource` `read(r).catch(… read(r.or))` |
| `--match` took one word. Oracle mails name no tenant id (Dell: dellrecruiting@, Goldman: GSRecruiting@oracle.com). Fixed in efaf18d: a word list, any one picks the mail. | dry check 12-05: 3 of 3 "PIN none found" |

### Target

```ts
import { emailCode, emailLink, emailMail } from "@william_jin/autobrowse/email";
const pin = await emailCode("w3jin@uwaterloo.ca", { since, match: ["Dell Technologies", "dell"] });
const url = await emailLink("w3jin@uwaterloo.ca", { since, match: ["Dell"], host: "myworkdayjobs.com" });
```

The caller names the address the form used. It never names an inbox, a token or a forward. The page side stays in the caller (Oracle: 6 boxes and Verify; Workday: open the link).

### Options (the extension point)

| | How | For | Against |
|---|---|---|---|
| A. Source list per account (chosen) | `accounts.json` `mail: [{via, …}]`; a registry maps `via` to a `MailSource`. | The fallback is the owner's own setup (his forward), so it sits on the address. A new kind is one file. | One migration of `accounts.json` (done by us). |
| B. One provider per domain | `UwProvider` holds the mailbox plus the forward. | Less config. | The forward is his setup, not Waterloo's. A second UW account with a token needs a new provider. |
| C. Keep the route strings | More `web:`-style prefixes, `MAIL_FORWARDS`. | No migration. | Logic hidden in strings; each kind adds parsing. |

Priorities, in order: no missed code, no code typed twice, a new kind is one file, migration cost. A wins the first three.

### How the sources are read: race, not chain

William asked "forward first, fall back to UW". Measured: the forward drops all Greenhouse mail since 12-03 and Oracle mail on 12-05, silently. Forward-then-mailbox makes each of those codes wait out the forward (option D, rejected 12-04). So each poll reads every source at its own pace and the first matching mail wins:

- `gmail-api` and `forward` (a Gmail read by `to:`): every 3 s, about 1 s each.
- `outlook-web`: every 10 s, one browser kept between polls (the 12-04 runner).
- A source that throws (signed out, profile busy, dead token) is skipped for that poll; the error is kept for the miss report.

When the forward works the code comes in about 1 s; when it drops mail the mailbox answers in one browser read.

### Module (`src/mail/`)

| File | Holds |
|---|---|
| `source.ts` | `interface MailSource { id; everyMs; read(q: {since}): Promise<Message[]> }`; `SourceContext { address, gmail, outlook? }` |
| `sources/gmail-api.ts` | the address's own token, or the Workspace service account |
| `sources/forward.ts` | a Gmail read of `inbox`, filtered `to:<address>` |
| `sources/outlook-web.ts` | the `outlookInbox` flow in `profile`; `outlookReader` shares one read per 2 s, and the last list across processes |
| `registry.ts` | `via` → kind; unknown `via` is an error that names the known ones; `parseSpec` (`forward:<inbox>`); `mailSpecs` (the list, else the default) |
| `race.ts` | `raceSources`: each source in its own loop, the first match wins, errors kept |
| `match.ts` | the matcher (below); `extractCode` moved here |
| `mailbox.ts` | `mailbox(deps)`: `code`, `link`, `mail`; `MailMiss`; `mailCodeSource` (a sign-in's `CodeSource`) |
| `migrate.ts`, `forwards.ts` | the one-time move (`accounts migrate-mail`); the only readers of `inbox: "web"` and `MAIL_FORWARDS` |
| `email.ts` | `emailCode`, `emailLink`, `emailMail`, `mailSources(address)`; package export `./email` |
| `src/app/services-mail.ts` | `mailboxFor(settings)`; `localMailbox()` for a library caller (boots once from the caller's folder) |

The calls ship on `./email`, not `./mail` (changed in the build, 12-05). `./mail` is a pure piece (`test/pieces.test.ts`; wren imports its readers). A no-argument `emailCode` loads this install's settings, so it reaches app code. `./mail` keeps the readers only. Each call also takes `{box}` for a caller with its own mailbox.

`codesFor` (`--codes`, `<site>.code`, `code@<address>`, sign-ins), `accounts code|link|mail`, and `signupInbox` all call this module. `inbox-route.ts`, `routedMailReader`'s `web:` branch and the `mailForwards` setting are gone. Boot skips a `mailForwards` left in `settings.json`.

### Matcher

1. Window: mail at or after `since` minus 60 s (clock skew between the page and the mail server).
2. Kind: a code mail (`CODE_MAIL`) for `emailCode`; a verify mail (subject or link text) for `emailLink`.
3. Words: `match` is a list; any one word picks the mail. Words and the mail's sender, subject and text compare lowercased with all but letters and digits dropped ("GM Financial" finds `oracle.gmfinancial.com`). Words under 3 characters are dropped.
4. Order: a mail whose sender or subject has a `prefer` word first, then newest.
5. Spent: never a code or link already used for this address (the shared typed file, 1 hour).
6. Extraction falls through: the existing `extractCode` patterns over subject and text, then the HTML part stripped to text, then digits split by spaces ("1 2 3 4 5 6").
7. Miss: after the timeout the error lists each source's result (n mails, or its error) and the sender and subject of each code mail it saw but did not match. A caller sees why, not just "none found".

No match-anything fallback: two runs share one inbox, and the lone code in the window can be the other run's.

### Migration (we run it)

| Address | `mail` |
|---|---|
| jinwilliam.jin@gmail.com, will@williamjin.dev, bootlegman101oof@gmail.com, itslanaleeds@gmail.com | `[{via: "gmail-api"}]` |
| william@wrenautomation.com | `[{via: "gmail-api"}]` (token; the Workspace account also works) |
| william@wren-automation.net | `[]` (account deleted; `accounts list` says so) |
| w3jin@uwaterloo.ca | `[{via: "outlook-web", profile: "outlook@uw"}, {via: "forward", inbox: "bootlegman101oof@gmail.com"}]` |

`inbox: "web"` and `MAIL_FORWARDS` are read once by the migration and dropped: `autobrowse accounts migrate-mail` prints the change; `--write` saves it. A `*=` forward has no v2 form; the migration warns. Until it runs, an `inbox: "web"` account has no source. A record with no `mail` gets `gmail-api` when a token for it exists (new Gmail accounts need no edit). The box reads `AUTOBROWSE_ACCOUNTS`; it has no UW profile, so `outlook-web` is skipped there and the forward answers.

### careers

`pinCode`, `securityCode` and `mailLink` become calls to `emailCode` / `emailLink` (after the npm release that has `./email`). Its own Gmail token and fallback go. The tokens stay in careers' own env: `localMailbox` boots from the caller's folder. Replies (`ingest`) read through `emailMail`, so replies the forward drops reach the store.

### Proof

- Unit: each source against a fake; the race (fast source wins, slow source wins when the fast one has nothing, a throwing source is skipped); every matcher rule; the migration on a copy of the real file (7 records).
- Live, every account: one real code per address. Gmail accounts: the newest past code mail in each inbox (`--since` 30 days back), no mail sent. w3jin: a real Oracle PIN and a real Greenhouse code from the mailbox, and one from the forward with the mailbox signed out.
- careers: the Oracle dry check passes 3 postings.

## Non-goals

- Login walks that fail on screens they do not know (Google "other-way", Microsoft live.com OAuth, GitHub SMS page, Reddit focus). Those are not code reads; separate tasks.
- SMS codes: same `MessageReader` shape, untouched.

## Decision log

- 2026-12-04: A over B, C, D (priorities above). `*` keeps B one setting away.
- 2026-12-04: account record gains `profile` and `tokenBlocked`; `accounts list` shows mail token and code route per address. lana (itslanaleeds@gmail.com) consented in `google@lana` after the Google walk learned the reCAPTCHA page and the passkey offer (WA-1576).
- 2026-12-04: WA-1583: A (read the mailbox in its browser) over an inbox rule and a reader per caller (priorities above). Measured: forward on ("Email is being forwarded to bootlegman101oof@gmail.com"), no bounce notices, Greenhouse mail in the Waterloo inbox only. Live: `accounts mail` 9 rows in 16 s; the HRT, StackAV and Akuna Greenhouse codes sit in the previews (8 digits; 40 of 40 past Greenhouse codes extract right). Two `accounts code` at once: the one turned away read the forward (`--match dell`, 6 s), the other the mailbox (`--match hudson`, 12 s, 76427217, a code bootleg never got). Open: B needs his yes.
- 2026-12-05: WA-1588: v2, a mail module with a source list per account (A over a provider per domain and the route strings; priorities in v2). Sources race, not chain: the forward dropped Greenhouse (12-03) and Oracle (12-05) mail silently. William asked forward first; the race keeps its speed and loses no code. `--match` takes a word list (efaf18d).
- 2026-12-05: WA-1588 build: the calls ship on `./email`, not `./mail`. `./mail` is a pure piece: wren imports it, and `test/pieces.test.ts` walks lazy imports too. The no-argument `emailCode` loads app settings. Options: relax the piece check (wren's bundle would follow the app import), a hook set at boot (careers imports only the mail entry, so nothing sets it), or a second entry (picked). `migrateMail` leaves `mail` off an account that nothing reads yet, so a later consent reads it by default; `[]` only for a dead token. Card: `decisions/2026-12-05-mail-sources.md`.
- 2026-12-05: mailed codes drop the host guard; the per-address host list (`codeHere`) is gone. A code lives minutes and works only for its sender. Logins keep the guard.
