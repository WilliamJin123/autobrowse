#!/usr/bin/env python3
# Devboard page "Architecture/Autobrowse/Replay and heal": how a recorded chore runs again after the page changed, and who repairs it.
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/replay_and_heal.py "Architecture/Autobrowse/Replay and heal"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / '.agents/skills/excalidraw-skill/scripts'))
from board import arrow, box, choice, done, dot, edges, entity, gate, head, mark, patterns, shape, table, text, top

here = 'Architecture/Autobrowse/Replay and heal'
top(here, 'autobrowse: run it again after the page changed', 'A script that knows only its next line breaks on the first new button. So the page says where we are, and repair climbs from free to costly.')

# 1. the walk
Y = 150
head(Y, '1. A walk: the page picks the next screen', 'A walk is a goal as screens, in JSON. Each screen says how to know it and what to do on it.')
A = Y + 150
entity('scr', 0, A, 'Screen (walks/<site>/<name>.json)', 'how to know it: url, landmarks, shows', 'after: screens that come before', 'once: may it come back?', 'ops: what to do', 'goal: are we done?', width=500)
r, b = box('loop', 590, A - 20, 'the loop, at most 12 steps or so', 'seen = first screen that matches\n       16 looks, 500 ms apart\nif not seen: unknown page\nif seen.goal: done\nif same screen, 3rd time, no new\n  address: stop, "stuck"\ndo its ops\nwait until the page moved on', width=440); dot(1, 566, A - 44); mark('A', r - 30, A - 44)
arrow('scr', 'loop')
gate('unk', 1290, A + 90, 'an unknown page', '1. seen before on this site?\n   Do what worked then\n2. the model may name a screen, but\n   none with a secret, or an act\n   that nobody can undo\n3. or give one click, but not: buy,\n   pay, send, delete, subscribe ...\n   nor "Continue" beside a field for\n   a card number\nA no: a person is asked', 18); dot(2, 1250, A - 4); arrow('loop', 'unk', 'not seen')
entity('learn', 1650, A, 'Learned (screens.json)', 'site, shape of the address', 'landmarks on the page', 'the screen, or the click', 'kept only if the page moved on', width=400); arrow('unk', 'learn', 'keep')
y = choice('A', 2210, A - 20, 'What form has a flow that runs again?', 'two: a walk in JSON, run by one interpreter, or a TypeScript module with fixed steps', 'a walk can branch, be edited and be shared as data. A module can do all that code can', 'two systems, each with its own builder and its own repair', ['our own small language: it needs a parser', 'only modules: each new page is new code'])
C = max(b, A + 330, y) + 20
text(0, C, 'A sign-in is a walk too: 23 are built in. A code page that is new is one more screen, not new code.', 20)

# 2. the ladder of repair
Y = C + 100
head(Y, '2. A button moved: the cheapest repair first', 'Each step up costs more: nothing, a model call, then an agent for up to half an hour.')
B = Y + 150
S = [('l1', 'a kept fix', 'this broke before:\nuse what worked.\nNo wait, no model'), ('l2', 'one more look', 'a banner on top?\nClose it, try the\nact again'), ('l3', 'ask the model', 'it proposes another way\nto find the control, or\na click past what is in\nthe way, 3 at most'), ('l4', 'an agent on this act', 'up to 30 min in a real\npage. It changes one\noperation in the source'), ('l5', 'proof run', 'types and tests pass?\nRun it whole, compare\nwith the first good output')]
for i, (k, t, d) in enumerate(S):
    x = i * 435; box(k, x, B, f'{i + 1}. {t}', d, width=330, height=170)
    if i: arrow(S[i - 1][0], k)
dot(3, -24, B - 24); dot(4, 1716, B - 24); mark('B', 1281, B - 24)
text(0, B + 200, '1 to 3 happen in the run. What worked is kept only if the whole run ends well.', 20); text(1305, B + 200, '4 and 5: after a compiled module failed, at most 3 rounds in a row.', 20)
gate('may', 170, B + 330, 'may this act be repaired?', '1. it does not say "no repair"\n2. it can be undone\n3. there is a proposal\nA no on 2: a person. A guess\nnever clicks "Send"', 18)
text(560, B + 300, 'What proves a flow', 24)
text(560, B + 350, 'The first good run writes expect.json: the types, at least one\nrow, no empty field, and words that mean a wall. Each later\nproof is checked against it.\n\nA proof run answers no gate: it stops as "waiting" before it\nbuys or sends.', 18)
text(1305, B + 300, 'What heals by itself today', 24)
text(1305, B + 350, 'Steps 1 and 2, always. 3 needs a model key. 4 and 5 need\nAUTO_HEAL, and only main.ts starts them. The worker on this\nMac uses worker.ts, which never does. So a broken flow waits\nfor a person or an agent. A walk is never healed by 4 and 5.', 18)
y = choice('B', 2210, B - 20, 'What to do when a page changes?', 'the cheapest step first, and an agent changes only the act that broke', 'one operation changes. The rest of the flow stays as it was proven', 'a new design breaks many acts: one is healed for each run, 3 in a row', 'record it all again: the acts that still work lose their proof', 'three heals in a row fail: record the chore again (my view)')

# 3. a crash in a flow
Y = max(y, B + 560) + 50
head(Y, '3. The run died in the middle. Where does the next try start?', 'Replay cannot save an open page. The browser is gone, so the flow function runs again from its start, with three records to help.')
D = Y + 140
table(0, D, [360, 640, 860], [
 ('resume record', 'the address and the screens done', 'the next try opens that page. A try that got nowhere drops it'),
 ('acts on record', 'an act nobody can undo: started, done', 'the next try stops there and asks a person'),
 ('code journal', 'each act of an agent\'s own code', 'an act that began and never ended: stop, and ask the agent')], ('record', 'it holds', 'what it does'))
text(0, D + 170, 'A process killed at once writes no resume record: it is written on the way out of a failure. All three are kept 7 days.', 20)

Y = D + 260
head(Y, '4. Patterns')
P = [('Observed state machine', 'The state is what the page shows, not what the\nscript believes. An odd page is an event.', 'src/browser/screens.ts'),
 ('Model behind a gate', 'The model may choose, never commit: no secrets, no\nword that buys, sends or deletes. A list of words\nhas holes: a site in another language.', 'src/browser/repair.ts'),
 ('Fallback ladder', 'Cheap and sure first. Each step runs only when the\none before it failed.', 'src/browser/flow.ts, src/agent/heal.ts'),
 ('Generate and verify', 'A model writes, a compiler, tests and a real run\njudge. Its word alone changes nothing.', 'src/compiler/check.ts, src/workflows/proof.ts')]
Y = patterns(Y + 80, P) + 20
head(Y, '5. Edge case breakdown')
edges(Y + 80, [
 ('What does it cost when a site changes its page?',
  'A kept fix is free. The model is one call for each try, and up to 4 when something lies over the button. The big repair is an agent session, types, tests and a proof run, for one act.'),
 ('Why does a repaired locator count only when the whole run ends well?',
  'A wrong button can take a click too. Only the end of the chore shows that it was the right one.'),
 ('A click landed, then timed out. Which kind of flow may click twice?',
  'An agent\'s own code: an act that threw is tried again. A flow puts a mark on disk before an act that nobody can undo, so its next try asks a person. An act without that mark may run twice.'),
 ('A run stops: the click on "Post" may have gone through. I look, the post is live, and I approve. What now?',
  'It posts again. A yes at this stop means "do this step again", not "it is done". The new try is a new call with a new name, so the mark of the first click is not found. A no ends the run, and the steps after it never run. There is no third answer for "it went out, go on with the next step". The text of the stop only says to check first.\nFix: Add an answer "it is done" that marks the step as done and goes on.'),
 ('A repair worked yesterday, and today the button moves again. Why does the model not help this time?',
  'The old repair is in the way. The worker keeps a repair in two places: the file fixes.json and a memory in its own process. The fix in the file fails and is dropped. Then that memory offers the same old control again. It fails too, the run ends, and the model is never asked. Each later run does the same. A restart of the worker empties the memory, and then the model is asked.\nFix: When a remembered repair fails, forget it and ask the model in the same run.'),
 ('I delete a bad fix with "history repairs --forget". Does the worker stop using it?',
  'No, not before its next restart. The worker reads fixes.json once and then works from its own copy. My command changes only the file. So the worker goes on with the bad fix. When it saves its next repair it writes the whole copy, and the deleted fix is back in the file. The learned screens in screens.json work the same way. To be sure: stop the worker, delete the fix, start the worker.\nFix: Read the file again when it changed, and change only one row under a lock.'),
 ('The worker dies after the click on "Post". The new code calls this act "publish the post". What does the next try do?',
  'It clicks again. The mark on disk names the act by the flow and by its goal, in words. The new code looks for a mark with the new words and finds none. So for the program the act never began. With the old words the next try stops and asks a person. The case is not far away: a new commit restarts the worker, and that same commit can be the one that changed the words.\nFix: Ask a person when the call has any mark that the new code does not know.'),
 ('A list gave 200 rows at its first proof. Now the page changed, and it gives 3. Does the weekly proof fail?',
  'No. The first good run writes down "at least 1 row", not the 200 that it saw. So 3 rows pass, and only an empty list fails. The file expect.json can hold a higher minimum and also a maximum. But code never changes that file after the first time, so I must write the number by hand. Until then a list that is cut short looks healthy every week.\nFix: Keep the row count of the first proof, and warn when a later one has less than half of it.'),
 ('The 3,000,000 model tokens of the day are gone at 15:00, and a button moves. What still works?',
  'A kept fix and the second look, since they use no model. If they do not help, the run fails. Its error speaks of the budget, not of the button. The count starts again at 00:00 UTC. On this Mac nobody is told: only main.ts sends that notice, and the worker runs worker.ts. Two model calls at once can pass the cap a little, since the count is read before a call and written after it.\nFix: Pass the same notice to the model of the worker, and keep the error of the act in the failure.')])
done()
