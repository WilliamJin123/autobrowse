---
title: "Agent task: queued job running Claude Code in tmux"
status: current
date: 2026-12-01
area: Runtime and jobs
replaces: []
replaced_by: []
covers: [src/app/task.ts, src/app/cli-task.ts, src/browser/live-term.ts]
verified: 259e14c7
sources: [designs/2026-12-01-agent-task.md]
---
## Problem

Some browser work needs agent judgment for a whole task, queued like any job, watchable and take-over-able.

## Options

- A, command job under the host agent: picked. Pool counts, DLQ and film come by exit code; a crash takes one child.
- B, durable call to the worker (`do_<owner>/run`): skips the pool counts that keep the Mac alive; one bad page stops the worker.
- C, new handler in the host agent: a second run path for what A gets free.

## Choice

One task = one `autobrowse task` command: Claude Code (owner 12-01: "full control") in tmux on an explore session with live view. `--permission-mode bypassPermissions` by default, with only the `Bash` and `Read` tools. The design doc says `dontAsk`; asked again on 2026-12-31, the owner said no: it stays `bypassPermissions`. Exits feed durable's DLQ: 75 = glitch, no strike; 1 + `job:fingerprint` = a strike; known ends exit 0 with `job:result`. Pool size 1 is durable's host-agent pool, not the worker's claim slots. Hub terminal: `@xterm/xterm` + `node-pty` over the live view server.

## When to switch

Not recorded. Concurrency raises the pool size.
