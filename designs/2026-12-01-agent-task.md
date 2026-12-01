# AgentTask: one queued job that an agent does in a browser

2026-12-01. Status: draft for William. Builds on wren `designs/2026-12-01-subject-dead-letters.md` (the DLQ) and `designs/2026-11-30-shared-job-runtime.md` (host agent, pools). Nothing is built.

## Goal

Any namespace (careers, wren) queues a goal for the browser: "fill this form", "sign up and verify the mail", "did Rivian move my status?". One run does it under the same pool limits, film, pause and DLQ as every other job. The caller gets one result: done, failed or needs-you, with the output.

William, 12-01: "a task requires a browser and a claude session ... headed session instead of headless obviously diff chrome flags but can that be abstracted away". And: agent task before OA intake and prep.

Out of scope: taking an OA (an online assessment). OA work stops at intake, prep and scheduling.

## Target state

- A caller sends one run: `POST /<Ns>AgentTask/<site>/run/send`, header `wren-subject: <key>`, body the task below.
- The service is `locked`: runs with the same key (the site profile) go one at a time. Two tasks never fight over one Chrome profile.
- The host agent claims it in the `AgentTask` pool. Each run uses 1 Chrome.
- The child is `autobrowse task`. It reads the task on stdin and runs it through the desk's `do` verb: a site API or a compiled workflow when one exists, else the agent explores.
- The run joins the hub, so the film records it and William can watch it.
- A person step shows the hub toast. Nothing takes William's screen by itself.
- The run ends with one `wren:result {...}` line and an exit code the DLQ reads. With `reply`, the child also sends the result to the caller's service, with the same subject.

## The task

| Field | Type | Default | Meaning |
|---|---|---|---|
| `goal` | text | (required) | what to do, in words |
| `site` | text | (required; the key) | the site profile: its signed-in accounts and its Chrome profile |
| `url` | text | none | where the agent starts |
| `inputs` | map | `{}` | named values the goal may use (file paths, answers) |
| `budget` | `{min, steps}` | `{20, 40}` | the run stops at the first one reached |
| `tools` | `{os, signIn, codes, allowDomains}` | `{false, true, null, []}` | what the agent may use |
| `retry` | `once` or `safe` | `once` | `once`: after the agent's first act, no try runs again |
| `save` | bool | `false` | compile what the agent did into a workflow for next time |
| `humanWaitMin` | number | 30 | how long a person step holds the slot before the run ends as needs-you |
| `reply` | `{service, handler}` | none | where the result goes |

`site` is the profile. A task that needs no account names a throwaway site (`scratch`).

`save` is off by default. Each form is different, and a workflow saved from one form may be picked for another. A repeat chore ("check my Rivian status") sets it on.

## Exit codes and the once rule

| End | Exit | DLQ |
|---|---|---|
| done | 0 | resets the strikes |
| needs-you after `humanWaitMin` | 65 | final; the caller gets `needs-human` |
| a budget reached | 65 | final; the result names the budget |
| Chrome did not start, door away | 75 | glitch; back off, no strike |
| any other failure | 1 + `wren:fingerprint <text>` | a strike; 3 in a row → dead |

An exit code alone cannot hold `once`. A timeout, an OOM kill or a lost lease after the agent acted ends with no 65, and the DLQ retries it. So the act leaves a mark on disk first:

- The CLI runs the session inside `withCall("job:<JOB_RUN>")` (`browser/attempt.ts`).
- The agent calls `markSubmitted()` before its first act that changes the page (click, type, select, upload). Reads and scrolls do not count. The send journal writes the mark before the act runs.
- `JOB_ATTEMPT` > 1, `once`, and a mark on disk: the CLI exits 65 at once with "may have acted; ask a person". It opens no Chrome.

## Options weighed

### Where the run lives

Priorities, in order: (1) it cannot crash the Mac or take the screen; (2) the same DLQ, film, pause and pool counts as every job; (3) an act is never done twice; (4) the least new code.

| | A. A command job (`autobrowse task` under the host agent) | B. A durable call to the desk (`do_<owner>/run`) | C. A new runtime-native handler in the host agent |
|---|---|---|---|
| Pools, memory floor | yes, as every job | no: the desk has its own limit | yes |
| DLQ, pause, film | yes, by exit code and `JOB_*` | DLQ by the handler path; no film per run | yes, new code |
| Act done twice | no: the once mark above (new) | no: `withCall` and `maxRetryAttempts: 1` today | needs the same mark |
| A crash takes down | one child | the desk and every call in it | the host agent |
| New code | the CLI (~200 lines), one spec per namespace | almost none | a second run path in the agent |

Recommend A. B is cheaper and already guards the act. But its runs skip the pool counts that keep the Mac alive, and one bad page can stop the desk. C duplicates what A gets free. A costs one process start per run (~1 s) against a 2–20 min task.

### View: hidden or a window (William decides)

| | Hidden only (recommend) | A `view: window` option |
|---|---|---|
| Screen | never moves | the last proof: a headed Chrome took the front in 2–3 of 6 site steals (`designs/2026-11-25-headed-focus.md`) |
| Watch, take over | the hub viewer; ⌘⇧O opens a real window on his click | a real window from the start |
| Bot checks | headless reads as a bot more often; the Ashby flag is this kind of risk. Fix: the screen size mismatch below | a real window is the best disguise |

Recommend hidden only, with the hardening below first. His rule: "make sure it never alt tabs my screen". If a site still flags hidden runs after the fix, add `window` for that site only.

## Changes

autobrowse:
1. Hardening first: a headless screen is 800×600 while the window is 1280×800 at DPR 1. A site can read the mismatch. Fix before any form task.
2. `autobrowse task`: reads the task on stdin (zod), runs `doer.do()` headless with the hub joined, the once mark and the exit table. Prints `wren:result`.
3. `DoRequest` gains `budget`, `tools`, `save` and `humanWaitMin`. `StartRequest` gains `maxMin`, `os`, `signIn` and `codes` (today they are CLI flags only).
4. `tools.os: false` also stops the doer from picking a `tool` ability (it runs a shell command).
5. The agent calls `markSubmitted()` before a page-changing act.

wren:
1. The door's `pull.locked` list gains each `*AgentTask` service. Nothing sets that list today; the door start does.

Each namespace: one spec and one pool in `host-agent.json`:

```json
"CareersAgentTask": {
  "why": "one goal in a browser by an agent session (autobrowse task)",
  "argv": ["/opt/homebrew/bin/node", "node_modules/@william_jin/autobrowse/dist/app/cli.js", "task"],
  "timeoutMin": 90,
  "uses": { "chrome": 1 },
  "retry": { "maxAttempts": 9, "initialInterval": 60000, "deadAfter": 3 }
}
```

`timeoutMin` is the backstop; the task's own `budget.min` stops it first.

`uses` has no `claude`. The `claude` pool counts headless Claude Code processes. The agent's model is an API call: autobrowse `llmProvider` is `openai`, model `command-a-03-2025`. A slot held through a 30-minute person step then blocks no draft. If the provider becomes `claude-code`, the spec adds `claude: 1`.

## Open decisions for William

1. **View.** Hidden only (the screen never moves; a bit more bot risk) or a `view: window` option (best disguise; can take the front).
2. **Pool size.** 2 at once, or 1. Two tasks plus 3 applies need 5 Chromes; the budget is 4 while he works, 6 when idle. Recommend 2, held to 1 while he works (`idle.sizes`).
3. **The model.** Today `command-a-03-2025` through the OpenAI-shaped provider. He said "a claude session". Switching to Claude is one setting (`llmProvider anthropic`) and costs more per step.

## Tests

- A task that a compiled workflow does runs no agent (`via: workflow`).
- `once`: kill the child after the first act; the retry exits 65 and opens no Chrome.
- `once`: a Chrome start failure exits 75 and the retry runs.
- Two tasks on one site run one after the other.
- Each budget stops the run and names itself in the result.
- A person step with no answer in `humanWaitMin` ends as needs-you, exit 65.
- `reply` gets the result with the subject.
- Live proof: 2 tasks and 3 applies at once. No focus change (the focus probe), memory above the floor, both runs in the film.

## Decision log

- 2026-12-01: AgentTask before OA intake and prep (William).
- 2026-12-01: option A, a command job per namespace (pending William's read).
- 2026-12-01: `once` is the default and holds by a mark on disk, not by exit code (review).
- 2026-12-01: keyed by site and `locked`, so one profile has one run (review).
- 2026-12-01: no `claude` in `uses`; the agent's model is an API call (checked settings).
