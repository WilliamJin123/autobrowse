# Accounts, credentials, keys

Names only, ever: every command here prints names, states and dates, never a value.

## Which account does what

```sh
autobrowse accounts [--json]               # each address: profile, purposes, login, mail sources
autobrowse accounts list --for <purpose>   # one purpose or group (pays, default, signup, sends, …)
autobrowse accounts add <address…> --for <purpose> [--profile google@wren] [--at microsoft]
autobrowse accounts add <address> --token-blocked "<why>"  # no token can be made (a school tenant)
autobrowse accounts add <address> --mail outlook-web:<profile>,forward:<inbox>  # its mail sources, raced
autobrowse accounts code <address> --since <iso> --match <company>  # wait for its emailed code; a miss names each source
autobrowse accounts link <address> --since <iso> --match <company> --host <host>  # wait for its verify link
autobrowse accounts mail <address> --since <iso>  # its mail as JSON, with sources
autobrowse accounts push                   # the policy to the box
```

Consents, signups and a site's `via` provider read this policy. A site made
through a provider (`creds via <site> google`) signs in as that provider account.
A site with only an emailed code (Cap) is
`creds via <site> email --account <address> --url <login page>`.

A failed sign-in holds the account ("no sign-in till …"). Fixed our bug: `autobrowse login <name> --past-hold` tries once past the hold, logged. Never in a loop. An account that pushes to a phone (google@wren) gets a push each try.

## Credentials (sealed store)

```sh
autobrowse creds list [platform]           # stored sites; reads SSM in prod: not in a loop
autobrowse creds copy <site> [account]     # one field on the clipboard for 5 minutes; never printed
autobrowse creds link <site[:account]>... [--keys A,B] [--open] [--ttl 24h]  # one-time link (one reveal): logins and env keys; --open = no sign-in, only when William asks for one to send out; Wren's accounts only unless he names one; one per ask
autobrowse creds link <site[:account]> --text  # the link to William's phone; one login: its emailed code follows by text (10 min)
autobrowse open <profile> [url]            # William's own window on the account's profile (instagram@lana); worker calls wait while open
autobrowse creds paste <site>@<label>      # William's `email password [key]` from the clipboard
autobrowse creds push <site> | --all       # to SSM, so the box signs in too; `pull` the other way
autobrowse creds history <site>            # versions kept; `restore <site> <version>`
autobrowse mfa totp <site>              # reads the seed, stores it, confirms
```

Never `creds rotate` or `creds password`: those change a password, and that is
William's alone.

## Keys and env (the env store: `.env` locally, SSM in prod)

```sh
autobrowse env ls                          # names, when each changed, when it lapses
autobrowse env set <NAME> --clipboard      # William copies the value; it never passes through you
autobrowse env expires <NAME> <when>
autobrowse env history <NAME>              # each version the store holds: date, length, a mark; never the value
autobrowse env restore <NAME> <version>    # an earlier version back, in the store and the env file
```

**No replace without a yes.** Two phases, everywhere a stored value could be replaced or removed (`env set|push|pull|rm`, `creds key add`, `site setup`, explore `keep`, a minting flow). Phase one writes nothing and asks: what is held (name, place, length, date; never the value), "Is that intended?", then the yes line and the no line. Phase two is the yes line: the same command with `--confirm` (explore: `"confirm":true`; a flow or workflow: `"replace": true`). Default is no: keep both, the new value under another name or vault label that says what it is for. Run the yes line only when William said yes to that question in this conversation, or this session made the held value. `env rm` keeps the last value under `removed/` in the store.

**Many keys per vendor.** The vault holds a list of keys for each vendor, one label each: `autobrowse creds key add cloudflare@pages --env CLOUDFLARE_PAGES_TOKEN --clipboard`. `--env` names the env names that key fills; one name, one key. With no `--purpose`, the key fills only those names: it is not in the vendor's rotation (`<VENDOR>_API_KEY`, `_1..n`), so scoped tokens are never a pool. Add `--purpose default` for a key that is both. `creds key ls --vendor <vendor>` lists labels, ids and env names, never a value. A name a vault key fills is not set by hand: `creds key rotate <address>` gives it a new value.

A wrong value under an existing name: `env history`, then `env restore`. The store keeps 100 versions.

`env get` puts a value on William's clipboard. Never `--print`.
Never open `.env` for values; never source it in a shell.

## What only William can give

```sh
autobrowse needs                           # open rows, each with its check and command
autobrowse needs do <id>                   # runs the row's ingestion (clipboard creds, a consent, a setup step)
autobrowse needs done <id> --note "…"      # a decision or a by-hand step is done
```

Keep `NEEDS-WILLIAM.md` (repo root) in step when a row is added or cleared.

## Other agents' access and cards

- `autobrowse access grant <name>` — a key for another agent. It prints once, so William runs it. `list`, `revoke`.
- `autobrowse wallet list` — brand, kind, last 4 of each card. Numbers never print.

## Microsoft (Excel, OneDrive), tried 2026-12-22

To test workbooks in Excel for the web. No account works for this yet.

- `microsoft` (william@wrenautomation.com): by hand in explore, "Send code" then `place code` signs in. `microsoft-login` does not know that page. After it, Microsoft demands new recovery details with no skip; adding them is William's call.
- `microsoft@excel` and `microsoft@sheets`: passwords stored for sign-ups that did not finish. **No such accounts exist.** Microsoft refuses a "+" address, and the outlook.com sign-up ends in a press-and-hold robot check.
