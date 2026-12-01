# AgentTask: one queued job that an agent does in a browser

2026-12-01. Status: draft for William, after a goldfish review. Builds on wren `designs/2026-12-01-subject-dead-letters.md` (the DLQ: strikes per service and subject, exit 65 known, 75 glitch), wren `designs/2026-11-30-shared-job-runtime.md` (host agent, pools) and `designs/2026-11-25-live-view.md` (headless Chrome, the viewer app, the toast, ⌘⇧O). Nothing is built.

## Goal

Careers queues a goal for the browser: "fill this form", "sign up and verify the mail", "did Rivian move my status?". One run does it under the same pool limits, film, pause and DLQ as every other job. The caller gets one result: done, failed or needs-you, with the output.

William, 12-01: "a task requires a browser and a claude session ... headed session instead of headless obviously diff chrome flags but can that be abstracted away". And: agent task before OA intake and prep.

## Non-goals

- Taking an OA (an online assessment). OA work stops at intake, prep and scheduling.
- Other namespaces in v1. wren gets it later: an `agent-task` command under `CommandRun` (already pulled and locked), or a mac grant edit. One wrong pull name makes the host agent loop on "register refused" (wren `packages/runtime/src/host/agent.ts`).
- Routing to a site API or a compiled workflow. A caller that knows one calls it direct. The task is the agent only: the `do` picker can choose another form's workflow (`src/do/doer.ts:248-283`) and compiles every success (`:208-215`).
- A real window as a task option. The live view already decides this (`designs/2026-11-25-live-view.md`): a headed Chrome took the front in 3–4 of 6 site steals in the last proof (`designs/2026-11-25-headed-focus.md`, decision log).

## Target state

- Careers sends `POST /CareersAgentTask/<site>/run` with an idempotency key and header `wren-subject: <task id>`. The body is the task below.
- The path key is the site profile. `CareersAgentTask` is in the door's `LOCKED` list, so two tasks on one profile go one at a time.
- The subject is the task, not the site. Strikes and the dead hold hit one task, never a whole site.
- The host agent claims it in pool `CareersAgentTask`. Each run uses 1 Chrome and no `claude` slot: the agent's model is an API call (`llmProvider openai`, `llmModel command-a-03-2025`, `~/.config/autobrowse/settings.json:20-21`).
- The child is `autobrowse task`: it reads the task on stdin and calls `runAgent` (`src/app/cli-record.ts:1141`), the same path as `autobrowse agent`.
- Chrome is headless with the live view, as `explore --live`. The film records it; William watches it in the hub.
- A person step shows the toast. William answers in the viewer and presses Resume. The agent waits up to `humanWaitMin`, then the run ends as needs-you.
- The run prints `wren:result {...}` last and exits. The host agent puts that line into the finish value. The caller reads it at the door's `/output` (wren `packages/runtime/src/pg/door.ts:6-7`).

## The task

| Field | Type | Default | Meaning |
|---|---|---|---|
| `id` | text | (required) | the caller's task id; also the `wren-subject` |
| `goal` | text | (required) | what to do, in words |
| `url` | text | none | where the agent starts |
| `inputs` | map | `{}` | named values the goal may use (file paths, answers) |
| `budget` | `{min, steps}` | `min: 20, steps: 40` | the agent stops at the first one reached; a person wait does not count |
| `tools` | object | `os: false, signIn: true, codes: null, allowDomains: []` | `autobrowse agent` flags; `codes` is an inbox address or null |
| `retry` | `once` or `safe` | `once` | `once`: a later try that finds the start mark ends as needs-you. `safe`: always retried (reads, status checks) |
| `humanWaitMin` | minutes | 15 | how long a person step holds the slot |

The site comes from the path key only. A task with no account uses `scratch-<id>`, a throwaway profile, so tasks share no cookies.

zod refuses `budget.min + humanWaitMin > timeoutMin − 5`.

## Results and exits

| End | Exit | `wren:result.status` | DLQ |
|---|---|---|---|
| done | 0 | `done` | resets the strikes |
| needs-you, no answer in `humanWaitMin` | 0 | `needs-human` | none |
| a budget reached | 0 | `budget` (names which) | none |
| `once`, a retry finds the start mark | 0 | `needs-human` ("may have acted; check it") | none |
| Chrome did not start, profile busy (`ProfileBusy`, `src/browser/browsers.ts:349`) | 75 + `wren:retry-after 120` | none | glitch, no strike |
| any other failure | 1 + `wren:fingerprint <text>` | none | a strike; 3 in a row → dead |

Known ends exit 0, so the caller gets the status and output. An exit 65 would become a terminal error cut to 500 characters.

## The once rule

An exit code cannot hold `once`: a timeout, an OOM kill or a lost lease ends with no code. So the child writes a start mark:

- One mark per run: `<state>/task-marks`, key `JOB_RUN`, through `writeCallFile` and `fileDoneActs` (`src/browser/attempt.ts:169-200`).
- The child writes it after Chrome opens and before the agent's first step. A per-act mark buys nothing: nearly every run acts by step 2.
- At start: `JOB_ATTEMPT` > 1, `retry: once` and a mark → it ends as needs-you and opens no Chrome.
- So `deadAfter` counts only failures before the mark.

## Options weighed: where the run lives

Priorities, in order: (1) it cannot crash the Mac or take the screen; (2) the same DLQ, film, pause and pool counts as every job; (3) an act is never done twice; (4) the least new code.

| | A. A command job (`autobrowse task` under the host agent) | B. A durable call to the desk (`do_<owner>/run`) | C. A new handler in the host agent |
|---|---|---|---|
| Pools, memory floor | yes, as every job | no: the desk runs its own calls (Q: its limit) | yes |
| DLQ, pause, film | yes, by exit code and `JOB_*` | DLQ by the handler path; no film per run | yes, new code |
| Act done twice | no: the start mark | no: `withCall` and `maxRetryAttempts: 1` (`src/do/service.ts`) | needs the same mark |
| A crash takes down | one child | the desk and every call in it | the host agent |
| New code | a stdin wrapper on `runAgent`, a spec, a pool | almost none, but routes through `do` | a second run path in the agent |

Recommend A. B is cheaper and guards the act, but its runs skip the pool counts that keep the Mac alive, one bad page can stop the desk, and it routes through `do`. C duplicates what A gets free.

## Changes

autobrowse:
1. `autobrowse task`: zod on stdin, the start mark, `runAgent` with the live view, the exit table, `wren:result` last.
2. `runAgent`'s `onHuman`: with the live view, wait on `ex.resumed()` up to `humanWaitMin` (today it returns false when not headed, `src/app/cli-record.ts:1198`).
3. `runAgent` gains `maxMin`.
4. `ProfileBusy` → exit 75.

wren:
1. `LOCKED` gains `CareersAgentTask` (`apps/worker/src/rt.ts:96`).
2. The host agent puts the last `wren:result` line into the finish value, for every exit.

careers:
1. Pool in wren `deploy/mac/host-agent.json`: `{ "service": "CareersAgentTask", "size": 2, "root": "../../../careers", "specs": "jobs.json", "uses": { "chrome": 1 } }`.
2. Spec in `jobs.json`:

```json
"CareersAgentTask": {
  "why": "one goal in a browser by an agent session (autobrowse task)",
  "argv": ["/opt/homebrew/bin/node", "node_modules/@william_jin/autobrowse/dist/app/cli.js", "task"],
  "timeoutMin": 60,
  "uses": { "chrome": 1 },
  "retry": { "maxAttempts": 9, "initialInterval": 60000, "deadAfter": 3 }
}
```

## Order

1. autobrowse: build, test, publish.
2. careers: bump the pin (today 0.8.26). Without the `task` command each run exits 1 and strikes.
3. wren: `LOCKED` and the result parse; deploy; restart the host agent.
4. The pool, then the spec.

## Risks

- A person step holds a Chrome slot for up to 15 min. Pool 2 while idle, 1 while William works (`idle.sizes`).
- `once` ends any crash after the start as needs-you, also a run that sent nothing. William checks it by hand.
- LLM cost per run is not measured yet. The live proof measures it.

## Open decisions for William

1. **Pool size.** 2 when idle, 1 while he works (recommend), or 1 always. Two tasks and 3 applies need 5 Chromes; the budget is 4 while he works, 6 when idle.
2. **The model.** Today `command-a-03-2025` (cheaper). He said "a claude session". Claude is one setting (`llmProvider anthropic`) and costs more per step. Recommend: measure both on the live proof, then choose.

## Tests

- `once`: kill the child after the mark; the retry ends needs-you and opens no Chrome.
- `safe`: the same kill; the retry runs.
- A Chrome start failure and `ProfileBusy` exit 75; no strike.
- Two tasks on one site run one after the other.
- Each budget stops the run and names itself.
- Person step: Resume in the viewer goes on; no answer in `humanWaitMin` ends needs-you. (Q: does the viewer's Resume reach `ex.resumed()`? `src/browser/live-view.ts:393`, `src/explore/server.ts:532`.)
- The caller reads `wren:result` at `/output`.
- Live proof, idle mode: 2 tasks and 3 applies. No focus change, memory above the floor, both runs in the film, cost per run logged.

## Decision log

- 2026-12-01: AgentTask before OA intake and prep (William).
- 2026-12-01: option A, a command job (pending William's read).
- 2026-12-01: goldfish review: 36 findings, 21 applied, 7 rejected (reader: pool sizes, model source, focus proof and `idle.sizes` are right in the code; compile gate moot), 8 merged; open: pool size, model. Applied: agent-only (no `do`); no `reply` (the door's `/output`); known ends exit 0 with a status; subject = task, key = site, `LOCKED`; start mark on disk; careers only in v1; dropped the headless-screen hardening (`src/browser/fingerprint.ts:178` already sets 1512×982 at DPR 2) and the View decision (the live view decides it); Order, Non-goals, Risks.
