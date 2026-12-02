---
title: An agent task is a queued command job run by a Claude Code session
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

Some browser work needs an agent's judgment for a whole task, queued like any job, watched and taken over by a person.

## Options

Option A, a command job, was picked; the other options are in the doc. The agent is a headed Claude Code session, not the API agent (owner, 12-01: "full control").

## Choice

A. One task is one `autobrowse task` command: a Claude Code session in tmux on an explore session with the live view. Pool size 1 (owner: "one at a time for now"). The session runs with `--permission-mode dontAsk` and only `Bash` and `Read`, since the owner's default mode would let `--allowedTools` limit nothing. The hub shows its terminal beside Chrome, through `@xterm/xterm` and `node-pty` over the live view's own server.

## When to switch

Not recorded. More than one task at a time would raise the pool size.
