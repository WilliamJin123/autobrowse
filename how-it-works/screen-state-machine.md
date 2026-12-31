---
title: "Screen state machine: the page picks the next state, not a script"
covers: [src/browser/screens.ts, src/walks/flow.ts, src/walks/build.ts]
verified: 259e14c7
---
## In one line

A walk is a set of screens (states), each with a recognizer and ops. The runner looks at the page, picks the first screen that matches, runs its ops, and looks again until a goal screen. A new branch is a new screen, never a new script.

## The pattern

Finite state machine with observed transitions: the state is read from the environment each step, not tracked in code. The page-object pattern gives each state a recognizer and actions. A fallback classifier handles a state seen for the first time; its answer is cached so the next run is deterministic. Reference: [Playwright, page object models](https://playwright.dev/docs/pom).

## How it works here

1. **State.** `Screen` in `src/browser/screens.ts`:
   - recognizer: `at` (URL regex), `shows` (all visible), `hides` (none visible), `says` (page text), `is()`;
   - `act()` runs the screen's ops; `goal` ends the walk.
   - A screen with no check matches nothing.
2. **Page look.** `lookAt()` lists visible headings, buttons and field labels, never field values. `urlShape()` replaces ids, hex and long tokens in the path with `*`. Landmarks are lowercased, with addresses and digits blurred.
3. **Spec.** `walks/<site>/<name>.json` (`src/walks/spec.ts`): each screen has a URL shape, landmarks, ops and optional `after` (screens that must be done first). `walkFlow()` turns a spec into `Screen`s. Order: goal first, then the most landmarks; a login walk keeps file order.
4. **Loop.** `walk()`:
   - `observe()` polls every 500 ms, up to 16 polls, for the first screen that matches;
   - goal: return its name;
   - the same screen 3 times in a row is stuck; a `repeats` screen on a new URL is not;
   - run `act()`, then `leave()` waits up to 20 polls for the page to stop being that screen;
   - at most 12 steps by default (`MAX_STEPS`; a spec walk can get more), then fail.
5. **Unknown page.** `unknown()` goes down a ladder:
   - a learned row for this site and look (URL shape + up to 8 landmarks);
   - the model (`ScreenReader`) picks one of the walk's screen names, or one click past the page;
   - else fail to a person.
   - The model only picks. A pick is kept only after the page moved on. A learned row that throws is dropped.
6. **Build.** `src/walks/build.ts` turns runs into a spec with no model:
   - each run is cut into visits, a new visit at each change of look;
   - visits on one URL with at least 50% shared landmarks (`SAME_PAGE`) are one screen (a run's second visit is its own);
   - a screen is known by 3 or 4 landmarks its visits share, first those other pages on that URL lack;
   - ops come from the newest run that passed the screen; the goal is where the runs ended.
7. **Resume.** A retry opens the page the last try stopped on, so the walk starts at that screen ([resume by screen](../decisions/2026-10-20-resume-by-screen-and-call-key.md)). `Trail` adds the screens earlier tries passed to the path, for the failure message.

## Edge cases

- **Secrets.** A screen that types a password or code (`secret`) runs only on a recognizer or learned-row match. The model can never pick it.
- **Irreversible acts.** The same for a screen with an irreversible op (`irreversible`), its own or in a walk it runs. A `code` op counts when its source says `irreversible`.
- **Committing clicks.** A model's click past a page, new or kept, is refused if its hints or the control's own words match `COMMITTING` (buy, pay, send, submit, delete, confirm, post and others) or the payment gate's words (`PAYMENT_ACTION`: subscribe, top up, start free trial ...), or if it is a bare "Continue" or "Next" while the page or a frame shows a card number field (`commitsOn`).
- **Fake goal.** In a sign-in, the goal counts only after a secret went in, unless the walk began on the sign-in page. A start page that looks signed in is not the goal.
- **Popups.** An OAuth popup that closes itself hands the walk back to the main page.
- **Stuck counts this try only.** A person may have fixed the page between tries.
- **Two screens match.** The first in order wins. With order by landmark count, the more specific screen wins.
- **Landmark drift.** A site that renames a heading turns a known screen into an unknown page. The ladder then pays one model call and learns the new look.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Screen state machine: recognizer and handler per known page](../decisions/2026-09-27-screens-determinism.md)
- [Walks: declarative JSON workflows run by one interpreter](../decisions/2026-09-30-walks-are-data.md)
<!-- /used-by -->
