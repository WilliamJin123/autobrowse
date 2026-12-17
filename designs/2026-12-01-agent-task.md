# AgentTask: one queued job that a Claude session does in a browser

2026-12-01. Status: draft for William, after a goldfish review. Builds on wren `designs/2026-12-01-subject-dead-letters.md` (the DLQ: strikes per service and subject, exit 65 known, 75 glitch), wren `designs/2026-11-30-shared-job-runtime.md` (host agent, pools) and `designs/2026-11-25-live-view.md` (headless Chrome, the viewer app, the toast, ⌘⇧O). Steps 1-2 built in autobrowse (decision log); steps 3-5 are careers' and wren's.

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
- The path key is the site profile. `CareersAgentTask` is in the door's `LOCKED` list, so two tasks on one profile go one at a time. The claim does not carry the key today: wren must pass it as `JOB_KEY` (Changes, wren 3). Until then the child takes `--site`, else `scratch-<id>`.
- The subject is the task, not the site. Strikes and the dead hold hit one task, never a whole site.
- The host agent claims it in pool `CareersAgentTask`, size 1 (William, 12-01: "one at a time for now"). A run uses 1 Chrome and 1 `claude` slot.
- The child is `autobrowse task`. It opens an explore session on the site: Chrome headless with the live view, as `explore --live`.
- It starts Claude Code (`claude`, interactive, William's own login) in tmux session `task-<id>`. Its prompt holds the goal, the inputs and the explore port. Claude drives Chrome with `autobrowse cmd`, as the explore skill does.
- The hub shows the Claude terminal next to the Chrome view. William reads every step and can type into it at any time: stop, steer, answer.
- "Open in Ghostty" attaches the same tmux session in a Ghostty window, opened behind his front app.
- Claude ends the task with `autobrowse cmd finish {status, output}`. `status` is `done`, `failed` or `needs-human`.
- A person step: Claude runs `autobrowse cmd human "<reason>"`: the explore command `human`. The toast shows. William answers in the terminal or as a viewer note (Claude polls `waitNote`). The ask holds till Claude's next command other than `waitNote`; the budget clock stops meanwhile.
- The child prints `wren:result {...}` last and exits. The host agent puts that line into the finish value. The caller reads it at the door's `/output` (wren `packages/runtime/src/pg/door.ts:6-7`).

## The Claude session

| Part | Choice | Why |
|---|---|---|
| Process | `tmux new-session -d -s task-<id> -x 200 -y 50 claude ...` | survives a hub restart; any viewer can attach; `kill-session` stops it whole |
| Tools | `--permission-mode dontAsk --tools Bash,Read --allowedTools "Bash(autobrowse cmd:*),Read" --strict-mcp-config`; no Edit, no Write, no other Bash, no MCP | it drives the browser only; William's default mode is `bypassPermissions`, so the mode is set here; `dontAsk` refuses at once, never waits |
| Model | Claude Code's default; William can `/model` in the terminal | his control |
| Prompt | the goal, the inputs, the start URL, the explore port, the finish and human commands, the budget; it points at the explore skill for the commands | one file `<artifactsDir>/tasks/<id>/prompt.md` |
| cwd | `<artifactsDir>/tasks`, one folder for every task | Claude Code's folder trust prompt (default No) shows once there; the child picks Yes |
| `autobrowse` | a shim first on the session's PATH runs the child's own CLI; `AUTOBROWSE_TASK_PORT` names the session | the careers install, not the checkout on PATH; Claude's own session id owns no explore session |
| Budget | the child's timer: at `budget.min` of work it sends Escape and a stop note, 2 min later it ends the session. A `finish` in those 2 min wins. The whole run ends at `timeoutMin − 3` (`budget: timeoutMin`) | Claude Code has no step cap of its own; Escape stops a turn and shuts a dialog first |
| End | `autobrowse cmd finish` writes `<artifactsDir>/tasks/<id>/result.json` with `JOB_RUN`; the child sees it, ends tmux and Chrome. A retry of the same run that finds it ends with it, unless it is `failed` (12-17: a retry of a failed run works again) | one source of truth for the result |
| tmux missing | the child exits 1 with fingerprint `tmux missing` | tmux 3.8 is on this Mac (`/opt/homebrew/bin/tmux`) |

## The terminal in the hub

- **Bridge.** The live view's own server (`src/browser/live-term.ts`, on `src/browser/live-view.ts`) takes a `/term` WebSocket, with the viewer's secret, Host and Origin checks. Each open panel gets its own `tmux -u attach -t =task-<id>` in a pty (`node-pty`, the pty that VS Code uses). Bytes go out as binary frames; keys, size, scroll and copy come back as JSON. A second attach (Ghostty) shares the same session.
- **Render.** `@xterm/xterm` and `@xterm/addon-fit` in `assets/live-view/viewer.html`: the page in each hub pane. DOM renderer: the WebGL addon was measured in WebKit on 2026-12-04 and was not faster. The server serves both files from `node_modules`, and loads them only when the session has a terminal.
- **Focus layout.** The terminal docks on the right of the Chrome view: 40% of the width, at least 420 px. A drag on the divider resizes it. ⌘J hides or shows it. The hub tells each pane `main`: the Focus main pane, a maximized pane, or a single pane. Only a `main` pane 900 px or wider docks. A main pane has no nav bar, so with its dock hidden it shows the strip; a click on the strip brings the dock back (2026-12-03).
- **Split and Grid.** Each pane shows a 2-line strip under the Chrome view: Claude's last lines, from `tmux capture-pane` each second on the server (no pty for a strip). Since 2026-12-04 (WA-1552) the capture goes over one read-only `tmux -C` client per watched session, not a fork each second ([card](../decisions/2026-12-04-terminal-bridge.md)). A click or ⌘J opens the full terminal as a right drawer over that pane. A Focus pane under 900 px wide does the same.
- **Keys.** While the terminal has focus, every key goes to Claude, except the hub keys (⌘\\, ⌃⌘1–3, ⌘⌥ arrows, ⌘⇧↩, ⌘⇧T, ⌘⇧P) and ⌘J. ⌘C with a selection copies it.
- **Scroll.** The wheel scrolls tmux's history (copy mode), never Claude's input history. The next key leaves copy mode first.
- **Size.** Only a panel on screen sends its size. A hidden panel closes its pty, so it never shrinks the window that Ghostty also shows.
- **Connect stages.** The pty starts only at the first size. The server tells the panel each stage (`at`: tmux, attach) and logs one line each (`autobrowse live: terminal <name>: panel open | size | attach started | first bytes | attach exited`). Until the first byte, the panel tries its size again every 250 ms. After 10 s it names the stalled stage (files, socket, size, tmux, attach) and shows Retry. Why: the HPE task (2026-12-03) showed "Connecting" with no end and no trace. Not reproduced with real tmux, node-pty and xterm, in Chromium and WebKit, standalone and in an iframe.
- **Look.** The panel stays dark in both looks: Claude Code's default theme is dark. tmux's status line is off for the task session.
- **Demo.** The film records the Chrome pane and the terminal side by side.

Precedent: PT-22, Cursor's agent panel to the right of the work.

### States: the terminal panel

| State | What shows | Enters on | Next states | Motion out |
|---|---|---|---|---|
| No terminal | the viewer as today; no nav button, no strip | a session with no task; a watched run (read-only) | connecting | instant: nothing to leave |
| Connecting | dock or drawer frame, header, "Connecting" in the body | the server's `term` message; the panel opens | live, failed | the cover fades out, 150 ms |
| Live | Claude's screen; header: Claude, `task-<id>`, Open in Ghostty, Hide | the first bytes | hidden, ended, failed, scrolled | instant |
| Scrolled | tmux history with its line count, top right | a wheel up | live (a key or a wheel to the bottom) | instant: tmux draws it |
| Hidden (Focus) | no dock; the nav button off | ⌘J, Hide, the nav button | connecting | instant: a width change animated would resize Chrome's page each frame (MO-4) |
| Strip (Split, Grid, under 900 px) | 2 lines under the stream: a dot, "Claude", the last lines | the pane becomes bare or narrow | drawer, no terminal | instant: text changes about once a second (MV-1) |
| Drawer | the panel over the right of the pane, a scrim on the rest | a click on the strip; ⌘J | strip (⌘J, the scrim, Hide) | slides in from the right, 200 ms out-expo; out 160 ms |
| Dragging | the divider in the ring color; the panel follows the pointer | a press on the divider | live | instant: follows the pointer |
| Failed | "The terminal could not open" and the reason, with Open in Ghostty | node-pty missing; tmux refused | connecting (Retry) | fades, 150 ms |
| Ended | "Claude ended" on a dimmed screen; Open in Ghostty disabled | the pty exits; the tmux session is gone | no terminal | fades in, 150 ms |
| Ghostty asked | the button reads "Opened in Ghostty" for 2 s | a click on Open in Ghostty | live | text cross-fade, 120 ms |

Controls (SV-5): the nav button, Hide and Open in Ghostty use the viewer's `.nb` states (hover fill, focus ring, disabled at .35). The divider: hover and drag show the ring color. The strip: hover fill, focus ring.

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

`id` is `[A-Za-z0-9_-]{1,64}`: a folder and a tmux name. `goal` at most 4,000 characters, `inputs` 20,000 characters of JSON, `budget.min` 1–240, `humanWaitMin` 1–120. Unknown fields are refused.

The site comes from the path key only. A task with no account uses `scratch-<id>`, a throwaway profile, so tasks share no cookies.

zod refuses `budget.min + humanWaitMin > timeoutMin − 5`. The host does not tell the child its `timeoutMin`: the spec's argv passes `--timeout-min` (fallback env `TASK_TIMEOUT_MIN`, else 60).

## Results and exits

| End | Exit | `wren:result.status` | DLQ |
|---|---|---|---|
| done | 0 | `done` | resets the strikes |
| Claude's finish `failed` | 0 | `failed` (with `why`) | none |
| needs-you, no answer in `humanWaitMin` | 0 | `needs-human` | none |
| a budget reached | 0 | `budget`, `budget: budget.min` or `timeoutMin` | none |
| `once`, a retry finds the start mark | 0 | `needs-human` ("may have acted; check it") | none |
| Chrome did not start, profile busy (`ProfileBusy`, `src/browser/browsers.ts:349`), memory critical | 75 + `wren:retry-after 120` | none | glitch, no strike |
| Claude or tmux ended with no finish; Chrome gone mid-run | 1 + `wren:fingerprint claude ended without finish` / `chrome closed mid-task` | none | a strike |
| any other failure | 1 + `wren:fingerprint <text>` | none | a strike; 3 in a row → dead |

Known ends exit 0, so the caller gets the status and output. An exit 65 would become a terminal error cut to 500 characters. The host keeps the last 4,000 characters of output, so `finish` refuses an `output` over 3,000 characters of JSON.

## The once rule

An exit code cannot hold `once`: a timeout, an OOM kill or a lost lease ends with no code. So the child writes a start mark:

- One mark per run: `<artifactsDir>/task-marks`, key `JOB_RUN`, through `writeCallFile` and `fileDoneActs` (`src/browser/attempt.ts:169-200`).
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
3. The hub terminal: the pty bridge on the live view's socket (`node-pty`), `@xterm/xterm` in `viewer.html`, the Focus dock, the Split and Grid strip, ⌘J, "Open in Ghostty".
4. `ProfileBusy` → exit 75.

wren:
1. `LOCKED` gains `CareersAgentTask` (`apps/worker/src/rt.ts:96`).
2. The host agent puts the last `wren:result` line into the finish value, for every exit.
3. The claim returns the row's key (`packages/runtime/src/pg/pull.ts`) and the host agent passes it as `JOB_KEY`.

careers:
1. Pool in wren `deploy/mac/host-agent.json`: `{ "service": "CareersAgentTask", "size": 1, "root": "../../../careers", "specs": "jobs.json", "uses": { "chrome": 1, "claude": 1 } }`.
2. Spec in `jobs.json`:

```json
"CareersAgentTask": {
  "why": "one goal in a browser, done by a Claude Code session in tmux (autobrowse task)",
  "argv": ["/opt/homebrew/bin/node", "node_modules/@william_jin/autobrowse/dist/app/cli.js", "task", "--timeout-min", "60"],
  "timeoutMin": 60,
  "uses": { "chrome": 1, "claude": 1 },
  "retry": { "maxAttempts": 9, "initialInterval": 60000, "deadAfter": 3 }
}
```

Mac: tmux 3.8 is installed.

## Order

1. autobrowse: the task CLI and the two `cmd` verbs; build, test on a dry task (no hub terminal yet; attach from Ghostty).
2. autobrowse: the hub terminal; ui-design proof; publish.
3. careers: bump the pin (today 0.8.26). Without the `task` command each run exits 1 and strikes.
4. wren: `LOCKED` and the result parse; deploy; restart the host agent.
5. The pool, then the spec.

## Risks

- A task holds the one `claude` slot of two for up to 60 min, so drafts run one at a time meanwhile.
- `once` ends any crash after the start as needs-you, also a run that sent nothing. William checks it by hand.
- An interactive Claude Code session asks for a permission it lacks and waits. Solved with `dontAsk`: a tool outside the list is refused at once.
- A Claude Code notice dialog (a one-time announcement) can catch typed keys. The stop note sends Escape first.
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
- 2026-12-01: build step 1 (autobrowse). What the doc had wrong, and the fix:
  - The claim returns no key and the env has no `JOB_KEY`: the child cannot learn the site. Fix: `JOB_KEY`, else `--site`, else `scratch-<id>`; a mismatch exits 1. wren change 3 added.
  - The host does not pass `timeoutMin`: `--timeout-min` in the spec's argv (env `TASK_TIMEOUT_MIN`, else 60).
  - `<state>` is no setting: `artifactsDir`, where `done-acts` already lives.
  - William's `defaultMode` is `bypassPermissions`, so `--allowedTools` alone limits nothing. `--permission-mode dontAsk`, `--tools Bash,Read`, `--strict-mcp-config`. Proved with `claude -p`: `ls /tmp` refused, `autobrowse cmd` ran.
  - A new cwd shows Claude Code's trust prompt, default No. One cwd for all tasks; the child picks Yes on the pane. No edit to `~/.claude.json`.
  - A nested Claude Code refuses to start under `CLAUDECODE`; the run script unsets every `CLAUDE*` name but `CLAUDE_CONFIG_DIR`.
  - The exit table had no row for Claude's `failed`, a session that ends with no finish, or Chrome gone mid-run. Added: 0 with `failed`; 1 with a fingerprint.
  - A finish in the 2-min grace wins over `budget`: it carries the output.
  - `cmd human` is an explore command (`human`), so the toast and the Needs you row come from the session's live view. The ask ends at the driver's next command other than `waitNote`.
  - tmux 3.8 is on this Mac.
  - The CLI loads autobrowse's env file, which holds an Anthropic API key; Claude Code then asks "use this API key?" and waits. The run script unsets every `ANTHROPIC_*` name, so William's login runs the task.
  - Smoke, 2026-12-01: site `scratch-smoke`, example.com, "read the page title and finish with it": `done`, output `{"title":"Example Domain"}`, exit 0, in about 40 s. A retry of the first run (`JOB_ATTEMPT=2`, mark on disk) ended `needs-human` and opened no Chrome. After each: no tmux session, no browser, no explore token.
- 2026-12-01: build step 2 (the hub terminal). What the doc had wrong, and the fix:
  - The bridge rides the live view's own server (`/term` upgrade, same secret, Host and Origin checks), not the hub link: the hub only frames each viewer, and the viewer already owns the session's socket.
  - The terminal renders in `viewer.html`, not `hub.html`: each hub pane is a viewer. `hub.html` only forwards ⌘J to the current pane.
  - xterm sends the wheel as ↑↓ to Claude's input. The wheel now drives tmux copy mode (`copy-mode -e`, `scroll-up`); the next key, or closing the panel, leaves it.
  - The Split strip reads `tmux capture-pane` once a second, only while a viewer looks: no pty per strip.
  - `node-pty` is an optionalDependency. Its prebuilt `spawn-helper` ships with no exec bit ("posix_spawnp failed"); `loadPty` sets it on first use. With no node-pty, the panel shows the reason and Open in Ghostty still works.
  - A watched run (read-only) gets no terminal: `/term` answers 403 and `/x/*` 404.
  - Ended: Open in Ghostty is disabled (no session to attach).
  - A gone session: the server checks `has-session` before attach, so tmux's "can't find session" never lands on the panel.
  - Fresh-eye review: 11 findings. Fixed: the tmux error under the Ended cover, the blue dot on Failed, the black row band (xterm.css paints its viewport #000), Retry on missing files. Kept: 44 px touch targets and a chevron in place of ⌘J (the hub is a desktop app; 390 is a narrow pane, not a phone), the 1 px ring-colored divider while dragging (a splitter, not a side stripe), one Hide icon in dock and drawer (one action), the strip in the viewer's look, Connecting as one word (under a second).
  - Proof: headless Chromium shots per state at 390 and 1280, light and dark, on a real live view and a real Claude Code session; a WebKit pass typed into Claude, toggled ⌘J and copied a selection to the app's clipboard. Not proven: that Ghostty opens behind the front app (`open -g`); the test never launches it. The film (Demo) is not built.
