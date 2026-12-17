# Task resume: a retry picks up where the last run stopped (12-10)

William 12-10: "leverage the autobrowse durable core + the browser log, restart by replaying the journal steps … get to a state with the right cookies, right page, etc. and then give the agent a compacted view of where it left off and get it to continue, just so retries in autobrowse live, and the queue in general are better." And: "this code should live in autobrowse (we're essentially upgrading the replay system)."

## Measured (careers, 1,487 agent runs to 12-10)

- 494 done, 478 needs-human, 505 failed, 10 budget.
- Failed: 304 closed postings, 154 sign-in, 43 other, 4 broke mid-form (a frozen tab, a server error).
- So a crash resume saves little. The cost is the continuation: a run stops at step 31 for William, he answers, and the next run (new rev, new task id) redoes steps 1-30. 12-10 alone requeued about 100 rows that way.

## Today

- Each task's explore session writes `<taskDir>/journal.jsonl`: every act as it lands, with its hints. A session given the same file starts with those acts and knows the page it ended on (`resumedFrom`).
- But careers names the task `p-<posting>-<rev>`, and every requeue bumps rev. So each retry gets a new task dir and an empty journal.
- `cli-task.ts` always opens `t.url` first. The prompt says nothing of earlier acts.
- Cookies already survive: the Chrome profile is per site, on disk.
- Act ids (`"id":"submit-1"`) dedupe a resend inside one session only: the map is in memory (server.ts `sent`).
- `retry: "once"` marks a run started when Chrome opens. A later attempt of the same run is needs-human. Coarse: it stops any retry, not only one after a submit.
- The send journal (`sites/send-journal.ts`) already does the one-time act right for site routes: `start`, `submitted` on disk before the act, the verdict last. Started and never submitted: did not send. Submitted, no verdict: verify read.
- Walks replay journaled acts with no model, each act checked against the page it was done on (`lookAt`).

## Target

1. The caller names a resume key that outlives rev (careers: the posting key). The task keeps one journal per key.
2. A retry reopens the profile at the journal's last page. If that page matches the journal's last snapshot, no replay. Else replay from the last page change with the walk player. Stop at the first act that does not match.
3. The agent gets a compacted view: the page it is on, what is filled, the last acts, the last run's stop why, and the answer that unblocked it.
4. One-time acts go through the send journal. A retry that finds a submit started with no verdict runs the verify step, never the act.

## Decisions

### R1. The resume key

| | How | For | Against |
|---|---|---|---|
| **A. `resume` key on the task (pick)** | Task input gains `resume: string`. The journal lives at `<root>/resume/<key>/journal.jsonl`, not in the task dir. | Any caller gets resume; the task id stays per run. | One more field. |
| B. Careers drops rev from the id | Same dir across revs. | No autobrowse change. | The id also fences results by run; reusing it mixes runs. |

### R2. Rebuild the page

| | How | For | Against |
|---|---|---|---|
| **A. Last page, then replay from the last page change (pick)** | Open the last URL. Match: go. No match: replay the acts after the last navigation with the walk player, checked per act. | Few acts replayed; most portals keep drafts. | Two paths to test. |
| B. Replay from step 1 | All acts again. | One path. | Slow; more acts to diverge on; repeats saves. |
| C. Last URL only | No replay. | Simplest. | A form with no saved draft starts empty. |

Replay classes per act: safe (open, fill, type, select, read) and repeatable (a click that saves a step, "Next") replay. Once (submit, send, pay) never replays (R3).

### R3. One-time acts

| | How | For | Against |
|---|---|---|---|
| **A. The send journal for explore acts (pick)** | An act with `"once": true` and an id writes `start`, then `submitted` on disk before the click, then the verdict. Its home: the resume dir. | Already built and tested for site routes. File-based, survives any crash. | The explore server learns a second journal. |
| B. `once` in `@william_jin/durable` | The package's store holds it. | One primitive for every system. | Duplicates the send journal. The explore server would write to the queue's store. Reverses my 12-10 pick: the send journal already is this. |
| C. Careers database | As `markSubmitting`. | Exists. | Wrong layer; every caller copies it. |

How an act becomes once: the agent marks it (`"once": true`); the task prompt says every submit, send or payment carries it. A click whose target reads submit, send, pay or place order without the mark is refused with a hint. The start mark (`retry: "once"`) then retires: the send journal says exactly what may have gone out.

### R4. The hand-off

A short block in the task prompt, built from the journal: the page now, the fields filled (secrets as their names), the last 10 acts, the earlier stop's why, and the input's note. A fresh Claude session, not `--resume` of the old transcript: the old one carries the failed reasoning and costs more.

## The durable core

No change. The queue retries the job; the job runs the task with the same resume key; the task resumes. The durable package stays the queue.

## Steps

1. `resume` key on the task schema; the journal moves to the resume dir when set. Tests.
2. Open at the last page; match against the last snapshot; replay from the last navigation with the walk player; stop at the first mismatch. Tests on a fixture journal.
3. `"once"` acts through the send journal; the verify step on a retry; the unmarked-submit refusal. Tests.
4. The hand-off block in the prompt. Test the render.
5. Careers: pass `resume: <posting key>`; drop the stop-note re-explanations the block now carries.
6. Gates: `peers check` in each repo.

## Decision log

- 2026-12-10: William agreed the design: replay plus a compacted view, code in autobrowse. R1-R4 picked as above.
- 2026-12-10, built: R2 changed in the build. The walk player is out. It finds a screen by its landmarks (labels, buttons), which look the same with the fields empty or filled, so it cannot tell a lost draft. It also builds a teach-mode spec and plan fields that a restore does not need. In its place: open the last page, then fill again each field filled since the screen last changed (a navigation, a click, a key), with the last value per field, through the session's own `fill`, `place` and `select`. A refill sets a value, so a rerun is harmless. Clicks never replay; the hand-off lists them. Stop at the first field that fails. Cost: fields filled before the last "Next" on a one-URL form come back only if the site kept the draft.
- 2026-12-10, built: the memory dir is `<artifacts>/task-resume/<key>` (a task id may be `resume`). The once journal sits in it (`sends/`), on for `retry: "once"`. A done task clears its journal and stops; its once records stay 30 days. The start mark (MARK_ACT) is gone.
- 2026-12-10, William: task dirs are kept for good (about 40 KB a run, 2 GB a year). careers compile-flow and portals read old journals; they are the analytics trace. Only resume dirs go after 30 days idle.
- Gap: a submit by `press Enter`, `code` or `eval` skips the click check. The prompt's once rule covers it.
- 2026-12-17: the gap above cost 3 runs. SmartRecruiters keeps no draft: a retry opened on `/screening` had no page-one data, and Submit sent nothing. `NO_DRAFT` in `task-resume.ts` names such forms; they reopen on page one with nothing refilled, and the hand-off says fill it all.
