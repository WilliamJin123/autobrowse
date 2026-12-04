# Open a stored account yourself (2026-12-04, WA-1575)

## Goal

William opens an account autobrowse runs (for example `instagram@lana`, which the onlyfeet queue posts from) with no agent in between:

- On the Mac: one command opens the account's own browser profile in a Chrome window.
- On the phone: the account goes into the native app (Instagram) once, with no typing from memory and no wait for a code.

William, 12-04: "having to have u start ur own chrome or needing to manually transport it into mynown browser is annoying. ESPECIALLY for looking on phone"; "A is fine"; the phone link "if the link works on my phone too".

## Why not a cookie or token hand-off

- A native app (Instagram for iOS) makes its own device-bound token at sign-in. A web cookie cannot go into it.
- Copying a profile's cookies into another browser (`authbridge restore` into William's Chrome) runs one session in two browsers with two fingerprints. Instagram watches for that. authbridge's first priority is "no forked sessions" (designs/2026-11-25-authbridge.md).

## Options

Mac:

| | Option | For | Against |
|---|---|---|---|
| A1 | `autobrowse open <profile>`: the profile's own folder in a Chrome window (`openInWindow`, as ⌘⇧O does) | No copy: same cookies, same browser build, same exit | Mac only |
| A2 | Copy the sign-in into William's own Chrome (authbridge) | His own browser, his extensions | A forked session (above) |

Phone:

| | Option | For | Against |
|---|---|---|---|
| B1 | `creds link <login> --text`: the one-time link goes to the phone by iMessage; the Mac then reads the site's code from the account's inbox for 10 min and texts it | Existing parts: `creds link`, the phone channel, the code reader (WA-1572). iOS offers a texted code above the keyboard | Two messages |
| B2 | The link page shows the code live | One page | The Mac must push to Wren's link service: a change in two repos |
| B3 | An authenticator on the account; the link carries the seed and the page shows codes | No inbox needed | Changes the account's security; the seed leaves the Mac |

Ranked priorities: 1 account safety (no forked session, no new secret copies); 2 the fewest new moving parts; 3 taps on the phone.

Decision: A1 and B1. B2 adds a cross-repo path for one fewer message. B3 copies a seed off the Mac.

## How it works

`autobrowse open <profile> [url]`:

1. Resolves the profile (`instagram@lana`) and its folder.
2. Refuses a profile with an exit (`EGRESS_SITES`): a plain window cannot use the exit's proxy login, so it would go out on the home line.
3. Refuses a profile another browser holds, and names the holder. A live session moves with ⌘⇧O.
4. Opens Chrome on the folder, at `url` or the site's home.

The open window holds the profile. A desk call meets `ProfileBusy` and waits; a scheduled post goes again on the next tick (`browser/profile-wait`). The desk takes a profile only from an idle explore session, never from this window. No reserve is needed.

`autobrowse creds link <login> --text`:

1. Mints the link as before and sends it to the paired phone (`phoneNotifier`). The terminal prints only "link sent to the phone".
2. For 10 min, reads the login's email inbox (by its route, WA-1572) for a code newer than the link. The site's name ranks mail from it first.
3. Texts the first code: "instagram code for itslanaleeds@gmail.com: 123456". None in 10 min: one text that says so.

The account's inbox must be readable: `autobrowse site setup gmail consent --account <address>` once, in a profile signed in as that address (lana: `google@lana`).

## Non-goals

- A hub button for `open`. The hub page has another session's unfinished edits; the button follows once they land.
- Live code on the link page (B2).

## Decision log

- 2026-12-04: William picked A, and the phone link if it works on the phone. A1 and B1 chosen as above.
- 2026-12-04: built (`autobrowse open`, `creds link --text`). lana's inbox is not readable yet: `google@lana` is signed out of Google, and the Google sign-in walk stalls on the email page with the address filled (2 tries, then stopped; WA-1576). Until it is signed in, `--text` sends the link and then says no code can follow.
