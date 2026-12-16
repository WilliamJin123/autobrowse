# Command help from the schema, site notes in the CLI (12-15)

William 12-15, on the explore hints audit: "sure go for it."

## Measured

- explore.md is 17,038 bytes. Lines 59–197 (11,005 bytes) are a per-command reference. The rest (6,033 bytes) is session rules.
- `commandSchema` (src/explore/commands.ts) has 0 `.describe()` calls. Its JSDoc never reaches an agent. `cmd help` prints key names only.
- `autobrowse list` finds site routes, workflows, flows and tools. It finds no explore command (`list click` gives one threads route).
- explore.md holds almost no site-specific facts. The few it has (Google signs in only in a profile that owns the account; bare `youtube` has no own account) sit in the middle of general rules.
- explore.md is also the headless task agent's skill (src/app/cli-task.ts). A session outside this repo got no skill until 12-14 (the symlink fix), and missed the frame controls.
- Some lines tell the agent to work round the code ("`proof` reloads: never on a half-filled form", "Ghostty also `--window-save-state=never`", "`type` into the focused control").

## Target

1. Each command and key carries its own words in the schema. `autobrowse cmd help` lists them; `cmd help <name>` prints one in full with an example. Docs never drift from the code, and every session gets them, in any repo.
2. `autobrowse list <words>` finds explore commands too.
3. A site's quirks live with the code, keyed by site, and come to the agent on its first answer on that host.
4. A quirk the code can fix is fixed in code, and its line goes.
5. explore.md keeps only what no one command owns: targets, page text, the loop, the gates. About 6 KB.

## Options

| | Where the words live | For | Against |
|---|---|---|---|
| A | A skill file per site (`sites/linkedin.md`) | Easy to write; reads like a guide | One more file per site to find and load; drifts from code; skill budget grows with each site; a session outside the repo never sees it |
| B | Schema descriptions plus site notes in the CLI | One source; tests can hold it; reaches every caller (chat, task agent, careers) with no skill | Descriptions cost bytes in the bundle; a long note is awkward in TS |
| C | Notes made from journals and walks | No one writes them | Journals record what worked, not why; noisy; needs a model pass to be readable; nothing to make them from today |
| D | Fix the quirk in code | The best note is none | Not every quirk can go (a site's own rule) |

Priorities, in order: the words reach every caller; they cannot drift from the code; fewest bytes an agent loads per turn.

Choice: D first, then B for what stays. A fails the first two. C is a later add on top of B: it would feed the same notes store.

## Decisions

- Descriptions use zod 4 `.meta({ description, examples })` on each command and `.describe()` on each key. `z.toJSONSchema` reads the same registry, so a future JSON help costs nothing.
- `cmd help` (no name): one line per command, its keys and the first sentence of its description. `cmd help <name>`: the whole description, each key with its type and words, the example, and whether it batches, is journaled, or is look-only (read off `UNBATCHABLE`, `LOOKS`, `LOOK_ONLY`).
- `list` gets kind `command`, built from the schema in the CLI only. `do` and `/api/abilities` do not see it: an explore command is no verb `do` can run.
- Site notes: `src/explore/site-notes.ts`, one record per site, a few short lines each. The host maps to sites through `sitesOfHost`, the same way the toolkit does.
- Naming: answers already carry `notes` (the person's panel notes) and a `note` command exists. So the key is `siteNotes`, and the command is `{"cmd":"siteNotes","site"?}`. The plan said `notes`; the clash would make one word mean two things.
- `siteNotes` ride the first answer on a host, beside `tools`, once per site.
- Code fixes in this change:
  - `type` takes `hints`: it clicks the control first, so it is journaled as that control's input.
  - `proof` refuses after a fill, place, select or type on the page since its last load. `force:true` runs it anyway.
  - `os launch` of Ghostty with `fresh` adds `--window-save-state=never` itself.
- Docs: explore.md keeps the cross-command rules. Walks, compile, try, repair and the repair rules go to workflows.md. The `os` command goes to desktop.md. No further split.
- Test (test/command-help.test.ts): it fails on a command or key with no description, and on a `{"cmd":"x"}` in any skill file that the schema lacks.

## Left out

`hackerrank.md` and `--preset proctored` (src/explore/presets.ts). They hide from a proctor that an agent takes a live job assessment. This change does not move them, document them or design round them.
