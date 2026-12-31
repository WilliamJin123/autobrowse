---
title: "Storage-state snapshots: sealed sign-in versions in S3 behind a compare-and-swap pointer"
covers: [src/authbridge/bridge.ts, src/authbridge/snapshot.ts, src/authbridge/store.ts]
verified: 259e14c7
---
## In one line

After a run that signed in, the profile's cookies, localStorage and IndexedDB are saved as a new sealed version in S3. A `latest.json` pointer names the newest version and the one machine that may save; it changes only by compare-and-swap.

## The pattern

Playwright's `storageState` exports a browser context's sign-in as JSON and loads it into another context, so a session moves without the profile folder. A mutable "latest" pointer over immutable versions, written with a conditional write (S3 `If-Match` on the ETag), gives one writer at a time with no lock server. Reference: [Playwright, authentication and storage state](https://playwright.dev/docs/auth).

## How it works here

1. **When.** `afterRun()` in `src/authbridge/bridge.ts` runs when a run ends ok. It saves after a sign-in, else at most once per 24 h (`REFRESH_MS`). A refresh needs a site with known session cookies, so a run that ended on an allowed sign-in wall saves nothing.
2. **Holder check.** `saveNow()` reads the pointer. Another machine named as `holder`: `HeldElsewhere`, no save.
3. **Take.** `takeSnapshot()` in `src/authbridge/snapshot.ts` calls `context.storageState({ indexedDB: true })` and adds meta: version (save time, sorts as text), machine, user agent, platform, egress exit, origins, cookie count, why. For a cold profile it first visits up to 80 origins (`MAX_VISITS`) on one page whose requests are all answered locally with an empty document, so storage loads and no site sees a request.
4. **Signed-out guard.** `signedOut()` checks the site's known session cookies. A signed-out state is not saved (unless `force`), so it never becomes newest.
5. **Seal.** gzip, base64, then credvault's AES-GCM cipher: one sealed text line.
6. **Write.** `putSealed()` writes `<profile>/<version>.sealed`, then `setPointer()` writes `<profile>/latest.json` with `If-Match: <ETag read in step 2>` (`If-None-Match: *` for the first). A 412 or 409 is `PointerMoved`: the version stays stored, but the pointer is not moved.
7. **One save at a time.** A second save of the same profile in this process gets the first save's promise.
8. **Restore.** `authbridge restore <profile>` loads a version (newest by default). An existing folder needs `--replace`, which renames it to `<dir>.before-restore-<version>-<ms>` and keeps it. `applySnapshot()` clears every cookie, then sets the snapshot's state. A restore that fails its sign-in check is undone; one that works under the same name makes this machine the holder (`take()`).

## Edge cases

- **Save time cap.** A save that takes over 60 s (`SAVE_MS`) is dropped. A failed save never fails the run.
- **No session cookies listed.** `signedOut()` answers false: such a site is saved after a sign-in only, never on refresh.
- **Restore into a used folder.** `applySnapshot()` leaves storage of origins it never visited, so `restore` writes only into a new folder.
- **Local index.** `indexFile` keeps this machine's last save or check per profile, so a run decides with no S3 read.
- **Lost pointer race.** The losing version is kept in S3 but unnamed; `authbridge list <profile>` shows every version.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Session snapshots: sealed, versioned Playwright storageState in S3](../decisions/2026-11-25-authbridge-sealed-snapshots.md)
<!-- /used-by -->
