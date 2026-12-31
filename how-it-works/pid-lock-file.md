---
title: "PID lock file: Chrome's SingletonLock says which process holds a profile"
covers: [src/browser/browsers.ts, src/browser/profile-wait.ts]
verified: 259e14c7
---
## In one line

Chrome writes a `SingletonLock` symlink into its profile folder that names `<host>-<pid>`. A live browser at that pid holds the profile. A launch into a held profile fails at once with who holds it, and a worker call waits on a durable sleep.

## The pattern

A PID lock file: the holder writes its process id to a known path; others read it and check that the process lives. A dead pid means a stale lock, free to take. Reference: [Chromium, process singleton](https://chromium.googlesource.com/chromium/src/+/HEAD/chrome/browser/process_singleton_posix.cc).

## How it works here

1. **Read the lock.** `lockHolder()` in `src/browser/browsers.ts` reads the symlink target. It counts only when the host is this machine and `process.kill(pid, 0)` succeeds (EPERM counts as alive).
2. **Is it a browser.** `holderPid()` keeps the pid only when `ps` shows a browser command line. A live pid of some other program is a stale lock.
3. **Engines with no lock.** Firefox and WebKit folders under `.engines/` write no `SingletonLock`. There the holder is the browser root whose profile flag names the folder.
4. **Before launch.** `launch` in `src/browser/session.ts` reaps orphan browsers of dead owners (`reapOrphans`), then calls `assertProfileFree()`. A reaped pid gets up to 5 s (20 × 250 ms) to let go.
5. **Busy.** A holder left: `ProfileBusy` with the pid, its opener (`worker`, `explore:<port>`, `cli`, …), what it runs, its age and its job. `holderOf()` finds the opener by walking up to 8 parent processes.
6. **Wait.** `waitForProfile()` in `src/browser/profile-wait.ts` runs the call as a `ctx.run`. A busy try returns a value, not a throw, so it spends no retry. It sleeps 15 s, 30 s, then 60 s each try, up to 5 min (`PROFILE_WAIT_DEFAULTS`). Past that: a terminal "not sent" with `PROFILE_BUSY_STATUS`.
7. **Take.** A write may close an explore or agent session that has been idle `TAKE_IDLE_MINUTES` (3 min), is not held and is not a person. It then waits up to 20 s for the lock to clear and tries again.
8. **Session registry.** Each explore server writes `$TMPDIR/autobrowse/explore-<port>.json`. `readExplorers()` lists those whose pid lives. The file's mtime is the last command, so idle time needs no other state.

## Edge cases

- **Closing Chrome.** Chrome drops its lock before it exits, so a closing browser is free at once.
- **Another host.** A profile folder synced from another machine has a lock with that host's name. It does not count.
- **Inside one browser.** This lock is per process. Reads that share one open browser use a reader-writer pool instead: [reads share a profile](../decisions/2026-11-10-reads-share-a-profile-writes-alone.md).
- **Stranger.** A live browser that holds a profile but is no row of ours shows in `browsers` as a stranger.
- **Held sessions.** `--hold` and teach sessions are never taken and never idle-closed. `browsers` warns at 12 h held (`HELD_WARN_HOURS`) and at 120 min idle when not held (`IDLE_WARN_MINUTES`).

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Profile mutex via Chrome's SingletonLock; session registry from port files](../decisions/2026-10-06-profile-lock-and-held-sessions.md)
- [Busy profile: the call waits on a durable sleep, never fails](../decisions/2026-10-15-busy-profile-queues-call.md)
<!-- /used-by -->
