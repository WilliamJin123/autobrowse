# AgentTask: one queued job that a Claude session does in a browser

2026-12-01. Status: draft for William, after a goldfish review. Builds on wren `designs/2026-12-01-subject-dead-letters.md` (the DLQ: strikes per service and subject, exit 65 known, 75 glitch), wren `designs/2026-11-30-shared-job-runtime.md` (host agent, pools) and `designs/2026-11-25-live-view.md` (headless Chrome, the viewer app, the toast, ⌘⇧O). Nothing is built.

## Goal

Careers queues a goal for the browser: "fill this form", "sign up and verify the mail", "did Rivian move my status?". One run does it under the same pool limits, film, pause and DLQ as every other job. The caller gets one result: done, failed or needs-you, with the output.

William, 12-01: "a task requires a browser and a claude session ... headed session instead of headless obviously diff chrome flags but can that be abstracted away". And: agent task before OA intake and prep.

## Non-goals

- Taking an OA (an online assessment). OA work stops at intake, prep and scheduling.
- Other namespaces in v1. wren gets it later: an `agent-task` command under `CommandRun` (already pulled and locked), or a mac grant edit. One wrong pull name makes the host agent loop on "register refused" (wren `packages/runtime/src/host/agent.ts`).
- The API agent (`llmProvider`, `runAgent`). William, 12-01: "absolutely not. Model should be a headed claude session for now so i have full control over these tasks".
- Routing to a site API or a compiled workflow. A caller that knows one calls it direct. The task is the agent only: the `do` picker can choose another form's workflow (`src/do/doer.ts:248-283`) and compiles every success (`:208-215`).
- A real window as a task option. The live view already decides this (`designs/2026-11-25-live-view.md`): a headed Chrome took the front in 3–4 of 6 site steals in the last proof (`designs/2026-11-25-headed-focus.md`, decision log).

## Target state

- Careers sends `POST /CareersAgentTask/<site>/run` with an idempotency key and header `wren-subject: <task id>`. The body is the task below.
- The path key is the site profile. `CareersAgentTask` is in the door's `LOCKED` list, so two tasks on one profile go one at a time.
- The subject is the task, not the site. Strikes and the dead hold hit one task, never a whole site.
- The host agent claims it in pool `CareersAgentTask`, size 1 (William, 12-01: "one at a time for now"). A run uses 1 Chrome and 1 `claude` slot.
- The child is `autobrowse task`. It opens an explore session on the site: Chrome headless with the live view, as `explore --live`.
- It starts Claude Code (`claude`, interactive, William's own login) in tmux session `task-<id>`. Its prompt holds the goal, the inputs and the explore port. Claude drives Chrome with `autobrowse cmd`, as the explore skill does.
- The hub shows the Claude terminal next to the Chrome view. William reads every step and can type into it at any time: stop, steer, answer.
- "Open in Ghostty" attaches the same tmux session in a Ghostty window, opened behind his front app.
- Claude ends the task with `autobrowse cmd finish {status, output}`. `status` is `done`, `failed` or `needs-human`.
- A person step: Claude runs `autobrowse cmd human "<reason>"`. The toast shows. William answers in the terminal or the viewer.
- The child prints `wren:result {...}` last and exits. The host agent puts that line into the finish value. The caller reads it at the door's `/output` (wren `packages/runtime/src/pg/door.ts:6-7`).

## The Claude session

| Part | Choice | Why |
|---|---|---|
| Process | `tmux new-session -d -s task-<id> -x 200 -y 50 claude ...` | survives a hub restart; any viewer can attach; `kill-session` stops it whole |
| Tools | `--allowedTools "Bash(autobrowse cmd:*)" Read` and a task settings file; no Edit, no Write, no other Bash | it drives the browser only |
| Model | Claude Code's default; William can `/model` in the terminal | his control |
| Prompt | the goal, the inputs, the start URL, the explore port, the finish and human commands, the budget | one file `<state>/tasks/<id>/prompt.md` |
| Budget | the child's timer: at `budget.min` it types a stop note into the session, 2 min later it ends it | Claude Code has no step cap of its own |
| End | `autobrowse cmd finish` writes `<state>/tasks/<id>/result.json`; the child sees it, ends tmux and Chrome | one source of truth for the result |
| tmux missing | the child exits 1 with fingerprint `tmux missing` | `brew install tmux` once (not on this Mac today) |

## The terminal in the hub

- **Bridge.** The task child runs `tmux attach -t task-<id>` in a pty (`node-pty`, the pty that VS Code uses). It sends bytes to the hub over the run's existing hub link and takes keys back. A second attach (Ghostty) shares the same session.
- **Render.** `@xterm/xterm` in `assets/live-view/hub.html` (the terminal VS Code and most web IDEs use). Vendored into the bundle, as the hub's other pages are.
- **Focus layout.** The terminal docks on the right of the Chrome pane: 40% of the width, at least 420 px. A drag on the divider resizes it. ⌘J hides or shows it.
- **Split and Grid.** Each pane shows a 2-line strip under the Chrome view: Claude's last line. A click opens the full terminal as a right drawer over that pane.
- **Keys.** While the terminal has focus, every key goes to Claude, except the hub keys (⌘\\, ⌃⌘1–3, ⌘⌥ arrows, ⌘J).
- **Demo.** The film records the Chrome pane and the terminal side by side.

The hub UI goes through the `ui-design` skill when it is built: a shot per state, light and dark.

## The task

| Field | Type | Default | Meaning |
|---|---|---|---|
| `id` | text | (required) | the caller's task id; also the `wren-subject` |
| `goal` | text | (required) | what to do, in words |
| `url` | text | none | where the agent starts |
| `inputs` | map | `{}` | named values the goal may use (file paths, answers) |
| `budget` | `{min}` | `min: 30` | wall clock; a person wait does not count |
| `tools` | object | `signIn: true, codes: null, allowDomains: []` | explore session flags; `codes` is an inbox address or null |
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
- The child writes it after Chrome opens and before Claude starts. A per-act mark buys nothing: nearly every run acts in its first minute.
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
| New code | the task CLI (Chrome, tmux, Claude, the result), a spec, a pool | almost none, but routes through `do` | a second run path in the agent |

Recommend A. B is cheaper and guards the act, but its runs skip the pool counts that keep the Mac alive, one bad page can stop the desk, and it routes through `do`. C duplicates what A gets free.

## Changes

autobrowse:
1. `autobrowse task`: zod on stdin, the start mark, the explore session with the live view, the tmux session with Claude, the budget timer, the result file, the exit table, `wren:result` last.
2. `autobrowse cmd finish {status, output}` and `autobrowse cmd human "<reason>"` (the toast and the hub's Needs you row).
3. The hub terminal: the pty bridge on the run's hub link (`node-pty`), `@xterm/xterm` in `hub.html`, the Focus dock, the Split and Grid strip, ⌘J, "Open in Ghostty".
4. `ProfileBusy` → exit 75.

wren:
1. `LOCKED` gains `CareersAgentTask` (`apps/worker/src/rt.ts:96`).
2. The host agent puts the last `wren:result` line into the finish value, for every exit.

careers:
1. Pool in wren `deploy/mac/host-agent.json`: `{ "service": "CareersAgentTask", "size": 1, "root": "../../../careers", "specs": "jobs.json", "uses": { "chrome": 1, "claude": 1 } }`.
2. Spec in `jobs.json`:

```json
"CareersAgentTask": {
  "why": "one goal in a browser, done by a Claude Code session in tmux (autobrowse task)",
  "argv": ["/opt/homebrew/bin/node", "node_modules/@william_jin/autobrowse/dist/app/cli.js", "task"],
  "timeoutMin": 60,
  "uses": { "chrome": 1, "claude": 1 },
  "retry": { "maxAttempts": 9, "initialInterval": 60000, "deadAfter": 3 }
}
```

Mac: `brew install tmux`.

## Order

1. autobrowse: the task CLI and the two `cmd` verbs; build, test on a dry task (no hub terminal yet; attach from Ghostty).
2. autobrowse: the hub terminal; ui-design proof; publish.
3. careers: bump the pin (today 0.8.26). Without the `task` command each run exits 1 and strikes.
4. wren: `LOCKED` and the result parse; deploy; restart the host agent.
5. The pool, then the spec.

## Risks

- A task holds the one `claude` slot of two for up to 60 min, so drafts run one at a time meanwhile.
- `once` ends any crash after the start as needs-you, also a run that sent nothing. William checks it by hand.
- An interactive Claude Code session asks for a permission it lacks and waits. The allow-list must cover every `autobrowse cmd` verb; the budget timer ends a stuck run.
- Usage counts against William's Claude plan.

## Open decisions for William

None. Pool size 1 and a Claude Code session in tmux are decided.

## Tests

- `once`: kill the child after the mark; the retry ends needs-you and opens no Chrome.
- `safe`: the same kill; the retry runs.
- A Chrome start failure and `ProfileBusy` exit 75; no strike.
- Two tasks on one site run one after the other.
- The budget timer: the stop note, then the end; the result says `budget`.
- `finish` and `human`: the result file, the toast, the Needs you row.
- Person step: an answer in the terminal goes on; no answer in `humanWaitMin` ends needs-you.
- The hub terminal: type in it, ⌘J, Split strip, Ghostty attach at the same time; no focus change.
- The caller reads `wren:result` at `/output`.
- Live proof, idle mode: 1 task and 3 applies. No focus change, memory above the floor, the film shows Chrome and the terminal.

## Decision log

- 2026-12-01: AgentTask before OA intake and prep (William).
- 2026-12-01: option A, a command job (pending William's read).
- 2026-12-01: goldfish review: 36 findings, 21 applied, 7 rejected (reader: pool sizes, model source, focus proof and `idle.sizes` are right in the code; compile gate moot), 8 merged. Applied: no `do` routing; no `reply` (the door's `/output`); known ends exit 0 with a status; subject = task, key = site, `LOCKED`; start mark on disk; careers only in v1; dropped the headless-screen hardening (`src/browser/fingerprint.ts:178` already sets 1512×982 at DPR 2) and the View decision (the live view decides it); Order, Non-goals, Risks.
- 2026-12-01: pool size 1 (William: "one at a time for now").
- 2026-12-01: the agent is a Claude Code session, not the API agent (William: "headed claude session ... full control"). It runs in tmux; the hub shows it as a terminal docked right of Chrome; Ghostty attaches the same session (William: "tmux, and maybe even attach it to autobrowse and / or ghostty").
- 2026-12-01: terminal parts: `@xterm/xterm` and `node-pty` (both MIT, maintained, VS Code uses them), not a homemade terminal.
