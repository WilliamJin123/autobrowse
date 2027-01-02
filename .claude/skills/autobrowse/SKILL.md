---
name: autobrowse
description: "Web research (read a page, search, Google's own results page, Perplexity), lead lists (Google Maps, LinkedIn people and companies), site API calls (post, read, OAuth setup), accounts, credentials and keys, and driving a signed-in browser or this Mac's desktop (map a page, sign up, do a chore, fix a flow). Use it for any task that touches a website, a browser, a signed-in account or a desktop app, even when autobrowse is not named: open a site, draft or post on X or LinkedIn, fill a form, click through a page, a headed session, a note on the panel. Use it instead of Playwright or manual steps."
allowed-tools: Bash(${CLAUDE_SKILL_DIR}/scripts/state.sh)
---

# autobrowse

Sites signed in through stored logins, official APIs behind one facade, and a
browser whose every act is journaled so it can compile into a workflow.
CLI: `autobrowse <cmd>` from any folder: the only way to run it, never pnpm. Command not found: link it once, `ln -s <repo>/bin/autobrowse ~/.local/bin/autobrowse`.

Right now:
!`${CLAUDE_SKILL_DIR}/scripts/state.sh`

## Pick the job, read its file first

| Job | Read |
|---|---|
| Read a page, search the web, Google's own page, ask Perplexity | [research.md](research.md) |
| Lead lists: Google Maps, LinkedIn people and companies | [leads.md](leads.md) |
| Post, read or set up a site's API (YouTube, LinkedIn, X, Gmail, …) | [site-apis.md](site-apis.md) |
| Drive a browser: map a page, do a chore (yourself; the `browser` subagent only for a side chore). Each command: `autobrowse cmd help [name]` | [explore.md](explore.md) |
| Turn runs into a walk or a workflow, fix a broken flow | [workflows.md](workflows.md) |
| Drive a desktop app (`os`) | [desktop.md](desktop.md) |
| Make an account, sign in, type a secret without seeing it | [signup.md](signup.md), then explore.md |
| Apply to jobs (Greenhouse, Ashby, Lever, Workday, iCIMS, Oracle) from a resume and facts | [job-apply.md](job-apply.md) |
| The terminal panel over a headed page, toggles, recording a run as video | [overlay.md](overlay.md) |
| Credentials, which account does what, keys and env, what William owes | [accounts.md](accounts.md) |

The files sit in `${CLAUDE_SKILL_DIR}/`. Read only the one the job needs; read it
again after a context summary. Every command: `README.md` (Run, Site APIs). Find anything it can do: `autobrowse list <words>` (`--json` pages with `next`); any command as JSON: `--help --json`.
Changing autobrowse's code: `map/CLAUDE.md`.

A long worker call you need later, not now: start it as a job, do other work, collect.
- Jobs run on durable's door on this Mac. Services: `sites` (site APIs), `do` (one verb, handler `run`), `browser` (compiled flows by name). Handlers of `sites`: `call` (`{site, method, path, input}`), `status`, `caps`, `keys`; all in `src/sites/service.ts`. `durable jobs pause autobrowse "why"` holds them all.
- `autobrowse job start sites call '{"site":"…","method":"GET","path":"/…","input":{}}' --by <your id> --why "…"` prints `{id}` at once. `--delay <s>` starts it later; `--key` makes a new job of the same call.
- `job wait <id...> --timeout <s>` prints each result as it lands, `{done:false}` at the timeout (the job runs on); exit 1 if one failed. `job peek <id>` never waits. `job list` shows the ledger (`~/.config/autobrowse/jobs.jsonl`).
- The same call twice is one job: `PreviouslyAccepted`, and `at` is when it first ran. A read (GET) is a new job each UTC day; for a fresh read on the same day, give a new `--key`. A write never runs again without a new `--key`. A write through a job is still a write: the same yes rules apply.

## Always

- Secrets never pass through you. Never type a password, TOTP or code:
  `place` types it. A key a site shows goes to the store by `keep`. Never
  echo a secret, put one in a URL or a message, or screenshot a revealed key.
- William's details are stored: profile `william` (`autobrowse profile list`)
  holds his name, birthday, gender, email, phone, address and tax id. A form asks
  for one: `place{secret:"profile.phone"}` (`.phoneLocal`, `.name`, `.birthday`,
  `.address1`, signup.md). Never ask William for them. A `--signup` session, or a
  `<site>.phone` secret, types its account's own `phone` instead.
- A site's fixed facts (a member number, a delivery postal code, a home
  store) are details on its credential: `autobrowse creds detail <site>` lists
  them, `place{secret:"<site>.<name>"}` types one on that site's pages.
- Sign in to a site: `{"cmd":"flow","name":"<site>-login"}` in explore (explore.md). Any
  stored login is placeable by name (`place{secret:"instagram.password"}`) on its site's own domain, no restart; `--login <site>` for a host that only contains the name.
- Money is William's call. A billing field, a button that spends, or an API
  route that `spends` waits for his yes at the payment gate. A no
  (`{"gate":"payment"}`, exit 1) ends the task: say what was refused. Never
  work around it.
- Posting, sending, following, connecting and messaging are public and
  final. Never without William's yes for that act.
- William's personal accounts: only when he asks. Wren's work runs on
  Wren's accounts, picked by the accounts policy.
- Never change or rotate a stored password. Never wipe a browser profile.
  Explore LinkedIn only as `linkedin@wren`: reads, under 20 page loads,
  stop on a 429. Never William's own LinkedIn in an explore session.
- Stop every explore session you start, as soon as it is done
  (`autobrowse stop achieved|failed "why"`). `autobrowse browsers`
  lists our browsers and sessions (owner, memory, idle, held); `doctor` warns.
- One sign-in try per site, then report. Repeated tries get accounts
  flagged (Google, X, Reddit).
- Verification texts (SMS codes, a Duo passcode) are free to send again.
  Ask William for none. LEARN's Duo is always a texted passcode. A sign-in
  your test makes fail on purpose (a wrong code) is fine.
- A captcha: do what the reply's `captcha.next` says. Each page gets 2
  solves (`open`'s own counts). Hand it to a person only when `next` says
  so: no tries left, or no model that sees.
- A wall you cannot pass (a code only William has): say what the step is
  and wait.
