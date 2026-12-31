---
title: "Hash chain: every ledger row carries the hash of the row before it"
covers: [src/runs/log.ts, src/app/cli-auth.ts]
verified: 259e14c7
---
## In one line

Each JSONL row stores `prev` (the last row's hash) and `hash` (SHA-256 over `prev` and its own fields). An edited, dropped or reordered row shows as a break, and `autobrowse ledger verify` names the first bad row.

## The pattern

A hash chain makes a log tamper-evident, not tamper-proof: anyone with write access can still change it, but only by rewriting every later row. An outside copy of the last hash (an anchor) is what turns a full rewrite into a detected one. Reference: [Crosby and Wallach, tamper-evident logging (USENIX Security 2009)](https://www.usenix.org/legacy/event/sec09/tech/full_papers/crosby.pdf).

## How it works here

1. **One hash function.** `rowHash(prev, row)` in credvault's `src/chain.ts`: SHA-256 over `prev`, then each field except `prev` and `hash`, in sorted key order, as `\0key=<JSON value>`. Key order in the object does not change the hash. An `undefined` field is left out of both the line and the hash.
2. **Ledgers.** `chainedFile()` (credvault) writes the owner's ledgers beside the credentials file: `audit` (secret uses), `spend` (gate decisions), `steps` (agent steps), `charges`, `cards-on-file`. Appends queue in the process, then take a cross-process file lock; the last hash is re-read from the file's tail when another process has written.
3. **Run files.** `runLog()` in `src/runs/log.ts` writes one chained file per explore session: `runs/<site>/<run>.jsonl` (start, goal, each command and its cost, each act with its page, end). Rows are written synchronously, so a crash loses at most the row in flight.
4. **Resume.** A resumed run reads its file's last whole row for the tip. A line torn by a crash is skipped, and the next row starts on a new line.
5. **Index.** Each run end also appends one unchained summary line to `runs/index.jsonl` for fast lists.
6. **Verify.** `verifyChain()` streams the file from the top and recomputes each hash. `autobrowse ledger verify` (`src/app/cli-auth.ts`) prints each ledger's rows, and for a broken one the break count, the first broken row and where the chain holds again; exit code 1 on any break.
7. **Old rows.** Lines written before chaining may only lead the file. The first chained row's `prev` is the SHA-256 of those lines, so nothing can be put in front of the chain later.

## Edge cases

- **Tail cut or full rewrite.** Not detected: no hash is kept anywhere else. Only edits inside the chain show.
- **Not every chain is checked.** `ledger verify` checks `audit`, `spend` and `steps`. `charges`, `cards-on-file` and run files are chained, but no command verifies them yet; `verifyChain()` can.
- **Two writers.** The file lock keeps one chain across processes on a ledger. A run file takes no lock.
- **No secrets.** A run file stores a placed secret by its name, never its value.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Tamper-evident ledgers: hash-chained JSONL; runs retained forever](../decisions/2026-09-22-hash-chained-ledgers.md)
- [Secrets in credvault (own package); autobrowse keeps their use](../decisions/2026-09-22-vault-in-credvault.md)
- [A login's fields go on any host; every fill audited, a canary refused](../decisions/2026-12-06-login-fields-on-any-host.md)
<!-- /used-by -->
