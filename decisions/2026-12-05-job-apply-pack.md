---
title: "Job apply ships inside autobrowse as JavaScript; the person's data rides in a profile"
status: current
date: 2026-12-05
area: Workflows
replaces: []
replaced_by: []
covers: [src/job-apply/index.js, src/job-apply/answers.js, src/app/cli-apply.ts]
verified: 259e14c
sources: [designs/2026-12-05-job-apply-pack.md, WA-1587]
---
## Problem

The apply flows for Greenhouse, Ashby and Lever lived in the private careers repo, tied to its database, mail and one person's answers. A public post (12-05) tells readers to install autobrowse and apply with their own agent.

## Options

Where the code lives:
- A. A pack in autobrowse, exported as `./job-apply`, for careers to import: picked.
- B. careers made public: one person's data in its git history, and a runtime and database to strip out.
- C. A new public package: a second install and a third release line.

Code form:
- a. Move the proven JavaScript, with its tests, and turn on `allowJs`: picked. A send cannot be undone, so the proven code moves unchanged where it holds no personal data.
- b. A strict TypeScript port: about 3,000 lines rewritten.

## Choice

`src/job-apply/` (A, a): Greenhouse, Ashby, Lever, Workday, iCIMS and Oracle. `autobrowse apply <url>` runs it and keeps a ledger, so a posting that reached the submit click is not sent again without `--again`. Personal settings ride on the answer bank as `prefs`: place order, U.S. status, GPA. The status guard holds unless `profile.status` lists a U.S. status. The pack is exempt from the page-world lint rule: its `page.evaluate` code ran 640 applications, and a port to `pageCall` is its own task.

Not done: careers does not import the pack yet. It still runs its own `flows/`, so a fix to a form must go into both copies.

## When to switch

A flow needs typed seams (a mail reader, an account store) that JavaScript makes hard to keep right: port that file to TypeScript.
