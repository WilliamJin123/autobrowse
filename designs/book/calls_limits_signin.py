#!/usr/bin/env python3
# Devboard page "Architecture/Autobrowse/Calls, limits, sign-in": how a site call picks the API or the browser, stays inside the limits of the account, and gets signed in.
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/calls_limits_signin.py "Architecture/Autobrowse/Calls, limits, sign-in"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / '.agents/skills/excalidraw-skill/scripts'))
from board import arrow, box, choice, done, dot, edges, entity, gate, head, mark, patterns, shape, table, text, top

here = 'Architecture/Autobrowse/Calls, limits, sign-in'
top(here, 'autobrowse: calls, limits, sign-in', 'The account is the scarce thing. Too many visits get it limited, so each call asks first, and each sign-in that fails makes the next one wait.')

# 1. API or browser
Y = 150
head(Y, '1. API or browser, picked before the call', 'A site\'s API can be missing, over its quota or down. The page still works, but it is slow and paced.')
A = Y + 150
shape('call', 'message', 0, A + 40, 'GET /me/posts')
gate('cache', 370, A + 90, 'known already?', 'a GET, 60 s old at most (3\nroutes: 1 h), or the same GET\nis on its way now: share it.\nA write clears what is\nkept for that account', 18); dot(1, 330, A - 4)
gate('api', 800, A + 90, 'may the API do it?', '1. the route has an API way, and\n   does not prefer the browser\n2. the token has its grants\n3. the breakers are closed: day of\n   the app, quota of the route, faults\nA no: the browser. No browser way:\n501. A write, fault breaker open: 503', 18); dot(2, 760, A - 4)
arrow('call', 'cache'); arrow('cache', 'api', 'no')
r, b = box('brk', 1180, A - 20, 'a breaker', '5 faults in a row on a route:\n  open 30 s, then x 2, up to 15 min\nafter that, one call is the probe.\n  The others wait 5 s. Only its own\n  fault opens it again\nany answer closes it\na 429: open until the time the API\n  gives, 30 s at least. It gives none:\n  the token until 00:00 UTC, a route\n  with no browser way 15 min', width=440); arrow('brk', 'api')
text(1680, A - 20, 'A 429 in the middle of a read:\nthe same call goes on in the\nbrowser. The caller sees only\nthe answer.\n\nA write that got the 429 ends:\nrefused, so nothing was posted.\nThe next write uses the browser.\n\nAfter 5 faults a write gets 503\nand the seconds. A call that\nfailed may have posted, so the\nbrowser could make a double.', 18)
y = choice('A', 2210, A - 20, 'Where do the cache and the breakers live?', 'in the memory of the worker. The counts of the day are in one local file', 'nothing to run, and a restart clears a wrong breaker', 'a restart forgets that an API is down. Two processes share neither', 'the libraries cockatiel or opossum: they hide the time it opens again, and the caller needs it', 'it runs on a server: the state goes to Postgres')
mark('A', r - 30, A - 44)

# 2. may the account act now
Y = max(b, A + 330, y) + 60
head(Y, '2. May the account act now?', 'Asked before anything is sent. Each no is a 429 with the seconds to wait. A pace slot is only for the browser way.')
B = Y + 150
entity('day', 0, B, 'Bucket (caps.json)', 'site, account, bucket', 'used: acts since 00:00 UTC', 'tried: every try', 'held until, and its step', 'next free slot: per account', width=340)
gate('may', 660, B + 90, 'may it act?', '1. the account is not held\n2. its pace slot is under $wait=120 s away\n3. no bucket of the call is held\n4. used + n <= $cap (connect 20, message 25)\n5. tried + n <= $cap x 1.25 for acts,\n   x 1.5 for reads', 18); dot(3, 620, B - 4); arrow('day', 'may')
r, b = box('settle', 1180, B - 20, 'then the count is settled', 'worked               used stays\nalready there        a try, not a use\nfailed on the site   used back, tried stays\nnever got there      both back, slot free\nsite took it back    held 1, 3, 8, 12 h\naccount banned       all held, from 12 h', width=560); dot(4, 1156, B - 44); arrow('may', 'settle', 'yes, count it')
text(1180, b + 20, 'Pace is asked before the count, so a refusal costs no quota.\nused and tried are two numbers, so a failing loop cannot\nbang on the site all day "for free".\n\nThe day is a UTC day, not the last 24 h. So around midnight two\ndays of connects (40) can go out in about 13 min (Weak today).', 18)
y = choice('B', 2210, B - 20, 'How is the limit of an account counted?', 'a bucket for each kind of act, with its own cap, and two counts: used and tried', 'a failed try gives its use back, but tries still have an end', 'one local file under a lock: a second machine sees none of it', 'one number for each site: one kind of act eats the day of all others', 'a second worker', mine=True)
mark('B', 330, B - 24)

# 3. sign-in
Y = max(b + 200, B + 330, y) + 60
head(Y, '3. It signs in by itself', 'A flow notices a login page when it opens an address. It signs in, opens the address again, and goes on. After a click it does not look.')
C = Y + 150
S = [('s1', 'login page seen', 'a shared read stops and\ncomes back alone, so one\ncall signs in, not three'), ('s2', 'is it on hold?', 'a short hold: try later.\nA strict one, 24 h: a\nperson signs in'), ('s3', 'its own password', 'credvault fills it in. The\nmodel never sees it. Or the\nGoogle, GitHub button'), ('s4', 'second step', 'one kind: seed, mail or text.\nThe readers of one mailbox\nrace for the code'), ('s5', 'only a person can', 'once more with a window\nand a note on the screen,\nfor up to 5 min')]
for i, (k, t, d) in enumerate(S):
    x = i * 425; box(k, x, C, t, d, width=345, height=165)
    if i: arrow(S[i - 1][0], k)
mark('C', 1165, C - 24); dot(5, 1251, C - 24)
D = C + 215
text(0, D, 'It failed: how long is the next one held?', 24)
table(0, D + 46, [420, 760], [
 ('wrong password, or locked', 'at once: a person is told, and no try for 24 h. More could lock it'),
 ('no proof that it worked', '10, then 30 min. The third in a day: 24 h, and a person'),
 ('no code came', '1, 3, 5, 10, 30 min. The sixth in a day: 24 h, and a person')], ('what happened', 'the hold'))
text(1275, D, 'It worked: the sign-in is backed up', 24)
text(1275, D + 50, 'Cookies and storage, sealed, go to S3 as a new version: about 8 KB,\nnot a folder of gigabytes. One pointer names the newest and its holder.\nThe pointer moves only if nobody moved it first.', 18); dot(6, 1225, D + 46)
y = choice('C', 2210, C - 20, 'How is a sign-in written?', 'as a walk in data, with shared steps for passwords, codes and second steps', 'a new page is one more screen', 'the hard decisions are still code. A repair may add one screen per site a day, and stops after 2 that fail in 7 days', 'code, or a form description, for each site: each new page was a code change')

Y = max(D + 250, y) + 60
head(Y, '4. Patterns')
P = [('Read cache, one flight', 'Two equal reads at once share one call. A read that\ncrosses a write of its account keeps nothing.', 'src/sites/call-cache.ts'),
 ('Circuit breaker, one probe', 'Stop asking a thing that is down. Then one call\ntests it, not all of them.', 'src/sites/breaker.ts'),
 ('Pace and quota', 'A gap between acts, and a cap for the day. Both are\nasked before the act.', 'src/sites/caps.ts'),
 ('Retry budget', 'Tries have their own cap, a bit over the cap of uses.', 'tried, src/sites/caps.ts'),
 ('First answer wins', 'The readers of one mailbox race for a code. One\nsign-in at a time asks one inbox.', 'src/mail/race.ts, src/auth/codes.ts'),
 ('Compare and swap', 'The pointer moves only if its tag is still the one\nyou read. No lock server.', 'src/authbridge/store.ts')]
Y = patterns(Y + 80, P) + 20
head(Y, '5. Edge case breakdown')
edges(Y + 80, [
 ('LinkedIn\'s API is down for an hour. What happens to reads, and to posts?',
  'After 5 faults, reads go to the paced browser. Posts get 503 with the seconds to wait: the call that failed may have posted. (A 429 is another thing: refused, so the next post may use the browser.) The pace fills up next: a slot more than 120 s away is a 429. A restart of the worker closes the breaker and pays the 5 faults again.'),
 ('Traffic grows ten times. What breaks first?',
  'The account, not the queue: 650 calls a day is nothing for Postgres. Caps and pace refuse first, then the 3 readers, then memory. More accounts scale. More workers on one account do not.'),
 ('Why does a wrong password wait 24 h, and a missing code only a minute?',
  'A wrong password will be wrong again, and more tries can lock the account. A code was only late.'),
 ('LinkedIn\'s API does not fail, it hangs. How long does one read wait, and when does the browser take over?',
  'About 90 s: 3 tries of 30 s each. A read that counts for a cap then ends with an error. Any other read is tried up to 4 times, so it takes about 6 min. A hang is one fault for each call, and the browser takes over after 5 faults in a row. So some slow reads come first. A post waits only once, for 30 s. It may have gone through, so with a sendKey the site is read.'),
 ('limits.json says 5 connects a day, not 20. I edit the file and lose a comma. Which cap counts now?',
  '5, until the worker restarts. Then it is 20 again. The worker keeps the last file that it could read, so a broken edit changes nothing at first. After a restart there is no last good file, and the caps in the code count. One line in the error log is the only sign. Each new commit restarts the worker, so this can come soon. The command "limits set" checks the number and never writes a broken file.\nFix: With a broken file and no last good one, refuse the capped calls, as a broken caps.json does.'),
 ('Someone copies my refresh token for X, the long-lived key to the account. Can I cut it off from here?',
  'No. The command "site revoke" needs an address where the site ends the access, and in the code only TikTok has one. For X it answers 501, and I must remove the app on x.com by hand. One sign can show the theft: X gives a new token at each use. If the thief uses it first, mine is refused. The program then asks for a new consent by itself, as for any refused token.\nFix: Add the address that ends the access to X and to the other sites that have one.'),
 ('A page that only looks like GitHub asks for my password. Does the program type it there?',
  'It can. Since December 6 a stored password may go on any host. The check of the name refused good sign-ins, since some companies sign in under another name. Two things are left. Each typed password is a line in the audit log, with the address of the page. And a canary, a false login that I store as bait, is never typed. So I can find a leak later, but nothing stops it before.'),
 ('This Mac is lost. Can a new Mac open the sealed sign-ins in S3, and what is missing?',
  'Yes. The key that opens them is also in SSM, the secret store of my AWS account. So I sign in to AWS and run "authbridge restore" for each profile. The new Mac is then the holder. A copy is from the last sign-in, or from the last daily save. What is missing are the files of the old Mac: caps, holds and send records. So the new Mac counts from zero and has forgotten each hold.')])
done()
