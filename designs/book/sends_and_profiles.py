#!/usr/bin/env python3
# Devboard page "Architecture/Autobrowse/Sends and profiles": the two hard parts of a call, opened. How a post goes out at most once, and how a profile keeps one browser.
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/sends_and_profiles.py "Architecture/Autobrowse/Sends and profiles"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / '.agents/skills/excalidraw-skill/scripts'))
from board import arrow, box, choice, done, dot, edges, entity, gate, head, mark, patterns, shape, table, text, top

here = 'Architecture/Autobrowse/Sends and profiles'
top(here, 'autobrowse: at most one post, at most one browser', 'A site gives no key against doubles, and Chrome opens a folder in one process only. $name=5 is a setting. A black dot is a pattern, listed at the end.')

# 1. a keyed send
Y = 150
head(Y, '1. A post goes out at most once', 'A post can be live while its answer is lost. So the intent goes to disk before the click, and an unclear end is read back from the site.')
A = Y + 150
entity('rec', 0, A, 'Send (sends/<hash>.json)', 'sendKey: the caller picks it', 'input, started at', 'submitted: true or false', 'verdict: sent, not_sent,', '   unknown, or none yet', 'tries, next: when to ask again', width=380)
r, b = box('known', 470, A - 20, 'the key has a record?', '1. a final verdict: give it back\n2. a live call in this process\n   runs it: unknown, ask in 30 s\n3. submitted, or unknown:\n   read the site\n4. started, never submitted:\n   not_sent, and make its claim\n   file. A process that is still\n   on it stops before its act', width=430); dot(1, 446, A - 44)
r1, b1 = box('send', 1010, A - 20, 'send(key, input)', 'start(key)          submitted = false\n  another process has it? ask in 30 s\nrun the flow or the API leg\n  just before the act:\n    make its claim file. There? stop\n    submitted = true, forced to disk\n  act\nno act was needed?  not_sent\nan answer?          sent\nfailed, not submitted? not_sent\na refusal, 4xx?     not_sent\nelse                read the site'); dot(2, 986, A - 44)
r2, b2 = box('ver', 1620, A - 20, 'read the site, 30 s later', 'rows = our own recent items\na row with the same words, made\n  after the start? sent (less 5 min:\n  the clock of the site may be slow)\nno such row, and the list goes\n  back past the start?  not_sent\nelse: unknown, with a time to\n  ask again. No such list: never'); dot(3, 1596, A - 44); mark('A', r2 - 30, A - 44)
arrow('rec', 'known'); arrow('known', 'send', 'none'); arrow('send', 'ver', 'unclear')
choice('A', 2210, A - 20, 'The answer to a post is lost. Now what?', 'say sent, not_sent or unknown, from the record and a read of our own account', 'no double post by code', 'some stay unknown until a person looks. Each such route needs its own read', ['guess from the words of the error: it sent twice, or dropped a send', 'a fixed timer for the read'], 'a second machine: the record must move to a shared store')
Q = max(b, b1, b2) + 40
text(0, Q, 'It dies ...', 24); table(0, Q + 46, [520, 700], [
 ('before the record is made', 'a new call starts fresh'),
 ('after the record, before submitted', 'not_sent. Safe to send with a new key'),
 ('after submitted, before or in the act', 'the site is read. Nothing is written'),
 ('after the act, before the verdict', 'the same read'),
 ('in the middle of a file write', 'the old or the new record is there: temp file, forced to\ndisk, rename, then the folder. A power cut too')], ('when', 'the next call with this key'))
text(1300, Q, 'Read these with care', 24)
text(1300, Q + 50, 'submitted is set too early on purpose: "maybe sent" costs a read,\n"surely not sent" when it was sent costs a double.\n\nA list that does not reach back to the start, or is sorted by rank,\ncannot prove absence: unknown. So does a route marked as late.\n\nThe hole: a list that is late, and not marked, looks complete. Then\none read says not_sent, and the post is live (Weak today).', 18)

# 2. one browser for each profile
Y = Q + 400
head(Y, '2. One browser for each profile', 'The worker, a command and an explore session all want the same signed-in Chrome folder. Two layers: a gate in the process, Chrome\'s own lock between processes.')
B = Y + 190
shape('call', 'message', 0, B + 40, 'a call')
gate('in', 380, B + 90, 'may it enter?', '1. nobody waits before it\n2. no writer is in\n3. it writes: no readers are in\n   it reads: under 3 readers\nA no: wait in line. With 16\nwaiting: fail now', 18); dot(4, 340, B - 4); mark('C', 420, B - 4)
gate('free', 840, B + 90, 'is the folder free?', 'Parked by us? Use it. Else first\nclose what a dead owner left.\n1. no SingletonLock file, or\n2. its process is dead, or\n3. that process is no browser:\n   the number was used again\nA no: ProfileBusy, and who has\nit. Nothing was opened', 18); dot(5, 800, B - 4); mark('B', 880, B - 4)
r3, b3 = box('open', 1180, B - 20, 'open', 'launch Chrome on the folder\nno first answer in 15 s: close it\nevery 30 s: over RAM / 4?\n  close it. Kill it after 10 s\nafter use: tidy, park for 10 min,\n  2 at most')
arrow('call', 'in'); arrow('in', 'free', 'yes'); arrow('free', 'open', 'yes')
r4, b4 = box('wait', 1640, B - 20, 'ProfileBusy, and the call is queued', 'loop: try once, as a step\n  busy? sleep 15 s, 30 s, 60 s ...\n  5 min over? 503, not sent\na busy try is a stored value,\n  so it uses up no retry', width=440); dot(6, 1616, B - 44)
box('take', 1640, b4 + 40, 'a write may close an explore session', '1. its owner is explore or an agent\n2. nobody holds it, no person drives\n3. idle for 3 min or more\nIts journal stays, so it can go on.', width=440)
y = choice('B', 2210, B - 20, 'What says that a profile is in use?', 'Chrome\'s own lock file. The caller sleeps and tries again', 'no second lock that can disagree with Chrome', 'the check and the launch are two steps. Two processes can both pass: then Chrome\'s lock decides', ['our own lock file: it drifts from Chrome\'s', 'a daemon that holds all browsers: it must always run'], 'profiles shared by two machines (my view)')
y = choice('C', 2210, y + 40, 'How do reads share an account?', 'three tabs of one browser. A write runs alone, first come first served', 'reads run side by side, and writes never starve', 'one long write blocks every read of that account', ['a browser for each read: 300 MB of folder to copy, and forked cookies', 'one line for all: calls wait for no reason'], '"line is full" shows up in the ledgers (my view)')

# patterns
Y = max(y, b4 + 300) + 60
head(Y, '3. Patterns')
P = [('Idempotency key', 'The caller names the write. For 30 days the same name\nnever posts twice.', 'sendKey, src/sites/service.ts'),
 ('Write-ahead intent', '"I am about to" is on disk before the act. If that\nwrite fails, or another has the key, no act.', 'src/browser/attempt.ts'),
 ('Read back', 'Only the site knows. Ask it, and say unknown when\nits answer proves nothing. Also: reconciliation.', 'src/sites/verdict.ts'),
 ('Fair reader-writer lock', 'Many readers or one writer, in the order they came.\nA read never passes a waiting write.', 'src/browser/profile-pool.ts'),
 ('PID lock file', 'The lock names its process. Alive, and really a\nbrowser? Else the lock is stale.', 'src/browser/browsers.ts'),
 ('Durable wait', 'The wait is a sleep in the journal: a restart in the\nmiddle goes on waiting.', 'src/browser/profile-wait.ts')]
Y = patterns(Y + 80, P) + 20
head(Y, '4. Edge case breakdown')
edges(Y + 80, [
 ('The process dies right after the click on "Post". What does the caller get?',
  'submitted was on disk before the click. So the next call reads our recent posts and answers sent, not_sent or unknown. The weak part is the read: a list that is late can say not_sent.'),
 ('Two processes hold one key. How is it posted once, and what breaks on two machines?',
  'Two processes on this Mac: the first makes the record, and the act needs the one claim file of the key. So one of them posts, or none. Two machines: the queue is safe, a claim is fenced. The send records, caps, done acts and profile lock are local, so those break first. A lock from another host does not even count. Move them to the shared database first.'),
 ('A read lands on a login page. Why does it stop and come back as a writer?',
  'Three readers share one browser. If all three signed in, there would be three codes and maybe a lock. As a writer, one signs in alone.'),
 ('The Mac is restored from last night\'s backup. I ask for the key of a post that went out today. What comes back?',
  'not_sent, and that is wrong. The send records are files on this Mac, so the records of today are gone. A key without a record answers "no send under this key", the same as a key that was never used. A new call with that key starts fresh and posts again. The counts of the day are in such a file too, so the caps let more through than they should. Nothing warns me after a restore.\nFix: Answer unknown, not not_sent, for a key that has no record, or keep the send records in the shared database.'),
 ('A new commit lands while a 3 min video upload runs. What happens to the call?',
  'It is cut. Each minute the worker looks for a new commit, checks that it loads, and stops itself. It does not look if calls still run. They get 4 s to end, and the browsers get 4 s to close. After the restart the call is claimed again. With a sendKey and nothing submitted yet, the answer is not_sent. Already submitted: the site is read. So each commit that changes src can cost the long calls of that moment.\nFix: In self-update, stop claiming calls and wait for the running ones, up to some minutes, before the exit signal.'),
 ('I send Anna "Thanks!" on LinkedIn, a week after the same word. This time the page dies at the click. What is the verdict?',
  '"sent", and that can be wrong. After an unclear end the program reads the list of chats and compares my last message to Anna with the new words. That list gives no exact time, and a row without a time counts as new. So the old "Thanks!" is taken for the new one. A post on X has a time, and there only posts from 5 min before the start or later count.\nFix: Answer unknown when the matching row has no time, or note the last message of the chat before the click.'),
 ('One sendKey is used twice, the second time with other words. Which words go out?',
  'Only the first. The key alone finds the record, and the new words are never compared with the old ones. The second call gets "sent" with the link of the first post, and the new post never goes out. No error says so. This holds for 30 days, the life of a record. The old words are in the record, so a check is possible, but there is none.\nFix: Refuse a key whose record holds another route or other words, with a 409.'),
 ('One LinkedIn write takes 3 min, and 3 more LinkedIn calls wait behind it. Can a call for X run?',
  'No. The worker runs 4 calls at once, and a call that waits in line for its profile keeps its place among the 4. So one slow account stops all the others. A wait for a pace slot, up to 120 s, keeps a place too. A profile held by another process is different: that wait is a sleep in the queue, and its place is free. So the queue never fills the line of 16: only 3 can wait.\nFix: Let a call that waits for a profile or a pace slot give its place back, as a busy profile of another process does.'),
 ('A post is queued for Monday, and the Mac stays shut until Tuesday. Does it still go out?',
  'Only if the call names no end. A caller can send "until", the time its day ends. The worker checks it before a write starts, and a late one is not sent: "missed its day". Without "until" the post goes out on Tuesday, after the Mac wakes. The check runs once. A post that passes it at 23:59 and then waits 5 min for its profile goes out after midnight.')])
done()
