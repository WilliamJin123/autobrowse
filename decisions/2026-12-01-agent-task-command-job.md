---
title: "Agent task: queued job running Claude Code in tmux"
status: current
date: 2026-12-01
area: Runtime and jobs
replaces: []
replaced_by: []
covers: [src/app/task.ts, src/app/cli-task.ts, src/browser/live-term.ts]
verified: b16131a
sources: [designs/2026-12-01-agent-task.md]
---
## Problem

Some browser work needs agent judgment for a whole task, queued like any job, watchable and take-over-able.

## Options

A, command job: picked. Others in the doc. Agent is a headed Claude Code session, not the API agent (owner 12-01: "full control").

## Choice

One task = one `autobrowse task` command: Claude Code in tmux on an explore session with live view. Pool size 1 (owner). `--permission-mode dontAsk` with only `Bash` and `Read`; the owner's default mode would make `--allowedTools` a no-op. Hub shows the terminal beside Chrome via `@xterm/xterm` + `node-pty` over the live view server.

## When to switch

Not recorded. Concurrency raises the pool size.
