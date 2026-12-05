# Apply to jobs

`autobrowse apply` fills and sends one application on Greenhouse, Ashby, Lever, Workday, iCIMS or Oracle, from a profile and an answer bank. It sends each posting once. Another site answers `no-flow`: use explore.md.

## Set up

0. Once per machine: `autobrowse browsers update-chrome` (Chrome for Testing).
1. `autobrowse apply --init <dir>` writes `profile.json` and `answers.json`.
2. Fill `profile.json` from the person's resume and facts only. Leave unknown fields empty.
   - `school`: the full official name. A short name can match another school.
   - `status`: U.S. statuses the person holds (`us_citizen`, `us_permanent_resident`), else empty. Without one, no citizen or green card question gets a Yes.
   - `places`: place patterns, best first. `region`: `us`, `canada` or `remote`.
3. `answers.json`: the first rule whose `pattern` (regex) matches decides. Answers: `SECRET:<field>` (profile value; missing = open), `A | B` (try in order), `/regex/` (option), `ALL:/regex/` (checkboxes), `us:Yes` (by region), `FILE:<name>` (upload), `REQ:` (required only), `approved: "no"` (always the person's).

## Each posting

1. `autobrowse apply <url> --resume cv.pdf --dry-run --screenshot form.png`, then read the JSON line:
   - `dry-run`: check the screenshot.
   - `needs-you` with `open`: add a rule per question at the top of `answers.json` from the facts, or ask the person. Run again.
   - `needs-you`, no `open`: the note says what stopped it.
   - `already-sent`: sent before. `--again` only on the person's word.
2. Send: the same command without `--dry-run`.

Rules: a "why this company" rule per company, with the company name in its pattern. Never state authorization, citizenship or sponsorship beyond the facts. Workday, iCIMS and Oracle make an account with the profile email and the password in `~/.config/autobrowse/job-apply/ats-password`. An emailed code or link: the run prints `write it to <file>` and waits 10 minutes; run it in the background and write it there. For a code it also prints the `autobrowse accounts code` command that reads it from a mailbox autobrowse knows.
