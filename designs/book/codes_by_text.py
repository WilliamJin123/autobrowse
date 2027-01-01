#!/usr/bin/env python3
# Devboard page "Architecture/Autobrowse/A code by text": how a texted code gets from the phone into the page, and how two sign-ins share one phone
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/codes_by_text.py "Architecture/Autobrowse/A code by text"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / '.agents/skills/excalidraw-skill/scripts'))
from board import arrow, box, choice, done, dot, edges, entity, head, mark, patterns, shape, table, text, top

here = 'Architecture/Autobrowse/A code by text'
top(here, 'autobrowse: a code by text', 'A site sends six digits to my phone. The program must take the right text, take it once, and type it while the site still waits. A black dot is a pattern, listed at the end.')

# 1. which second step
Y = 150
head(Y, '1. Is a text needed at all?', 'A text is slow, and it needs a phone. The page offers some ways, the login can answer some. The first one in this list that is in both is taken.')
A = Y + 150
e = table(0, A, [60, 290, 480, 420], [
 ('1', 'password', 'the stored login', 'nothing to wait for'),
 ('2', 'seed', 'worked out on this Mac', 'nothing. A code with under 5 s'),
 ('', '', '', 'left waits for the next one'),
 ('3', 'mail', 'the readers of that mailbox, at once', 'seconds'),
 ('4', 'text', 'my phone', 'seconds, and one at a time'),
 ('5', 'passkey', 'a key in our own browser', 'nothing, but some sites refuse it'),
 ('6', '"tap yes"', 'a person, on the phone', 'up to 3 min')], ('', 'way', 'who answers', 'the wait')); mark('A', -54, A + 34)
text(1340, A, 'How often, since November 27', 24)
table(1340, A + 46, [560, 130], [
 ('tries to sign in', '1,350'),
 ('... that typed a code by themselves', '67'),
 ('... and it was a text (the university)', '4'),
 ('... and that text worked', '3'),
 ('codes an agent placed in a form', '440')], ('', 'count'))
text(1340, A + 280, 'Nearly all 440 came by mail. So texts are rare,\nbut without them the university has no way in.', 18)
ya = choice('A', 2120, A - 20, 'A site lets me choose. What do I turn on?', 'a seed. autobrowse can turn it on itself: it reads the seed on the page and stores it', 'no phone, no network, and no line to wait in', 'who steals the login file has both factors. A text would be on another device', ['a text: one phone for all sites, one at a time', 'a passkey only: Google refused ours more than once'], 'a site offers only a text', mine=True)

# 2. the way of a text
Y = max(e, A + 370, ya) + 60
head(Y, '2. The way of one text', 'No server and no vendor. The iPhone gives each text to this Mac, and the program reads the file that Messages keeps.')
B = Y + 150
shape('site', 'internet', 0, B, 'the site'); shape('ph', 'phone', 420, B - 10, 'my iPhone'); shape('db', 'database', 800, B - 10, 'chat.db', width=170, height=130); shape('rd', 'worker', 1240, B, 'the reader', width=200); shape('fld', 'window', 1700, B, 'the code box', width=220, height=110)
arrow('site', 'ph', 'a text'); arrow('ph', 'db', 'forwards'); arrow('db', 'rd', 'each 3 s'); arrow('rd', 'fld', 'types it'); mark('B', 396, B - 34); dot(1, 1216, B - 24)
text(400, B + 172, 'Settings, Messages,\nText Message Forwarding:\nthis Mac is on.', 18)
text(760, B + 150, 'The file of the Messages app.\nmacOS lets a program read it\nonly after a person says yes\nonce: Full Disk Access.', 18)
text(1200, B + 150, 'Read only. Texts to me, newer\nthan the ask, 50 at most. Newer\nmacOS packs the words in a\nbinary field: it unpacks that.', 18)
text(1660, B + 150, 'The model never sees the code.\nIt says "place github.code", and\nthe program fills the box.', 18)
shape('tw', 'ghost', 800, B + 290, 'Twilio, Linq', width=210, height=80); arrow('tw', 'rd', dash=True)
text(400, B + 290, 'Rented numbers, read over an API.\nThe code is there, and off: there\nis no such number today.', 18)
yb = choice('B', 2120, B - 20, 'Where is a text read?', 'on my own phone, through the Mac beside it', 'a real mobile number, and nothing to pay', 'one number, and it needs this Mac awake', ['a rented number over an API: many sites refuse those (my view)', 'a person reads the phone: every run at night stops'], 'the workers move to a server, or a second person signs in: each needs a number of their own')

# 3. whose code
Y = max(B + 400, yb) + 60
head(Y, '3. Whose code is it?', '"G-123456 is your Google verification code" names no account. Two sign-ins that ask in the same second could not tell their texts apart.')
C = Y + 150
S = [('k1', 'lock the phone', 'mkdir of a folder named\nafter the number. It works\nfor one process. The others\nwait, 10 min at most'), ('k2', 'ask for it', 'note the time, then press\n"send the code"'), ('k3', 'look, each 3 s', 'for 90 s, at the texts\nthat came after the ask'), ('k4', 'pick one', 'newest first. Has it a code?\nWas that code typed\nbefore? Then the next one'), ('k5', 'type, let go', 'mark it as typed. Fill the\nbox. Remove the folder')]
for i, (k, t, d) in enumerate(S):
    box(k, i * 425, C, t, d, width=345, height=175)
    if i: arrow(S[i - 1][0], k)
dot(2, -24, C - 24); dot(3, 826, C - 24); dot(4, 1251, C - 24); mark('C', 315, C - 24)
D = C + 225
text(0, D, 'Two sign-ins at Google, one phone', 24)
t1 = table(0, D + 46, [130, 330, 330], [
 ('10:00:00', 'has the lock, asks', ''),
 ('10:00:02', '', 'waits for the folder'),
 ('10:00:09', 'G-111222. Types it', ''),
 ('10:00:12', '', 'has the lock, asks'),
 ('10:00:13', '', 'G-111222 again: skipped'),
 ('10:00:18', '', 'G-333444. Types it')], ('', 'A', 'B'))
text(870, D, 'Where are the digits in the text?', 24)
text(870, D + 46, '1. letters, a dash, 4 to 8 digits: G-123456\n2. 4 to 8 digits near the word "code"\n3. some letter codes, by their own pattern\n4. any 6 to 8 digits', 20)
text(870, D + 160, 'Who sent it is not checked: a text comes from\na short number that means nothing. For a mail the\nsender and the subject do count.', 18)
text(1490, D, 'It goes wrong', 24)
t2 = table(1490, D + 46, [250, 350], [
 ('no text in 90 s', 'the try fails. The next'),
 ('', 'one waits 1 min, then 3'),
 ('a wrong code', 'the site asks again. 3'),
 ('', 'codes for one try'),
 ('the holder dies', 'its folder is taken over'),
 ('', 'when it is 5 min old'),
 ('6 fails in a day', 'a person, for 24 h')], ('what', 'then'))
yc = choice('C', 2120, C - 20, 'How do two sign-ins share one phone?', 'one at a time for each number or mailbox, with a folder as the lock', 'it works between processes, with no server', 'a slow sign-in holds up all others that need a text', ['find the owner by the words: the text names no account', 'a number for each account: money, and the sites may refuse it'], 'more than one Mac signs in: then the lock must be in the shared database')

# 4. bank
Y = max(t1, t2, yc) + 60
head(Y, '4. The text of the bank', 'A card payment can ask for one too. The same reader, with a tighter rule, since this code moves money.')
F = Y + 140
T4 = [('b1', 'a person says yes', 'to this payment, or a\nstanding yes with a limit'), ('b2', 'the card is typed', 'by name, card.number.\nThe time is noted'), ('b3', 'card.code', 'only in this session, up\nto 10 min after the card.\nOnly digits, only newer'), ('b4', 'the box of the bank', 'any site may have it: it is\na frame of the bank, inside\nthe page of the shop')]
for i, (k, t, d) in enumerate(T4):
    box(k, i * 425, F, t, d, width=345, height=165)
    if i: arrow(T4[i - 1][0], k)
text(1740, F, 'Weak today', 24)
text(1740, F + 46, '- Two processes that wait for a dead lock can both take\n  it. Then two sign-ins ask at once.\n- With two numbers, the second is read only after the\n  first gave nothing for 90 s. Mail readers race, texts\n  do not. Today there is one number.\n- A text from a friend with 6 digits in it can be picked.\n  The site says no, and the next one is tried.', 18)

Y = F + 300
head(Y, '5. Patterns')
P = [('One shape for all readers', 'Gmail, a phone and Twilio all answer "the messages\nsince ...". The rest of the code knows none of them.', 'MessageReader, src/auth/codes.ts'),
 ('One holder at a time', 'mkdir fails when the folder is there, so the disk\ndecides who is first.', 'inboxLock, src/auth/codes.ts'),
 ('A starting line in time', 'Only what came after the ask counts. The code of an\nhour ago is out.', 'since, src/auth/login.ts'),
 ('Used once', 'A hash of each typed code, for one hour, in a file that\nall processes read. Never the code.', 'codes-typed.json')]
Y = patterns(Y + 80, P) + 20
head(Y, '6. Edge case breakdown')
edges(Y + 80, [
 ('The first code was wrong and the site sends a second one. Why is the first not typed again?',
  'A hash of each typed code is kept for an hour. The next look goes past it, to the next text. So a site that sends a code late cannot make us type the old one two times.'),
 ('A sign-in dies while it holds the lock. Who notices, and when?',
  'The next one that waits. It sees that the folder is over 5 min old, and takes it. So the wait is 5 min at most, and nobody has to clean up. The weak part: two that wait can both take it.'),
 ('Why is the lock on the phone number, and not on the site?',
  'The texts of all sites come to one phone, and a text may name no site. With a lock for each site, a bank and a shop could still ask at once, and one would type the code of the other.'),
 ('My bank writes: "Your code for card ending 4821 is 993311". Which number is typed?',
  '4821, and that is wrong. The program takes the first 4 to 8 digits that come after the word "code". Here these are the last digits of the card. The bank says no. The text is used up then, so the next ask waits for a newer text. The same happens with "993311 is your code for card ending 4821". It goes well when no other number follows the word "code". No rule skips the number of a card.\nFix: Skip digits after "ending" or "card", and take the longest number near the word "code".'),
 ('A Google sign-in and a card payment wait for a text in the same minute. Can the codes get mixed up?',
  'Yes. A sign-in locks the phone, but the reader for the bank does not look at that lock. It takes the newest text with 4 to 8 digits that came after the card. "G-123456" counts too. It also does not mark a code as typed. So the box of the bank can get the code of Google, and the sign-in can type the code of the bank. The lock keeps only sign-ins apart.\nFix: Let the bank reader take the lock of the phone and use the file of typed codes.'),
 ('The Mac sleeps for 6 min while sign-in A holds the phone and B waits. What happens when it wakes?',
  'B takes the phone from A, though A is alive. Only the age of the folder counts, and over 5 min means dead. Nobody asks if the process still runs, although its number is in the folder. When A ends, it removes the folder, which is now the one of B. So a third sign-in can enter while B still waits for its text. Then two ask at once, and one can type the code of the other.\nFix: Ask if the process in the folder is alive, and remove the folder only when it is still one\'s own.'),
 ('macOS takes back Full Disk Access after an update. Who notices that texts cannot be read?',
  'Nobody, until a site asks for a text. Only setup and the list of things that I owe check this permission. The sign-in still offers "text", since it looks only for a phone number in the settings. Then the first look at chat.db fails, and the try ends at once, not after 90 s. The error names sqlite3, not the permission. I am told when the failed tries reach the cap of the day.\nFix: Turn this error into one that names Full Disk Access, and tell me the first time.'),
 ('A text comes 3 min late, when the second try already runs. Is the old code typed?',
  'Yes. Only the time counts: the text must be newer than the start of the sign-in, and the late one is newer than the second start. It is not marked as typed, since the first try never saw it. So the old code goes into the box, and the site says no. Then the next text is taken. One try may type 3 codes, so there is room for the right one. The text itself does not say which ask it answers.'),
 ('Ten commands want a text at the same time. Who goes first, and how many get a turn?',
  'Nobody can say who is first: there is no line. Each one tries to make the folder once a second, and the first that finds it gone gets the phone. When each needs 10 s, all ten are through in about 2 min. When no text comes, each one holds the phone for 90 s. Then 7 get a turn in the 10 min that one waits, and 3 give up: "another sign-in has held this inbox\'s codes for too long".')])
done()
