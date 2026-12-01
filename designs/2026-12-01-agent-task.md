# AgentTask: one queued job that a Claude session does in a browser

2026-12-01. Status: draft for William. Builds on wren `designs/2026-12-01-subject-dead-letters.md` (the DLQ) and `designs/2026-11-30-shared-job-runtime.md` (host agent, pools). Nothing is built.

## Goal

Any namespace (careers, wren) queues a goal for the browser: "fill this form", "sign up and verify the mail", "did Rivian move my status?". One run does it under the same pool limits, film, pause and DLQ as every other job. The caller gets one result: done, failed or needs-you, with the output.

William, 12-01: "a task requires a browser and a claude session ... headed session instead of headless obviously diff chrome flags but can that be abstracted away". And: agent task before OA intake and prep.

Out of scope: taking an OA (an online assessment). OA work stops at intake, prep and scheduling.

## Target state

- A caller sends one run: `POST /<Ns>AgentTask/run/send`, header `wren-subject: <key>`, body the task below.
- The host agent claims it in the `AgentTask` pool (2 at once; each uses 1 Chrome and 1 Claude).
- The child is `autobrowse task`. It reads the task on stdin and runs it through the desk's `do` verb: a site API or a compiled workflow when one exists, else the agent explores and compiles it for next time.
- Chrome is always headless. The run joins the hub, so the film records it and William can watch it.
- A person step shows the hub toast. William takes over in the viewer, or opens a real window with ⌘⇧O. Nothing takes his screen by itself.
- The run ends with one `wren:result {...}` line and an exit code the DLQ reads. With `reply`, the child also sends the result to the caller's service, with the same subject.

## The task

| Field | Type | Default | Meaning |
|---|---|---|---|
| `goal` | text | (required) | what to do, in words |
| `site` | text | from the goal | the site profile: its signed-in accounts and its Chrome profile |
| `url` | text | none | where the agent starts |
| `inputs` | map | `{}` | named values the goal may use (file paths, answers) |
| `budget` | `{min, steps, usd}` | `{20, 40, 1.00}` | the run stops at the first one reached |
| `tools` | `{os, signIn, codes, allowDomains}` | `{false, true, null, []}` | what the agent may use (`autobrowse agent` flags) |
| `retry` | `safe` or `once` | `safe` | `once`: after the agent's first act, every failure is final (exit 65) |
| `humanWaitMin` | number | 30 | how long a person step holds the slot before the run ends as needs-you |
| `reply` | `{service, handler}` | none | where the result goes |

No `view` field. A window option was asked for. It is left out: a headed Chrome took the front in 2–3 of 6 cases in the last proof (`designs/2026-11-25-headed-focus.md`), and William's rule is "make sure it never alt tabs my screen". The viewer's ⌘⇧O opens a real window when the person asks for it.

## Exit codes (the DLQ's rules)

| End | Exit | DLQ |
|---|---|---|
| done | 0 | resets the strikes |
| needs-you after `humanWaitMin` | 65 | final; the caller gets `needs-human` |
| budget reached | 65 | final; the result says which budget |
| `retry: once` and the agent acted | 65 | final |
| Chrome did not start, profile locked, door away | 75 | glitch; back off, no strike |
| any other failure | 1 + `wren:fingerprint <text>` | a strike; 3 in a row → dead |

## Options weighed: where the run lives

Priorities, in order: (1) it cannot crash the Mac or take the screen; (2) the same DLQ, film, pause and pool counts as every job; (3) the least new code; (4) durability.

| | A. A command job (`autobrowse task` under the host agent) | B. A durable call to the desk (`do_<owner>/run`) | C. A new runtime-native handler in the host agent |
|---|---|---|---|
| Pools, memory floor | yes, as every job | no: the desk has its own limit and no Claude count | yes |
| DLQ, pause, film | yes, by exit code and `JOB_*` | DLQ through the handler path; no film per run | yes, new code |
| A crash takes down | one child | the desk and every call in it | the host agent |
| New code | the CLI (~200 lines), one spec per namespace | almost none | a second run path in the agent |
| Durable | lease + attempt fence | Restate journal | lease |

Recommend A. B is the cheapest, but its runs skip the pool counts that keep the Mac alive, and one bad page can stop the desk. C duplicates what A gets free. A's cost is one process start per run (~1 s), small next to a 2–20 min task.

## Changes

autobrowse:
1. `autobrowse task`: reads the task on stdin (zod), runs `doer.do()` headless with the hub joined, and maps the outcome to the exit table. Prints `wren:result`.
2. `DoRequest` gains `budget`, `tools` and `humanWaitMin`; `StartRequest` gains `maxUsd` and `maxMin`. The session stops at the first one reached.
3. Hardening first: headless screen is 800×600 while the window is 1280×800 at DPR 1. A site can read that mismatch. Fix before any form task.

wren runtime: none. The DLQ build adds the header and the exit rules.

Each namespace: one spec in its jobs file and one pool in `host-agent.json`:

```json
"CareersAgentTask": {
  "why": "one goal in a browser by a Claude session (autobrowse task)",
  "argv": ["/opt/homebrew/bin/node", "node_modules/.bin/autobrowse", "task"],
  "timeoutMin": 90,
  "uses": { "chrome": 1, "claude": 1 },
  "retry": { "maxAttempts": 9, "initialInterval": 60000, "deadAfter": 3 }
}
```

`timeoutMin` is the backstop; the task's own `budget.min` stops it first.

## Open decisions for William

1. **Pool size.** 2 at once, or 1. Two agent runs plus 3 applies need 5 Chromes; the budget is 4 while he works, 6 when idle. Recommend 2, held to 1 while he works (`idle.sizes`).
2. **Default spend cap.** $1.00 a run. The live proof measures the real cost of a 40-step run; the cap moves to about 2× that.

## Tests

- A task that a compiled workflow does runs no agent (`via: workflow`).
- `retry: once`: a failure after the first act exits 65; a Chrome start failure exits 75.
- Each budget stops the run and names itself in the result.
- A person step with no answer in `humanWaitMin` ends as needs-you, exit 65.
- `reply` gets the result with the subject.
- Live proof: 2 tasks and 3 applies at once. No focus change (the focus probe), memory above the floor, both runs in the film.

## Decision log

- 2026-12-01: AgentTask before OA intake and prep (William).
- 2026-12-01: no `view` option; headless with the viewer and ⌘⇧O (focus rule).
- 2026-12-01: option A, a command job per namespace (pending William's read).
