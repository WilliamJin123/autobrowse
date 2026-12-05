# Job apply in autobrowse (WA-1587)

2026-12-05. Status: decided, building.

## Goal

A stranger with a coding agent installs autobrowse and applies to jobs with their own resume and facts. The X post of 12-05 (status 2129081349331976465) tells people to do this. careers runs on the same published code, with no fork.

Target state:

```
npm i -g @william_jin/autobrowse && npx autobrowse skills install
autobrowse apply <posting url> --profile me.json --answers answers.json --resume cv.pdf [--dry-run]
  → {status: "applied" | "dry-run" | "needs-you", site, filled[], open[], screenshot}
```

The agent writes `me.json` and `answers.json` from the person's facts doc. When `open` lists a question, the agent adds a row to `answers.json` and runs the command again. When the agent cannot answer the question, it asks the person.

## Non-goals

- The careers queue, Sheet, Postgres, mail jobs, scan and intake. Those stay private.
- Claude drafts in code. The person's agent writes the answers.
- A flow per company page. A site with no flow goes through `autobrowse explore` (computer use).

## Where the code lives (William 12-05: "publish the flows")

| | A. Pack in autobrowse | B. careers made public | C. New public repo |
|---|---|---|---|
| Install | the one the post names | a second repo, plus a wren runtime and Postgres to strip | a second package |
| careers | imports `@william_jin/autobrowse/job-apply` | is the public code | imports the new package |
| Risk | low | William's data in 300+ commits of history | a third release line |

Picked: A.

## Code form

The flows move as JavaScript, byte for byte where they hold no personal data, into `src/job-apply/` with `allowJs`: tsc copies them to `dist/job-apply/` with generated types, export `./job-apply`.

- A strict TypeScript port would rewrite about 3,000 lines of proven code that sends applications, and a send cannot be undone. Moving the code unchanged, with its tests, is the lower risk.
- The careers `node --test` files move with the code and run in `pnpm test` as vitest files: only the import line changes.

## Seams: what careers had built in, now a parameter

| In careers | In the pack |
|---|---|
| `readProfile()` (sealed file) | `profile` object passed in (`me.json` for a stranger, `readProfile()` in careers) |
| `SECRET:<name>` in an answer | kept: the value comes from `profile[name]` |
| `CITIES`: William's place order | `profile.places` (a list of patterns), default: none |
| GPA 3.5 in form.mjs | `profile.gpa` |
| status guard: "never claim US citizenship or PR" | never claim a status that `profile.status` does not hold. `profile.status` lists the true ones (`us_citizen`, `us_permanent_resident`, `canada_citizen`, ...). careers passes William's. |
| Ashby submit log under `~/.local/share/internships` | `input.log` path, off by default |
| `EMAIL` constant (Workday, iCIMS, Oracle) | `profile.email` |
| `mailLink`, `pinCode` from careers Gmail | `input.mail`: a function that waits for a code or link. Default: the run stops with needs-you and the code's sender |
| DB site states (`cachedStates`) | stay in careers. The pack's registry has every site live. |
| `task.mjs`, `workday-task.mjs` (portal tasks) | stay in careers |

## Releases

1. Greenhouse, Ashby and Lever: no account, no mail. `answers`, `dom`, `form`, `greenhouse`, the registry, `autobrowse apply`, a starter bank, the skill page, the README section.
2. Workday, iCIMS and Oracle: account sign-up and email codes through `input.mail`.
3. careers imports the pack and deletes its copies, one site at a time, with a dry run each. Coordinated with the session that runs careers (WA-1467). Never while Apply jobs run.

## Starter bank

`src/job-apply/starter.js` (`autobrowse apply --init`): the generic patterns from careers' seed rows (name, email, phone, links, school, degree, dates, work authorization, sponsorship, EEO declines, consent). Answers come from `SECRET:` profile fields or stay empty, so the field shows in `open`. No William value ships.

## Guards that ship

- Submit at most once: a run that saw the submit click never clicks again.
- The status guard above.
- `--dry-run` fills and stops before submit. The `judge(page)` hook is called there.
- `applied` only after the site shows success.
- A required field with no answer stops the run before submit, with the field in `open`.

## Proof

- Every careers test that covers the moved code passes in autobrowse.
- The npm tarball has no William data. A grep of `npm pack` output for his name, email addresses, phone, school id and Sheet ids must find nothing.
- Clean install: an empty HOME with no Keychain, credvault or careers state, the published tarball, a fresh Claude Code session with only the installed skill, a non-William resume and facts file. Dry run on one live posting per site. No real submit from the fake person.
- careers: a dry run per site on the pack code before its live switch (release 3).

## Decision log

- 2026-12-05: Option A, chosen after William said "publish the flows", because the live post's CTA is "Install autobrowse".
- 2026-12-05: the code moves as JavaScript, not TypeScript, because it is proven code that sends.
