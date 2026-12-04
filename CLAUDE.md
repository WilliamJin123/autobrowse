# autobrowse

Start at `README.md` (what it does, the commands, the layout).
Editing code: open `map/CLAUDE.md` (nouns, verbs, what a change hits), then the one card you need.
Why it is shaped this way: `ARCHITECTURE.md` (each hard-to-change choice, one card each in `decisions/`). A new such choice gets a card in the same commit: skill `canon:architecture-record`; `git push` names stale cards. Full history: `designs/`.
Before a commit: `pnpm -s gates`.
UI files (`ui-proof.json`): skill `ui-design`. Shoot the hub with `node scripts/hub-harness.mjs`. The pre-commit hook needs a staged `ui-proof/<date>-<slug>.md` for the exact staged text.
