# Hub redesign build (WA-1578)

William approved the mockups on 12-04 ("green lighting the redesign, do it completely"). Logos and product detail polish come after.

## Sources (ui-design source 1)

- Artifact 7187f27f "Hub redesign mockup": Inbox, Board, Focus (answers one at a time).
- Artifact d4f547e9 "Hub main view mockup": Grid, Focus, This Mac states.
- Generator and CSS values: session scratchpad `mock/main/gen.mjs` and `mock/project/*.dc.html`. Port these values. Never match by eye.

## Target

- Black and white, Linear light and dark. Purple only marks running and the picked answer (memory hub-mono-palette).
- Sidebar from top to bottom: app mark, This Mac card, Sessions, topics (Careers is first class), footer (Keys, Hard quit).
- This Mac card:
  - Run, Pause and Stop in one segment, with a status word and a dot.
  - Load: an Auto or Fixed chip and "n / limit". A sparkline shows the load as a solid line and the limit as a dashed line, with a caption under it.
  - Memory: a slider in 0.5 GB steps, with a caption.
- Sessions: a letter tile with a status dot, the company or site, the time, and the step under it. Hidden headed runs show here and in the panels.
- Topics come from the feeds. A queue with no items is hidden (⌘⇧. shows it). "Need answers" is its own queue, and no job is in two queues.
- Queue view (the #xp panel) has three layouts. The choice is kept per feed.
  - Inbox: a list with chips (All, Needs you, Running, Held) and sections, plus a detail pane: title, meta, live frame or posting, progress, log.
  - Board: one column per state.
  - Focus: answer one question at a time. The answer goes out through the existing hub reply files (feed-replies).
- Panels: flat, with a 1 px line. The focused panel gets a 1.5 px ink ring. The header shows a tile, the company, then host · step in gray.
- No guardrails and no extra layers. Change in place, and keep the socket, the layout engine, the reorganizers, the recorder and the keys.

## Slices (a harness shot after each)

1. Tokens and chrome (palette, no wall gradient, flat panels).
2. Sidebar: brand, This Mac card inline (from the ⚙ popover), Sessions, topics, footer with Hard quit.
3. Queue view: Inbox.
4. Board.
5. Focus answers.
6. Auto load (the wren host agent). Replay the rule on 12-01..12-04 data before it goes live. Readers of `loadLimit`: runtime host feed.ts, agent.ts, autobrowse hub-queues.test.ts and the fixture.
7. Logos: the company's own site icon (careers jobs/logos.mjs, cached), sent as data URIs in the feed's `icons`, keyed by `item.icon`. No third-party logo service.

## State table (sidebar and queue view)

| State | Shows | Enters on | Next | Motion out |
|---|---|---|---|---|
| no host feed | no This Mac dock; the list runs to the footer | the agent is not installed | host feed arrives | the dock grows in (height, 180 ms) |
| running (v3 dock) | "Running" in `--ok`, no dot; the Run icon raised | host state running | paused, stopped, waiting | the icon thumb slides, the word crossfades |
| runs wait (load over limit) | "Runs wait" in the accent, the value in the accent, why line or `loadWhy` caption | load > limit | running | the why line grows or shrinks (180 ms) |
| paused / stopped (v3 dock) | "Paused" in the accent / "Stopped" in `--bad`; "Pausing" / "Stopping" until the feed echoes the pick | the icon pick | running | thumb slide, word crossfade |
| stale host | "Stale since hh:mm" in gray | updatedAt older than 3 × everySec | a fresh write | word crossfade |
| dock charts, no series | the limit or cap as a flat dashed line, a dot for the value now; no axis | under two host writes kept | two writes | the line draws at once (new point count) |
| dock charts, series | Load: limit dashed, load in the accent, a dot on the last sample. Memory: cap line, used line in ink with an 8% fill. Axis "n min ago" to "now" (1 h once full) | two or more writes | more writes | the line eases (240 ms) when the point count holds |
| search (⌘K or the brand-row button) | the open queue's filter takes focus; with none open, the first queue with items opens | ⌘K, a click | Esc | the queue view's own open motion |
| runs, one line (v3) | tile, company, step in gray (ellipsis), age | a run | ended | row FLIP (kept) |
| Load, Auto | chip "Auto" pressed (the inbox chip: brand tint), "n / 30", the dashed limit | `loadAuto` true and no fixed `load` | Fixed, low | chip colour .15 s |
| Load, Fixed | chip "Fixed"; the limit holds at the number it had | the chip click (sends `load` = the limit), or `loadAuto` false | Auto (chip click sends `load: null`) | chip colour .15 s |
| Load, low | chip "Auto", "n / 25", the caption is `loadWhy` | the agent drops the line after 2 crossings | Auto at 30 | the dashed line moves (240 ms); the caption fades in (120 ms) |
| Load, no auto | chip "Fixed", no fill, faint ink, no hover | an agent that sends no `loadAuto` | none | none |
| Load chip hover / focus | fill `--btnh`, ink `--fg` / the focus ring | pointer / Tab | rest | colour .15 s |
| memory drag | value follows thumb | pointer | release (snaps 0.5 GB) | glide snap (kept) |
| no sessions | no Sessions group; the main view shows "No sessions" | none open | one opens | row height grows |
| many sessions | the list scrolls; it ends on the dock line | more than fit | fewer | none |
| long names | ellipsis, title tooltip | data | none | none |
| empty queue | hidden (shown dim with ⌘⇧.) | 0 items | items | row height |
| stale or bad feed | the word in mute or over-tone | updatedAt old or error | fresh | color ease |
| Inbox, open | list left, the first item picked, its detail right | a queue opens | another pick | instant (the queue view's own open motion) |
| Inbox, pick by click | the row gets the hover fill and `aria-current`; the detail shows it | click on a row | another pick, Open | the detail fades in (opacity .35 to 1, 120 ms) |
| Inbox, pick by ↑↓ | the same | arrow key on a focused row | the next pick | instant (MO-4: many per minute) |
| Inbox, item running | live frame in the detail, the step line, Pause and Show | a run ref matches the item | the run ends | the frame hides; the step word crossfades |
| Inbox, item held | the hold reason on the row's 2nd line and in the detail | the item is held | queued, running | the word crossfades |
| Inbox, item needs an answer | the ask form in the detail: chips or a text box, Answer, the status word | an ask item is picked | Sent, Not picked up yet, Not sent | the word crossfades (100 ms) |
| Inbox, long text | row title and sub end in an ellipsis; the detail wraps | data | none | none |
| Inbox, empty after a filter | "No match" line, the detail hides | the filter has no hits | the filter clears | the detail hides (instant) |
| Inbox, narrow (< 760 px) | the list only; a click opens the detail over it with Back | container width | wide | instant |
| List / Board switch | two buttons in the queue head (icon and word), the pick pressed; kept per feed (`hub.xpv.<feed>`) | a queue with 2+ filled sections opens | the other layout | crossfade (150 ms) |
| Board, open | one column per section (Running, In line, Held; a grouped feed: Queue, then one per count). Head: name and count. Each column scrolls. No chips, no detail; the filter stays | Board pick, or Board kept for the feed | List, a card click, a reason click | crossfade (150 ms) |
| Board, card | the row's lines on two or three lines (name, role, step or hold); no status icon (the column says it) | data | List with that row picked | crossfade (150 ms) |
| Board, card logo | the company logo (14 px) in a marker column before the name; a card with none keeps the empty column, so every name starts on one edge. A feed with no logos has no column | the feed's `icons` has the item's `icon` | data | none |
| List row logo | none: the status icon stays the only marker (one marker column per list) | — | — | — |
| Detail, logo | the logo before the company in the meta line; none: the name alone | a pick | another pick | the detail crossfade |
| Run tile logo | a careers run's tile in Sessions and the pane head shows its job's company logo, else the tab favicon, else the letter | the feed lists the run's `job.ref` with a logo | the run ends | none |
| Board, Held by reason | one block per hold reason: the count, the reason, up to 3 companies (×n for repeats) | held items | List, filtered to the reason, Held chip on | crossfade (150 ms) |
| Board, filter | cards and reason blocks that match; a column with no match hides; no match at all: the "No match" line | typing | the filter clears | instant (typing, MO-4) |
| Board, one section | no switch; List shows | the feed has one filled section | 2+ sections | the switch fades in |
| Board, narrow | columns keep 260 px and scroll sideways | container < 760 px | wide | none |
| Focus, open | "i / n", the feed's why, a 2 px track (accent); the question, its postings line, the answer form as numbered rows; Answer ↩, Skip J, Back K, Open | a feed of questions opens (the default when every item asks), or the Focus pick | pick, Skip, Back, List | crossfade (150 ms) to List |
| Focus, pick | the number badge fills with the accent; the row gets the selected fill | 1-9 or a click | answer, another pick | colour .15 s |
| Focus, answered | the reply goes out; the next question with no answer shows | ↩, ⌘↩ from the text box, or Answer | next question, done | slide 12 px the way it moved and fade (180 ms); reduced motion: the fade |
| Focus, Skip / Back | Skip: the next with no answer, around the end (off when none); Back: the one before (off on the first) | J, K, the buttons | any question | slide (180 ms) |
| Focus, sent | options and Answer off, "Sent" | Back to an answered question | Skip, Back | slide |
| Focus, done | "n answered", a full track, "Every question has an answer." | the last answer | a feed write with new questions | slide |
| Focus, many options | a filter over 12; the keys number the first 9 shown | > 12 options | typing | instant (typing, MO-4) |
| Focus, Up next | the next 5 questions with no answer; a click jumps | container ≥ 900 px | the clicked question | slide |
| Focus, narrow | tighter padding, no Up next, the switch shows icons | container < 760 px | wide | none |
| narrow (390) | sidebar rail, the queue view as one column (list, then detail) | width | wide | the existing rail motion |

## Motion

- These are kept: the sidebar collapse, the panel sweep, the reorganizers and the memory glide.
- New motion: the segment thumb slide (MO-3), the chip and the dashed limit line (240 ms ease-out), the detail crossfade, and the Focus step slide.
- Frequent actions with the arrow keys (list moves) are instant. This is an MO-4 exception: they are used many times a minute.

## Log

- 12-04: the mockups were approved. The build starts in hub.html on the slices above.
- 12-04, slice 2: the This Mac card replaces the host popover. The rail hides the card; the peek flyout shows it.
- 12-04, slice 2: the pane header shows the company first, then `site · state`. The site name was the old title.
- 12-04, slice 2: a new page message `quit` closes the hub (Hard quit in the footer).
- 12-04, slice 3: a pick fills the detail pane. It replaces the row that opened in place (the source 1 mockup Inbox). A click on a row does not open the link; Open and ⌘↩ do.
- 12-04, slice 3: the ask form lives in the detail, not in the row.
- 12-04, slice 3: every feed shape (careers, answers, any later topic) gets the same list and detail.
- 12-04, slice 3: the live run shows in the detail as an iframe of its pane.
- 12-04, slice 3: no run log in the detail. The host sends no log data.
- 12-04, slice 3: rows are two lines (title and sub, then the step or hold). The number moves to a gray `#n` on the right; tags move to the detail meta.
- 12-04, slice 3: the result word ("Sent", an error) sits right after Answer, before Open. It no longer wraps under the buttons at 390.
- 12-04, slice 4: Board has no run thumbnails. The hub has no frame data for a run it does not show.
- 12-04, slice 4: Held on Board is one block per reason, not one card per job (source 1 mockup Board). A reason click opens List filtered to it.
- 12-04, slice 4: the switch is two buttons in the queue head (PT-8, PT-17 List and Board). Focus joins it in slice 5.
- 12-04, slice 5: Focus is the third button. It shows only when a feed has questions; Board only with 2+ sections.
- 12-04, slice 5: a feed where every item asks opens in Focus. A List or Board pick is kept per feed (`hub.xpv.<feed>` now stores "list" too).
- 12-04, slice 5: Focus reuses the detail's answer form (`askHtml`, `picks`) and the List pick, so both layouts stay on one question.
- 12-04, slice 5: no recommended tag, no "why this one", no "Guide the draft": the feed sends none of these. No live-run thumbnails beside Up next: the hub has no frames for runs it does not show.
- 12-04, slice 5 review: the action row pins to the pane foot and only the options scroll, so Answer stays in one place (mockup Focus). The question is 26/34 and Up next is 320 px.
- 12-04, slice 5 review: on the done line, Back (K) steps into the answers; Next (J) past the last returns to the done line.
- 12-04, slice 5 review: no posting count in Up next. The answers feed puts the count only in `sub` text, and the hub does not parse text.
- 12-04, slice 6: the Load chip is a button. A click fixes the limit at its number, or goes back to auto (controls `load`, wren 8bb4b4ad5). Low shows the agent's `loadWhy` as the caption. The warning colour stays amber until v3.
- 12-04, slice 7: logos come from the company's own site icon (careers jobs/logos.mjs: domain guess, then icon links, shrunk to 32 px, cached in ~/.local/state/careers/logos.json). Options: A, the company's own icon (picked: free, no third party, right brand); B, a hosted logo API (rejected: a third-party service and a rate limit); C, og:image (rejected: wide wordmarks and banners, not icons); D, the session favicons only (rejected: they show the ATS, not the company).
- 12-04, slice 7: List rows keep the status icon, not the logo ("keep the live circles"; one marker column per list). Board cards, the detail meta and run tiles show the logo.
- 12-04, slice 7: the hub shows only `data:image/` URIs, so a feed cannot make the hub fetch a URL.

- 12-04, v3 slice 1: no amber. The held and waiting tokens point to the accent; held text is gray. `--ok` and `--bad` colour the dock's status word only.
- 12-04, v3 slice 2: This Mac moves to the bottom dock. The move is one markup position plus `#macw{margin-bottom:36px}`; putting it back above the list undoes it.
- 12-04, v3 slice 2: the series. Options: A, the hub keeps one sample per host write in localStorage (`hub.loadHist`, `hub.memHist`: time, value, limit; the last hour, 240 at most) (picked: no agent change, works now); B, the agent writes a series into the host feed (rejected for now: a wren change and a bigger feed file every 30 s; the better source once the full view needs history from before the hub opened); C, read the agent's log (rejected: the hub reads feeds only). With under two samples the hub draws the limit and a dot for the value now, no line.
- 12-04, v3 slice 2: the memory chart's y range is the mockup's 8 GB, 16 when a cap is over 6.5 (the slider's 12 GB was the first try). The cap is a solid middle tone (owner), the use a solid line with a fill (mockup). A memory reading of 0 is no reading: no sample, and no chart with no series. The cap slider stays in the dock until the full view (slice 5) has the cap tag drag.
- 12-04, v3 slice 2 review: the run row's step column has a 56 px minimum and the full step is in the row tooltip. A feed where every item asks gets the question icon. A running feed's count is gray; a feed whose state asks for attention keeps a purple count (mockup: counts that need you).
- 12-04, v3 slice 2: search is the queue filter for now (⌘K opens the queue and focuses it). A palette over runs and every queue (PT-15) is a later slice.
- 12-04, v3 slice 2: the brand icon stays the real app icon in both themes. The dark icon needs a drawn file (open call).
- 12-04, v3 slice 2: the load caption shows only `loadWhy` or "over the limit". The default "Runs wait while load is over n" moved to the tooltip.

## v3 mockup asks (owner, 12-04; add after v2 slices 4-7, before the v3 build)

- Keep the live run circles. The Held icon must not be the pause bars; draw another mark.
- List section heads ("Held 4", "In line 298"): wrap each head (a band or a held shape) so it reads cleaner.
- This Mac: remove the dot by the status word. The word takes the colour: Running green, Paused purple, Stopped red.
- This Mac: keep Run / Pause / Stop, Load and Memory. Load and Memory graphs expand to a 2D time series (time on x, value on y, the limit or cap as a line), or take more space by default.
- In the mockup since 12-05 (artifact ETk39CMUqp56iH2h2LSJ5V, version 1796439658-6afa): Held is an hourglass; each section head is a chip on the group band with the section's mark (pie, hourglass, list); This Mac has no dot, the status word is green, purple or red; the dock shows Load and Memory as 40 px charts of the last hour; the full view has Load at 150 px and Memory at 120 px with axes, the cap as a middle-tone line with a tag you drag (0.5 GB steps), scale 8 GB (16 when the cap is above 6.5).

## v3 build slices (source 1: the v3 mockup above)

1. Tokens and colour: no yellow; a warning is purple text with the warning glyph; `--ok` and `--bad` for the status word only.
2. Sidebar: the brand row with search (⌘K); Live runs one line each; the Topics label; This Mac as the bottom dock (status word, Run / Pause / Stop icons, two charts); the icon swaps with the theme.
3. Queue: one list grouped Running, Held, In line; head chips; row marks (pie, hourglass, place number); a click expands the row in place (live frame, progress, details, actions). No run log: the host sends none. List, Board and Focus stay as the view switch in the queue head.
4. Filters and Display: filter chips (field, operator, value), the facet menu with counts, Display (group by state, site or tier; order; row properties), saved views.
5. This Mac full view: Load and Memory charts of the last hour; drag the limit tag and the cap tag. Needs a load and memory series in the host feed, or kept by the hub from each feed write.

## v3 slice 3: Queue as one grouped list

Precedent: PT-10 (Linear issue list). Groups with a head chip, one 40 px row per item, a click expands the row in place. Mockup boards (artifact ETk39CMUqp56iH2h2LSJ5V, version 1796442999-7831): Main, Q-held through Q-narrow-ask.

| State | Shows | Enters on | Next | Motion out |
|---|---|---|---|---|
| typical | Running, Held, In line groups; head chip with mark and count; rows: mark, company, role, step, site and tier pills, age | feed write | open, filter, view switch | instant |
| running row open | live frame 272×170 with a Live tag; step, bar and %; fields in two columns; Watch live, Open posting, Stop run | click or ↩ on the row | closed, another row open | collapse |
| held row open | a "paused on the page" box; fields; the reason as a purple warning line; Open live view, Retry now, Skip job; no bar | click on a held row | closed | collapse |
| in line row open | "In line, place n · Starts when a slot opens"; fields at 640 px max; Run next, Open posting, Hold; no preview | click on an in line row | closed | collapse |
| own window | the box reads "In its own window"; the first action is Show in panels | a run opened in its own window | in panels | crossfade |
| need answers | one group "Needs your answer"; the open row holds the question, numbered options, a free answer, Answer ⌘↩ and Skip; Focus joins the view switch | the Need answers queue | answer sent | collapse, then the next row opens |
| long text | the company stops at 60 % and the role, step and detail head cut with an ellipsis; the full text is in the tooltip | any long value | — | none |
| stale | a purple warning line under the head: "Not updated for n h." and the last write time | no feed write for 2 h | a feed write | fade |
| empty | a list mark, "Nothing in line", the last scan time; view counts 0 | a feed with no items | a feed write with items | fade |
| can't read | a warning mark, "This queue can't be read", the parse error | a feed that does not parse | a good write | fade |
| narrow (390) | the rail; two-line rows (company, then role); no pills or step; the open row stacks; no held box | width < 760 | wide | none |

Motion:
- Row open: the detail's height runs from 0 to its size with opacity 0 to 1, 200 ms ease-out (`EASE`). Close: back to 0 in 150 ms, the same ease-out (MV-5: no ease-in). Reduced motion: a 150 ms fade in, a 120 ms fade out, no height change.
- One row is open at a time. Opening another: a copy of the old detail with no frame folds in 150 ms while the new one grows, so the rows between slide (MO-1). Reduced motion: the old one goes at once.
- A close and a reopen mid-motion start from the live height and opacity (MO-29). A feed write mid-motion lets it play on.
- A row that changes group (In line to Running) moves with a view transition, 220 ms. A row that leaves (sent, skipped) collapses in 200 ms.
- Head counts roll to the new number (MO-3).
- J, K and the arrow keys move the focus instantly (MO-4: used many times a minute).

### Slice 3 build log (12-05)

- The detail animates `height`, a layout property (MO-26). Kept: the rows below must reflow (MO-16), and a transform swap would need a FLIP of every row below.
- Open and close fire on click and on ↩, tens of times a day. They keep a transition until the owner settles `conflict-ui-motion-frequency-gate` (RV-7).
- Held is above In line. Held needs the person; In line waits for a slot.
- No row is open by default (Linear). A row that goes or is filtered out closes.
- Focus keeps its own pick (`fSel`), apart from the open row in List.
- Dropped from the detail: the held box (a held job with no run has no frame; a held run shows its frame) and the company logo (the row has the status mark; one marker column).
- Board loses `#n`. In line rows show a bare place number in the marker column. The open In line row says "In line, place n · Starts when a slot opens".
- An open row hides its step or reason. The detail says it once.
- Pills and detail values are grey; only the `gold` tone (Tier A) stays in ink. The other tones show no colour (owner: mostly black and white).
- The ask form keeps chips (the slice 5 form). The Queue gets no "Needs your answer" group: answers are their own topic, and no job is in two queues.
- Open call: the verbs Stop run, Retry now, Skip job, Run next and Hold have no host command. Each needs a feed contract (an action the host takes on an item). Until then the detail shows Show run, Pause and Open.
- WebKit has no `moveBefore`. The fallback is `insertBefore`, which reloads a moved iframe. So in keyed() the rows before the open row move, never the row itself; the frame loads once over feed writes in Chromium and WebKit.
- The run pie does not sweep: its row's innerHTML is rebuilt on each write. A named MO-3 exception until rows patch in place.
- Not built here: the count tabs and the filter field fold into the queue head in slice 4 (Filters and Display).

### v3 mockup match log (12-05, WA-1578)

- The owner kept the v3 build and asked for a 99 % match to the mockup, apart from what is clearly mockup-only.
- The filters come from Linear: named views (All, Tier A, Due this week), a facet menu (⌘K), a chip bar ("Match all filters"), and Display (group, order, properties). The Board needs 2 or more sections.
- The State facet lists only sections that have rows. Text search also matches the section label.
- The run detail's primary button is "Open live view", as in the mockup. A held job with no run gets no preview box, because no live view exists.
- Live runs shows at 0. An empty list feed shows a 0 count. The rail hides the Live runs dot at 0.
- The mail feed sends `icon: "tray"` (careers `jobs/queue-feed.mjs`), so its sidebar place stays fixed when it empties.
- The host feed sends `loadBand: [low, high]` while the load limit is auto, and null when it is fixed (wren `host/feed.ts`, `agent.ts`). The full view draws it as the Auto band.
- Deviations: "Mail" is labelled "High-prio" (the feed's label). No Run next, Hold, Retry or Skip (open call above). No text box when a question has options. No "Saved to the answer bank" hint. The filter bar appears with no animation. The Board's held counts stay large (no mockup frame). The rail is 52 px. No traffic lights (the native window draws them).
