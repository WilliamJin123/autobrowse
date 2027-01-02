#!/usr/bin/env python3
# Devboard page "Architecture/Autobrowse/Runs through durable": how queued work gets from a caller to the worker, and what never goes through the queue. The claim, lease and replay themselves: durable's page "One run, one writer".
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/runs_through_durable.py "Architecture/Autobrowse/Runs through durable"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / '.agents/skills/excalidraw-skill/scripts'))
from board import arrow, box, choices, done, dot, edges, flow, head, mark, patterns, shape, table, text, top

top('Architecture/Autobrowse/Runs through durable', 'autobrowse: how its queued work runs through durable', 'With the setting runtime: door, as on this Mac. A user of the npm package has one SQLite file in place of durable. A black dot is a pattern, listed at the end.')

# 1. the two halves
Y = 150
head(Y, '1. A caller puts a row in. The worker takes it out', 'They never talk to each other. The caller uses HTTP, the worker uses SQL, and they meet in one Postgres table.')
A = Y + 150
shape('cli', 'terminal', 60, A + 100, 'autobrowse'); text(0, A + 240, 'run, status, approve,\npause, job start', 18)
shape('wv', 'search', 60, A + 360, 'Weaver'); text(0, A + 470, 'my research tool. It reads\npages through sites/call', 18)

shape('zd', 'zone', 430, A, 'durable', width=1210, height=830)
r, b = box('door', 480, A + 80, 'durable-door, 127.0.0.1:4780', 'POST /sites/call/send\nPOST /Compiled/<workflow>%2F<key>/run\n\nmay this token send this? No: 403\ninsert the row. A row with the same\n  idempotency-key? Keep the old one\nNOTIFY rt_wake\n/send:  answer 202 and the run id\nelse:   wait for rt_done, then answer'); dot(1, 456, A + 56)
arrow('cli', 'door', 'HTTP'); arrow('wv', 'door', 'HTTP')
shape('pg', 'database', 1350, A + 190, 'Postgres\nrt.invocations', width=210, height=210); arrow('door', 'pg', 'row in, end out', both=True)
shape('clk', 'clock', 560, A + 490, 'every 30 s'); arrow('clk', 'pg', 'a row for a due tick', via=(1180, A + 530))
text(700, A + 570, 'disk: every 15 min. Old traces, shots and profiles.\nprobe, upstream: every 6 h, each does what is a week old.', 18)
shape('host', 'service', 520, A + 690, 'durable-host', width=200, height=80); mark('B', 496, A + 666)

shape('zw', 'zone', 1900, A, 'autobrowse: one worker process', width=640, height=830)
r, b = box('disp', 1950, A + 80, 'Dispatcher', 'wait for rt_wake, or 1 s\nclaim up to 4 - running rows:\n  the service is one of mine\n  no pause on it, or on autobrowse\n  it is due, or its lease ran out\n  no other row holds its key', width=540); dot(2, 1926, A + 56); mark('A', 2460, A + 56)
box('turn', 1950, b + 60, 'runTurn, for each row', 'read the journal, call the handler\na step with a result: give it back\na new step: run it, store the result\neach 20 s: renew the lease of 60 s\nat the end: store it, NOTIFY rt_done', width=540); arrow('disp', 'turn')
arrow('pg', 'disp', 'claim'); arrow('turn', 'pg', 'each step')
arrow('host', 'zw', 'starts it', via=(1300, A + 730))
text(760, A + 755, 'and again 10 s after it exits', 18)
shape('chr', 'browser', 2700, A + 440, 'Chrome, headless', width=220, height=130); shape('site', 'internet', 3060, A + 450, 'the site'); arrow('turn', 'chr', 'drives'); arrow('chr', 'site')
text(2640, A + 100, 'Dec 21 to Jan 1: 1,246 rows.\n1,088 were upkeep, 12 were site calls,\n6 were workflow runs with 13 steps.\nThe rest: status reads and events.\n\nA site call starts 0.02 s after the\nsend (median).', 18)
text(2640, A + 650, 'A workflow run or a site call gets the\nsame code here as from the terminal:\nfacade, profile lock, caps, ledgers.', 18)

# 2. a workflow run
Y = A + 920
head(Y, '2. One workflow run is a chain of short rows', 'So a run that waits for my yes holds no process, no place and no lease.')
B = Y + 130
flow('w', B, 'run x-post jan-1', 'The object Compiled, key x-post/jan-1.\nPlan, results and gate are in rt.state\nunder that key.', ['run\nkeep the plan, send step 1', 'step, seq 1\nopens the page, fills it in', 'step, seq 2\nasks me: post it?', 'approve\nkeep my yes, send a step', 'step, seq 3\nfinds the yes, and posts'], {1: 4, 3: 3})
text(1450, B + 116, 'The question is stored, the row ends.\nNo row is open until I answer.', 18)
C = B + 200
r, b = box('st', 440, C, 'step({gen, seq})', 'gen is old?   the run was started again: return\nseq is old?   a newer step was sent: return\npaused, or ended?  return\nresult = do the next step of the workflow\n  fails: again after 1 s, 2 s ... 5 min,\n  300 times, so for about a day\nkeep the result\nsend step({gen, seq + 1})'); mark('C', r - 30, C - 24)
text(1060, C + 10, 'One key, one writer', 24); text(1060, C + 54, 'Two rows of one key never run side by side. So pause,\napprove and reset wait for the step in hand, and no longer.\nstatus only reads: it takes no lock.', 18); dot(3, 1012, C + 6)
text(1060, C + 150, 'The chain does not break', 24); text(1060, C + 194, 'The next row and the end of this one are one commit. A crash\nbefore it: this step runs again. After it: the next row is there.', 18); dot(4, 1012, C + 146)
text(1780, C + 10, 'Why not one long row?', 24); text(1780, C + 54, 'A row that sleeps has its steps in the journal, and new code must\nask for the same steps in the same order. I ship code each day.\nA state under a name does not care: after days at a gate, the\nnext step runs with the code of that day.', 18)
text(1780, C + 170, 'The event rows', 24); text(1780, C + 214, 'Each move of a run also sends one row to Runs, the list that\n`autobrowse status` and the web page read.', 18)

# 3. three ways
Y = C + 350
head(Y, '3. Three ways to run autobrowse. Only the first is this queue', 'All three share the files of this Mac: one Chrome for each profile, the caps of the day, and the record of each keyed send.')
D = table(0, Y + 120, [520, 520, 500, 620, 460, 480], [
 ('run, job start, Weaver, upkeep', 'the one worker, always up', 'namespace autobrowse', 'stored steps come back, the\nstep in hand runs again', 'jobs pause autobrowse', '4 rows at once. It does not\nask how many are open'),
 ('a careers job that imports autobrowse', 'durable-host: a new process\nfor each row', 'namespace careers', 'the job starts over. careers marks\na posting before it clicks', 'jobs pause careers', 'places for each pool, and 8\nin all, the worker\'s too'),
 ('site call, explore, task, login', 'my terminal, or an agent', 'no row', 'nothing runs it again. explore\nkeeps its own journal', 'stop the command', 'free memory only')],
 ('what starts it', 'which process runs it', 'its row in durable', 'after a crash', 'how to hold it: durable ...', 'limit on Chromes'))

# 4. it dies
Y = D + 50
head(Y, '4. What stops when a part stops')
E = table(0, Y + 80, [420, 860, 860, 900], [
 ('the worker', 'the host starts it 10 s later. Lease over (60 s at most): the row\nis claimed again', 'callers still send. Rows wait', 'a click or a post that began is marked on disk: the rerun stops\nand asks me, and does not do it twice'),
 ('durable-door', 'launchd starts it again', 'the worker goes on, it does not use the door', 'no new rows and no ticks. job start tries for 2 min with one key,\nso it makes one row'),
 ('durable-host', 'launchd starts it again. It kills the old worker and starts one', 'callers still send. Rows wait', 'a restart for the sake of careers also cuts the work of autobrowse'),
 ('Postgres', 'claims fail each second until it is back', 'site call, explore and login go on', 'queued work and careers stop: one point of failure for both')],
 ('this stops', 'then', 'not touched', 'know this'))

# choices
Y = E + 60
head(Y, 'Choices')
y = choices(Y + 80, [
 ('How does the worker get its rows?', 'straight from Postgres, with the library of durable. It claims only the services of its own namespace', 'each step is kept, state and waits of days work, and durable jobs pause holds it all', 'the worker has the password of the database and its own copy of the library: both repos must agree on the tables', ['over HTTP, as the host agent does for careers: such a row has no journal, so a crash starts the whole flow over', 'its own SQLite file: two job systems on one Mac, and no pause'], 'a worker on a machine that must not have the password (my view)'),
 ('Who keeps the worker up?', 'durable-host, from its list "workers"', 'one thing to install and to watch. Browsers stay open between rows', 'a stop of the host stops the worker too', ['a launchd job of its own: a second runner to look after', 'a pool, one process for each row: no state, and a cold Chrome each time'], 'the worker gets its own machine, or a host restart hurts a run'),
 ('One row for a run, or one for each step?', 'one for each step. The step sends the next', 'a gate may wait for weeks, and new code may ship in between', 'more rows: 6 runs made 13 steps and 20 events. gen and seq are needed to drop a stale step', 'one long handler that sleeps at the gate: a changed handler cannot replay it')])

# patterns
Y = y + 20
head(Y, '5. Patterns')
P = [('Idempotency key', 'The unique index lets one row in for each key. A second\nsend gets the id of the first.', 'durable src/pg/store.ts submit()'),
 ('Competing consumers, in lanes', 'Many workers could claim from one table. Each names its\nservices, so one app never takes the rows of another.', 'src/app/worker.ts, lane'),
 ('Virtual object', 'State under a key, and one writer for the key. Its rows\nrun one after the other, in the order they came.', 'src/engine/object.ts'),
 ('Transactional send', 'The next message and the state it follows from are one\ncommit. No dual write, and no broker.', 'next() in src/engine/object.ts')]
Y = patterns(Y + 80, P) + 20
head(Y, '6. Edge case breakdown')
edges(Y + 80, [
 ('I type autobrowse run, and nothing happens. Where is it?',
  'In the table, pending. The send worked, or the command would have failed. After 10 s the command says so itself. Three causes: the worker is down, autobrowse is paused (durable jobs list shows it), or 4 other rows run. A row that waits costs nothing and starts when the cause goes away.'),
 ('I start the same job twice, a month apart: job start sites call, one page to read. What do I get the second time?',
  'A new read. job start makes its key from the service, the handler and the input, and for a read also the day. So two agents that ask on one day share one job, and tomorrow is a new one. Rows are kept for ever, so a key with no day would give the first answer for ever. A post has no day in its key: the same post never goes out again by itself. I get PreviouslyAccepted and the time it first ran.'),
 ('The host may open 8 Chromes, and the worker claims 4 rows more. Are 12 open at once?',
  'No, about 10 at most. The worker never asks the host, so nobody counts the two together. But memory stops careers first: I gave its jobs 5 GB, and one with a Chrome counts as 850 MB or more, so 6 fit. In three weeks there were never more than 5. The worker had 12 site calls in 12 days. So I leave it. If I give careers more memory, the worker must ask for the same budget before it claims.'),
 ('I change a table in durable and ship it. Does the worker know?',
  'Within a minute. The worker has its own copy of the library, a fixed version from npm. At its start and each minute it compares the version that copy knows with the one in rt.migrations. Not equal: it takes no new row, lets the runs in hand finish and sends me one alert that says which side to update. Equal again: it goes on by itself. A new column would do no harm, and still it stops: a wait is cheaper than a post that goes out twice.'),
 ('A flow is on step 3 of 5, and I commit a change to that flow. What does the worker do?',
  'It sees the commit within a minute, loads it in a second process to test it, and exits. The step in hand gets 4 s, then its Chrome closes. The host starts the new code 10 s later. Steps 1 and 2 are in rt.state and do not run again. Step 3 runs from its start, with the new code. If its click had begun, it stops and asks me.'),
 ('The token of Weaver leaks. What can somebody do with it?',
  'Read, and not post. The door looks into the input: this token may call sites/call with method GET, and nothing else. It cannot start a workflow or a careers job. But it may read any site I am signed in to, so also my mail. The door listens on this Mac only, so the thief must already be here. The password of the worker is worth more: it may read and change each row of each app.')])
done()
