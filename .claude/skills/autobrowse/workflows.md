# Workflows: from runs to a flow with no model

Each explore session is a run, kept. A run that reached its goal can become a walk or a
compiled workflow. Then the next time needs no model.

## Run one

- `{"cmd":"flow","name":"<name>","plan":{…}}` runs a workflow or a leg on the session's page
  (`cmd help flow`). `autobrowse workflows <name>` prints its inputs; `--template` writes a plan file.
- A stopped run (a gate, a failed step) is kept: the same command goes on from there;
  `"fresh":true` starts over.
- `<site>-login`: the runner types the stored login (or its Google or Microsoft button),
  never you. Not `--login` plus `place`. `profile:true` on an account marks this profile's
  own; another account puts its cookies here.

## Make one

Two or three runs that reached the same goal become a walk: screens by URL and landmarks,
and the acts that worked. It runs as `<site>/walk-<name>` with no model.

```sh
autobrowse history explore <site>                           # runs: goal, outcome, tokens
autobrowse walks build <site> <name> --goal-like "<words>"   # or --run id,id
autobrowse walks show <site>/<name>                         # screens and ops, never values
autobrowse walks run <site>/<name> --plan key=value [--yes]  # --yes for a final act
autobrowse walks drafts                                     # runs William acted in
```

- `goal` first in each run: walks group runs by it. `cut` names a part: `walks cut` builds
  each part as its own walk.
- `save <name>` writes the journal; `autobrowse compile <name>` makes `src/workflows/<name>/`;
  `autobrowse try <name>` runs it here, proof it is deterministic.
- A `code` run compiles as its code: every input in `plan`, no `Date.now()`, `Math.random()`
  or secrets. `autobrowse history explore show <run>` lists each call.

## Fix one

A broken flow gets fixed in the flow, not handed to William. Failures sit in
`~/.config/autobrowse/artifacts/`. `autobrowse repair <failure.json>`: an agent goes on where
the flow stopped.

Repair rules (a heal runs them too):
- Patch only a control or extractor that no longer fits. Empty is not broken: check by hand,
  change no code.
- A sign-in, ban or 429: a person or a wait; never patch around it. A captcha:
  `await fp.captcha()` in the flow; still unsolved, a person.
- Never loosen a fixture (`expect.json`). 3 rounds at most on one flow, then report.
