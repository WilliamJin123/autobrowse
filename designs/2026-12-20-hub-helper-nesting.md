# Hub: nest helper browsers under their job's run

## Problem
A job's agent opens a second browser for a side step (outlook@uw to read a 2FA code for taleo@massanf). The hub sidebar shows it as its own top-level live run, so one job reads as two runs.

## Goal
One job = one sidebar row. A helper shows as a child line under the run that opened it, only while the job has more than one live browser. A job with one browser looks exactly as today.

## Data
- Each hub row carries `r.job.ref` (the `JOB_REF` env, `src/browser/live-hub.ts:59-70`). A helper started inside the job inherits the env, so it carries the same ref. Verify this live: `autobrowse browsers` tags both pid 18156 (taleo) and 25191 (outlook) with `CareersAgentTask/inv_5z5k…`. If a helper row lacks the ref in the hub feed, fix that at the source (pass the job through), not with a guess in the UI.
- Parent: the oldest live row (`since`) of the ref. The others are children.

## Look (`assets/live-view/hub.html`, `fillRow` and the sidebar list)
- Child line under the parent row: small site icon or letter, site name (`outlook@uw`), its step text (for example "Reading the code"), live dot. Indent per William's flat-list notes: the child's text starts on the parent's text edge; no extra indent levels, no side stripe, no borders. Reuse the tab-popup child pattern in the same row (`tabOrder`, `fillTabs`) where it fits.
- The child line opens that helper's pane on click, as a row does today.
- No speed control or pause on the child line; those stay on the parent.
- Child appears and leaves with motion (height plus fade, the hub's existing ease). When it closes, the parent's step briefly shows "code read from outlook@uw" (or "outlook@uw done").
- Counts: the sidebar's live-run count and "Every live run in the grid" count jobs, not browsers. The grid still shows a helper pane when it is live.

## Edge cases (William accepted)
- No `job.ref` (opened by hand): stays top-level.
- Parent ended while the child is live: the child moves to the top level with the word "leftover" in its step.
- Two helpers: two child lines, oldest first.

## Proof
Follow the `ui-design` skill steps 4 and 5: harness states in `test/fixtures/hub-feeds.mjs` for one-browser job, job plus one helper, job plus two helpers, orphaned helper, no-ref browser; shots at 390 and 1280, light and dark; proof file. Then `peers check`.

## Non-goals
No change to how helpers launch or to `autobrowse browsers` output.

## Decision log
- 2026-12-20: options A nest under parent, B hide helpers behind a badge, C separate rows tagged "for X". William: A, child only when the job has more than one browser; edge cases accepted.

## Build (2026-12-20)
- `nestRows` in `hub.html`: rows grouped by `job.ref`. Parent = the oldest live row. A helper is remembered once it nests (`kidOf`). If its parent ends, it is a leftover, never a new parent. A later run on the same ref (a retry) is a new parent.
- Child lines are `fillKids`, the tab-line pattern: fade in, fade out, rows below slide (FLIP, the hub's ease). Click opens the helper's pane, or asks it to watch when it is lazy.
- Leftover rows show their own site and page icon. The job's name and logo stay with the job.
- The done line reads "Done: outlook@uw": the word first, because the step column is narrow. It shows for 4 s (`KID_DONE_MS`).
- A helper that needs you: its line wraps in the accent color. A helper not watched: its step says "Not watched", because the line has no Watch button.
- Compact and rail rows hide child lines, the same as tab lines.
- Source check: `JOB_REF` and `AUTOBROWSE_JOB` reach the task agent's shell (12-20: pid 18272 in the taleo task's tmux pane). A helper opened from that shell, or from the task process, gets the same `job` from `hubJobOf`. No source change.

| State | Shows | Next | Motion |
|---|---|---|---|
| one browser | the row as before | helper | none |
| job + helper | child line under the parent; count 1 | two, done, orphan | line fades in 120 ms, rows below slide 240 ms |
| job + two helpers | two lines, oldest first | helper | same |
| helper closed | parent step "Done: <site>" 4 s | one browser | line fades out 100 ms, rows slide 200 ms; step text swaps 60 ms |
| parent ended | helper is a top-level row, "Leftover · <step>" | helper ends | parent dims and leaves; new row fades in |
| no ref | its own top-level row | none | none |
