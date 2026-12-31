#!/usr/bin/env python3
# Devboard page "Architecture/Autobrowse/Tables": states, API, settings, failures, code, weak spots, answers. Look things up here
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/tables.py "Architecture/Autobrowse/Tables"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / '.agents/skills/excalidraw-skill/scripts'))
from board import answers, choices, done, head, table, text, top

top('Architecture/Autobrowse/Tables', 'autobrowse: tables', 'To look things up. The pictures are on the other pages.')

Y = 150
head(Y, 'States')
a = table(0, Y + 70, [330, 960], [
 ('a workflow run', 'running -> waiting (a gate, a person) -> running -> done, failed, rejected'),
 ('', 'any -> paused -> back. The step in flight ends first'),
 ('a send', 'started -> submitted -> sent, not_sent, unknown. Only unknown can change'),
 ('a breaker', 'closed -> open -> one probe -> closed, or open for twice as long'),
 ('a sign-in', 'free -> held 1 to 30 min -> held 24 h, ask a person')], ('what', 'its states'))
table(1340, Y + 70, [330, 900], [
 ('a profile', 'idle, 1 to 3 readers, or 1 writer. Its browser: live, parked, closed'),
 ('a repaired sign-in screen', 'trial -> kept when a sign-in passed it, dropped when one failed'),
 ('a bucket', 'free -> held 1, 3, 8, 12 h as the site takes acts back'),
 ('an explore session', 'open -> closed by stop, or idle: 10 min, 40 when paused'),
 ('a backed-up sign-in', 'version n -> n + 1. Its pointer names one holder')], ('what', 'its states'))

Y = a + 60
head(Y, 'Commands, and code')
a = table(0, Y + 70, [560, 580], [
 ('autobrowse site call x POST /2/tweets', 'One call, in the shape of the site\'s API'),
 ('autobrowse explore <site>', 'Work a page, and record it'),
 ('autobrowse task < goal.json', 'An agent does a chore'),
 ('autobrowse run <workflow> <key>', 'Run a compiled chore'),
 ('autobrowse login <site>', 'Sign in now'),
 ('autobrowse runs', 'What ran, newest first')], ('command', 'what it does'))
table(1340, Y + 70, [480, 700], [
 ('src/sites/facade.ts, caps.ts', 'Way, breakers, counts, pace'),
 ('src/sites/service.ts, verdict.ts', 'Sends, and the read that proves them'),
 ('src/browser/flow.ts, screens.ts', 'Runs a flow, repairs an act, the walk loop'),
 ('src/browser/profile-pool.ts', 'Readers and writers of a profile'),
 ('src/auth/login.ts, codes.ts', 'Sign-in, codes, holds'),
 ('src/compiler, src/agent/heal.ts', 'Recording to code, and its repair'),
 ('src/browser/live-view.ts', 'Frames to the hub')], ('file', 'what it holds'))

Y = a + 95
head(Y, 'Settings', '$: can be set. The rest is fixed in the code.')
a = table(0, Y + 100, [400, 190, 540], [
 ('$BROWSER_KEEP_MINUTES, _MAX', '10 min, 2', 'A parked browser, and how many'),
 ('$AUTOBROWSE_BROWSER_CAP_MB', 'RAM / 4', '2 to 6 GB. Over it the browser is closed'),
 ('$LLM_DAILY_TOKENS', '3,000,000', 'In a UTC day. Claude Code sessions do not count'),
 ('$AUTO_HEAL', 'off', 'Repair the source after a failed run'),
 ('$caps, $pace', 'per site', 'limits.json changes them'),
 ('$LIVE_VIEW_SCALE', '2', 'Sharper frames, more CPU: 1.25 cores')], ('name', 'default', 'what it does'))
table(1340, Y + 100, [400, 230, 560], [
 ('calls at once', '4', 'One worker'),
 ('readers, line', '3, 16', 'For each profile'),
 ('wait for a profile in use', '5 min', '15, 30, then 60 s apart: about 6 in all'),
 ('wait for a pace slot', '120 s', 'Further away: 429. limits.json changes it'),
 ('wait for a person', '5 min', 'At a sign-in'),
 ('take an idle explore', '3 min', 'Only a write may'),
 ('a control on a page', '15 s', 'Then repair starts'),
 ('read cache', '60 s', '3 routes: 1 h. 2,000 answers, 64 MB'),
 ('pace of LinkedIn', '10 to 30 s', 'X 5 to 15, Instagram 8 to 20, Reddit 20 to 60'),
 ('read after a send', '30 s', 'Not sure: again in 30 min. Failed: 10. Held: 1 h')], ('fixed', 'now', ''))

Y = a + 200
head(Y, 'When something fails')
a = table(0, Y + 70, [430, 780], [
 ('The worker dies', 'After 60 s another claim replays the journal and goes on'),
 ('It dies in the middle of a post', 'The next call only reads the account'),
 ('A site\'s API is down', '5 faults, then reads use the browser. Writes get 503'),
 ('The API says 429', 'A read goes on in the browser, in the same call. A write is refused'),
 ('The page says: account limited', 'Every call of the account waits: 1 h, or 12 h for a ban')], ('what', 'then'))
table(1340, Y + 70, [430, 820], [
 ('A button moved', 'Kept fix, second look, model. An act nobody can undo: a person'),
 ('The network drops', 'A step of a workflow: again, or a person. A post: not sent, or read back'),
 ('A token is refused', 'It is made again, and the call tries once more'),
 ('A browser eats the memory', 'Its addresses are logged, then it is closed'),
 ('A bad commit', 'It is loaded in a second process first. The old worker stays')], ('what', 'then'))

Y = a + 60
head(Y, 'More choices')
a = choices(Y + 70, [
 ('How is a sign-in backed up and moved?', 'cookies and storage, sealed, as versions in S3, with one pointer', '8 KB, not gigabytes, and no lock server', 'only for Chrome. The loser of a race is stored, but not named', ['a copy of the folder: only from Mac to Mac', 'hosted browsers: they cost money']),
 (('How does a chore become code?', 'by rules, from a recording. A model may tidy it, then types and tests judge', 'the same recording gives the same code', 'the rules must know every kind of act', 'a model writes it all: other code each time'), dict(mine=True))])

Y = a
head(Y, 'Weak today', 'What I would work on next.')
a = table(0, Y + 100, [620, 1300], [
 ('A late list can say not_sent', 'One read settles it. A late list that is not marked so hides a live post, and the caller sends again'),
 ('The day of a cap is a UTC day', '20 connects before 00:00 UTC and 20 after it: 40 in about 13 min. A count of the last 24 h would close it'),
 ('No limit on the wait in line for a profile', 'In one worker a call waits behind a long write for as long as it takes. Only the 17th in line is told no'),
 ('The big repair never starts by itself', 'Only main.ts starts it. This Mac runs worker.ts, so a broken flow waits for someone'),
 ('A post from the command line has no key', 'Run it again after a lost answer, and it posts again. Only a call with a sendKey is read back'),
 ('A click that landed, then timed out', 'In an agent\'s own code it counts as a miss, and is tried again. A flow does so for acts it does not mark'),
 ('The model can end a walk', 'When it says "this is the goal", the walk ends. Only a sign-in is checked after that'),
 ('One Mac', 'Sends, caps, done acts and the profile lock are local files. A second machine sees none of them')], ('what', 'why it matters'))

answers(a + 60,
 ('Sends and profiles', [
  ('The process dies after the click on "Post"', 'submitted was on disk before the click. So the next call reads our recent posts and answers sent, not_sent or unknown. The weak part is the read: a list that is late can say not_sent.'),
  ('Two processes, or two machines', 'Two processes on this Mac: the first makes the record, and the act needs the one claim file of the key. So one of them posts, or none. Two machines: the queue is safe, a claim is fenced. The send records, caps, done acts and profile lock are local, so those break first. A lock from another host does not even count. Move them to the shared database first.'),
  ('A read on a login page', 'Three readers share one browser. If all three signed in, there would be three codes and maybe a lock. As a writer, one signs in alone.')]),
 ('Replay and heal', [
  ('A site changes its page', 'A kept fix is free. The model is one call for each try. The big repair is an agent session, types, tests and a proof run, for one act.'),
  ('Why wait for the end of the run', 'A wrong button can take a click too. Only the end of the chore shows that it was the right one.'),
  ('A click that may happen twice', 'An agent\'s own code: an act that threw is tried again. A flow puts a mark on disk before an act that nobody can undo, so its next try asks a person. An act without that mark may run twice.')]),
 ('Calls, limits, sign-in', [
  ('LinkedIn\'s API is down for an hour', 'After 5 faults, reads go to the paced browser. Posts get 503 with the seconds to wait: the call that failed may have posted. (A 429 is another thing: refused, so the next post may use the browser.) The pace fills up next: a slot more than 120 s away is a 429. A restart of the worker closes the breaker and pays the 5 faults again.'),
  ('Ten times the traffic', 'The account, not the queue: 650 calls a day is nothing for Postgres. Caps and pace refuse first, then the 3 readers, then memory. More accounts scale. More workers on one account do not.'),
  ('24 h for a password, a minute for a code', 'A wrong password will be wrong again, and more tries can lock the account. A code was only late.')]),
 ('A code by text', [
  ('The first code is not typed again', 'A hash of each typed code is kept for an hour. The next look goes past it, to the next text. So a site that sends a code late cannot make us type the old one two times.'),
  ('A sign-in dies with the lock', 'The next one that waits. It sees that the folder is over 5 min old, and takes it. So the wait is 5 min at most, and nobody has to clean up. The weak part: two that wait can both take it.'),
  ('The lock is on the number', 'The texts of all sites come to one phone, and a text may name no site. With a lock for each site, a bank and a shop could still ask at once, and one would type the code of the other.')]))
done()
