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
| `EMAIL`, the ATS password file, the accounts files, `readProfile()`, `resume.txt` (Workday, iCIMS, Oracle) | `input.applicant` (`src/job-apply/applicant.js`): `{email, password, profile, resumeText, accounts, mail}`. careers builds it in `flows/applicant.mjs`; `autobrowse apply` builds it from `~/.config/autobrowse/job-apply/` (a minted `ats-password`, 0600; `accounts.json`) |
| `mailLink`, `pinCode` from careers Gmail | `applicant.mail.link` / `.code`. careers: its Gmail reader. `autobrowse apply`: prints `write it to <file>` and waits 10 minutes for the agent to write the link or code |
| "Co-op term ended" (iCIMS reason for leaving) | `profile.leave_reason` |
| Oracle's US-only skip | only without U.S. status (`prefs.usStatus`) |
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
- Workday, iCIMS and Oracle are proven only through careers' dry-check with William's applicant: a made-up person would leave accounts on employers' tenants and never get the mail.

## Decision log

- 2026-12-05: Option A, chosen after William said "publish the flows", because the live post's CTA is "Install autobrowse".
- 2026-12-05: the code moves as JavaScript, not TypeScript, because it is proven code that sends.
- 2026-12-05: release 1 (51a60b6): dry runs as a made-up applicant pass on Greenhouse (Figma, 17 fields), Ashby (Linear) and Lever (Palantir). Found and fixed: the location picker knew only Canadian codes (now every state and province), and the source pattern missed "how you heard".
- 2026-12-05: four style lint rules (assignment in expression, forEach return, comma operator, shadowed name) are off for src/job-apply: proven code, moved unchanged.
- 2026-12-05: release 2: Workday, iCIMS and Oracle, with the applicant through `input.applicant`. careers' dry-check ran each pack flow with William's bank. Workday passed 3 of 3 (after the judge allowed Workday's email field save, careers 41f8654). Oracle passed 1; its 2 fails (Dell résumé not attached, Vertiv PIN page) fail the same way in careers' own flow. iCIMS cannot pass the judge: its profile post makes the candidate account, and the tripwire blocks it by design.
- 2026-12-05: the clean install of 0.8.83 (empty HOME, made-up applicant) filled Greenhouse and Lever; Ashby asked for 6 new essay answers, as designed. Found: the README named `playwright install`, but the runner needs `autobrowse browsers update-chrome` (fixed in both docs). The starter's status rule took any "permanent resident" as U.S. status, so a U.S. citizen said Yes to "Singapore permanent resident" (fixed: U.S. or "lawful" only, with a test).
