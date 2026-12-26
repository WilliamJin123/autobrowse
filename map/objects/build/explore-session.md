---
type: object
cluster: build
universe: live
status: verified
verified: 2026-11-12 @ dd98d51+
entity: src/explore/server.ts
---

# Explore session

One open browser on a site, driven one JSON command at a time over loopback, every act journaled: `startExplore` / `Explorer` in `src/explore/server.ts`. Claude Code reaches it through `.claude/skills/autobrowse/scripts/`.

## Why this shape

A person or a model maps a page and acts on it; what works is journaled and becomes a recording, then a workflow. A session that dies keeps its journal file and resumes on its last page; idle sessions close themselves.

## Shape

- `Command` (open, reload, click, fill, place, keep, aria, read, records, note, save, os …); `reload` is never journaled, so no compiled flow replays it — `src/explore/commands.ts:186`; `records` journals a records op (the driver's code, else the session's model writes it via `writeRecords`), which a walk built from the run replays; `ExploreOptions` — `:338-420`; `Explorer` — `:447`
- Admission (WA-1118, 2026-11-05): `explore` opens a new browser by memory, not by count. `admit` (`src/browser/browsers.ts`) answers a warning when one of ours is open and either the OS reports pressure (`memoryNow`: macOS pressure level, Linux MemAvailable) or our browsers plus `NEW_BROWSER_MB` would pass `RAM_WARN_SHARE` of RAM. The warning gives the free share and each browser's MB; the browser opens and `start.sh` prints the warning (WA-1132, 2026-11-06). It stops only at the OS's critical level; there `--force` overrides. The worker is not gated.
- Info file: beside the token file, `explore-<port>.json` (`ExploreInfo`: pid, site, driver, `held`, startedAt; mtime = last command), read by `autobrowse browsers`; agent sessions get a token file too, so they show as `agent:<port>`. `held` = never idle-closes (`explore --hold`, teach). `close {keep:true}` (from `browsers stop`) keeps the journal
- Journal: `journalFileFor(recordingsDir, site, id)` under `recordings/.explore-<site>/` — `:423`; `readJournal` — `:427`; `DEFAULT_IDLE_MINUTES` 30 — `:441`
- Money and secrets on this path: `secrets`/`secretHosts` (place by name; every stored login is placeable as `<site>.<field>`, looked up when placed, so one stored mid-session needs no restart, held to hosts whose registrable name is the site's (`loginHosts`); the session's site and `--login` names keep the wider name-in-host fence, `loginSecrets(..., { others: true })` `src/auth/signup.ts`, WA-1543); an agent-driven flow's person step answers at once with why, no 5-minute hold, `profiles` (a profile field, any host), `cards`, `cardsOnFile`, `charges`, `approve`, `audit` — `:353-393`; `files` and `fileSets` ([[file]]: `upload{files:["file:<name>"]}`, `files`, `read_file`) — `src/explore/server.ts:272`; `placeHint` names the flag a missing secret needs — `:261-277`
- `code_eval` was `eval` until 2026-12-16 (WA-1775): the schemas take both and answer the new name; old recordings, journals and runs map on load (`parseSaved`, `src/recorder/types.ts`). Its trace row carries the masked script and answer (`TraceScript`, `scriptOf` in `src/explore/overlay.ts`), which the panel opens in a popup
- Every `code_eval` is journaled with what it did (`acts`, `sets`, `reads`: `scriptDoes`, `src/recorder/scripts.ts`), its `as` and its answer's size, never the answer. A script that holds a secret is kept masked and does not replay. The `journal` answer leaves out scripts that only looked
- The panel steers (WA-1406): its Pause holds the agent's next command (`steering()` — `src/explore/steer.ts:104`, shared with [[desktop-session]]; `overlay.onSteer` — `src/explore/server.ts:1857`); pressed mid-command, it takes hold when that command ends. On Resume the held command runs, or, if the person acted or wrote meanwhile, answers `{ran:false, steer}` (`heldAnswer` — `src/explore/steer.ts:243`); held 10 min, it answers that it did not run. The agent's own `resume` cannot end it (`by:"person"`). Notes from the panel's box ride the next object answer as `notes` and journal as `person: …`
- Help by hand, no pause: acts a person does between two commands count (`byHand`, `HAND_GRACE_MS` — `:279`, `:595-602`); the next answer carries `helped {acts, url, changed, note}` — `helpedSince` `:1027`
- A target with no `frame` the page lacks is looked for in each visible iframe (`withFrame`, `src/browser/frames.ts`), so `place` on a card provider's hosted field (Braintree) works with plain role/name hints — `:1045-1049`. A paste whose click stays covered 3 s (a parent's label over the field's iframe) focuses the field instead (`COVERED_MS`, `src/browser/human/index.ts`); a placed card answers `captcha` when a captcha frame is in view (`captchaInView`, `src/browser/frames.ts`) (WA-1235)
- History: every command, act and ending also goes to the session's [[explore-run]] (`goal`, `done`; `openRun` `:633`, `endRun` `:660`), which outlives the journal
- `marks` (`src/explore/marks.ts`, 2026-10-25): a viewport screenshot with a numbered box per control in view, and `hints:{mark:n}` on any target. A mark becomes the control's own hints plus `nth` at the top of `act`, so the journal replays it. A miss (`missed`: a Playwright timeout, strict mode, a stale mark) answers with marks; a timeout's error names the target (`missText`). The hints code is the recorder's (`HINTS_JS`, `src/recorder/observer.ts`). Frames in view too
- `aria` refs (WA-1347): `page.ariaSnapshot({mode:"ai"})` prints `[ref=e12]` per line, iframes inline (`f2e3`); `hints:{ref}` becomes the control's own hints plus `nth` and frame chain at the top of `act` (`refHints`, `src/explore/marks.ts`), like a mark. Any plain `ariaSnapshot` (the meter, `watch`, `flow`, `refs:false`) replaces Playwright's stored ai snapshot; a ref is bound to its element, so a miss takes one fresh ai snapshot and looks again. `refs:false` keeps the old tree with frame sections, which [[agent-session]]'s digest reads
- `since` on `aria`/`snapshot`: the last rows per look and URL (`sinceStore`, `src/explore/since.ts`) diffed by `pageChange`; a new URL or `more` answers whole. `screenshot ifChanged` diffs against the last shot (`shotDiff`, pixelmatch)
- Content fence (WA-1347): `act` wraps `actRaw`; page text in `aria`/`snapshot`/`text` answers sits between `<<page <nonce> <origin>>>` and `<<end <nonce>>>`, `code_eval`/`read`/`records`/`network` get `page: <origin>` (`pageFence`, `src/explore/boundary.ts`). The headless agent unwraps the tree, digests it and fences the digest again (`unfence`)
- `--look-only` (`ExploreOptions.lookOnly`): `act` refuses any command outside `LOOK_ONLY` (`src/explore/commands.ts`), batch steps too
- `ExploreOptions.allowHosts`: the top frame is fenced to those hosts ([[nav-fence]]); an `open` off them is refused before it is sent. Worker agent sessions always set it
- `text` reads the page as laid out (`layoutText`, `src/browser/layout.ts`): rendered text blocks cut apart by whitespace (XY-cut) into rows, tables and columns; `layout: false` is `innerText`
- `network` lists the session's JSON calls grouped by URL shape and GraphQL query name (`filter`, `all` = pages and non-JSON too, `find` = calls whose body holds a text with key paths, `id` = one with its body, `pick` = one path of it, `diff` = call shapes and response keys against the site's last session); `html` saves the page (scripts emptied, redacted), `diff` against the last save of that URL shape. Files: `recordings/.explore-<site>/network-<stamp>.jsonl`, `html/` with `index.jsonl`; shipped like shots. Caps 2,000 rows, 32 MB bodies (`src/browser/network.ts`). On in explore unless `AUTOBROWSE_NETWORK=0` (`exploreNetworkOn`, WA-1251.4); flows elsewhere off unless `=1` (`networkOn`).
- Long answers (`code_eval`, `aria`, `text`, `read`, `read_file`, `network` body, desktop `shell`) are compacted, never cut at one point: `compactValue` (JSON, then TOON, then an even cut) and `compactText` (a tree's deepest levels first, lines shortened alike, then sampled) in `src/explore/compact.ts`; the whole goes to `recordings/.explore-<site>/whole/`, named in `whole: {chars, file}` (`keepWhole`, `fitText` in `src/explore/server.ts`; WA-1093)
- Opened by `explorerOpener` — `src/app/backend.ts:252`; the CLI `record`/`explore` verbs in `src/app/cli-record.ts`

## Connected to

- **owns:** the journal, its [[explore-run]]
- **owned-by:** [[backend]]; [[agent-session]] (the agent drives one)
- **joins:** [[session]], [[flow]] (same runner), [[recording]] (`save`), [[approval]], [[card]], [[guard]], [[desktop-hands]] (`os`)

## If you change this

- **Hits:** `src/browser/browsers.ts` (reads the info file), `.claude/skills/autobrowse/scripts/state.sh` (held sessions), `src/agent/explorer.ts`, `test/layout.test.ts` (the `text` layout), `src/agent/sessions.ts`, `src/app/cli-record.ts`, `src/app/backend.ts:252`, `.claude/skills/autobrowse/explore.md` and the skill's scripts (how to work; each command's words are in `commandSchema`, `cmd help`).
- **Does not hit:** compiled workflows already rendered; the run object.

## Surfaces

| Surface | Role |
|---|---|
| Claude Code skill scripts, `autobrowse explore` | send commands |
| agent | sends commands |

## See

- Source: `src/explore/server.ts`
- Skill: `.claude/skills/autobrowse/SKILL.md` (router), `explore.md` (how to work), `workflows.md`, `desktop.md`; each command: `autobrowse cmd help`
