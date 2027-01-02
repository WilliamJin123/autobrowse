#!/usr/bin/env python3
# Devboard page "Architecture/Autobrowse/Main diagram": each part shows only what it promises. The hard parts: sends_and_profiles.py, replay_and_heal.py, calls_limits_signin.py, runs_through_durable.py. Tables: tables.py
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/main.py "Architecture/Autobrowse/Main diagram"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / ".agents/skills/excalidraw-skill/scripts"))
from board import arrow, choices, done, mark, promises, shape, text, top

T = top('Architecture/Autobrowse/Main diagram', 'autobrowse: do a chore on a website once, then again with no model', 'Chores on sites, in signed-in accounts and in Mac apps, for a person and their agents. Each part shows only what it promises.',
 ('It must', '1. turn a chore done once into code that runs again\n2. answer calls in the shape of the site\'s own API\n3. sign in by itself: password, code, passkey, captcha\n4. stop for a person, and go on when they answer\n5. let a person watch a run and take over'),
 ('It must hold', '- one browser for each profile on this Mac\n- a retry with its key never posts twice\n- an unclear send is read back, never sent again\n- the model types no secret\n- no click that pays without a yes: known by its\n  words, and by a card field beside it'),
 ('Entities', 'Profile   a Chrome folder, one for each account\nFlow      code that works a page\nWalk      a goal as screens, in JSON\nSite API  routes, caps and pace of one site\nSend      what we know of one keyed write\nHold      why an account waits, and until when'),
 ('Load', '47 sites, 665 profiles\n100 queued rows a day, 95 are upkeep (Dec 22 on)\n4 at once: a browser takes 0.8 to 2.4 GB\nLinkedIn: 20 connects, 25 messages a day,\none act each 10 to 30 s. Accounts are the limit\nhalf of all tries take 0.4 s or less, of those in\nthe browser 19 s. The slowest 1 of 100: over 4 min')) + 60

shape('mac', 'zone', 0, T, 'This Mac', width=2560, height=1200)
shape('ag', 'agent', 80, T + 90, 'agents'); shape('cli', 'terminal', 270, T + 90, 'autobrowse'); arrow('ag', 'cli')
text(50, T + 235, 'site call x POST /2/tweets\nrun, explore, login, task', 18)
shape('wv', 'search', 60, T + 350, 'Weaver'); shape('dur', 'queue', 320, T + 360, 'durable'); arrow('wv', 'dur'); arrow('cli', 'dur')
text(50, T + 500, 'Work that must survive a restart goes through\nthe queue: see Runs through durable. careers\ndoes not: it imports autobrowse as a library.', 18)

W = T + 60
end = promises('work', 620, W, 'A site call', 'src/sites/facade.ts. The caller does not say how it is done.', [
 ('way', 'pick a way', 'a token and the grants are there?', 'one HTTP call, or a flow in a browser'),
 ('may', 'may it act now?', 'under the cap, its pace slot is near', 'counted, before anything is sent'),
 ('prof', 'take the profile', 'no other browser has it open', '3 readers, or 1 writer alone'),
 ('sign', 'sign in', 'the page is a login page', 'signed in, or a person is asked'),
 ('flow', 'run the flow', 'the page is a screen it knows', 'done at a human pace, or repaired'),
 ('set', 'settle', 'the act is over, or the answer is lost', 'a result. Keyed: sent, not, unknown')], w=1080, a=260, b=660)
arrow('cli', 'work'); arrow('dur', 'work', 'claim'); mark('D', 450, T + 336)
mark('A', 596, W + 94)

shape('site', 'internet', 2830, W + 130, 'the site')
shape('vault', 'lock', 1910, W + 280, 'credvault')
shape('chr', 'browser', 1860, W + 470, 'Chrome, headless', width=230, height=130); mark('C', 2066, W + 576)
shape('hub', 'window', 2240, W + 470, 'the hub', width=230, height=130)
text(2200, W + 616, 'every live run in one window.\nWatch, or take over. No frame\nflows while nobody looks.', 18)
shape('s3', 'bucket', 2830, W + 640, 'S3'); text(2740, W + 810, 'sealed sign-ins, traces,\nscreenshots', 18)
shape('led', 'notebook', 1480, W + 600, 'ledgers', width=200)
text(1710, W + 640, 'sends, caps, holds:\nfiles, written by rename', 18)
arrow('may', 'site', 'API'); arrow('sign', 'vault', 'login, code'); arrow('flow', 'chr'); arrow('set', 'led')
arrow('chr', 'hub', 'frames', both=True); arrow('chr', 'site', 'clicks, reads'); arrow('chr', 's3', via=(2150, W + 730))

# a chore becomes code
C = T + 890
text(50, C - 20, 'A chore becomes code', 26)
for i, (k, n, x, t, w) in enumerate([('exp', 'agent', 60, 'explore', None), ('rec', 'report', 400, 'recording', 200), ('comp', 'function', 790, 'compile', 200), ('lib', 'code', 1190, 'walks, modules', None), ('proof', 'check', 1600, 'proof run', None)]):
    shape(k, n, x, C + 50, t, **({'width': w} if w else {}))
arrow('exp', 'rec', 'each act'); arrow('rec', 'comp'); arrow('comp', 'lib', 'by rules'); arrow('lib', 'proof', 'once'); arrow('lib', 'work', 'runs it again')
text(50, C + 200, 'A model, or a person who\nshows it once.', 18); text(400, C + 200, 'Every act that worked,\nand what the page looked like.', 18); text(790, C + 200, 'Rules, no model. A model\nmay clean up the names.', 18)
text(1190, C + 200, 'A walk is JSON: the page picks\nthe next screen. A module is\nTypeScript with fixed steps.', 18); text(1600, C + 200, 'Its output is checked against\nthe first good one.', 18)
shape('up', 'clock', 2030, C + 60, 'every 6 h'); arrow('up', 'proof'); text(1990, C + 200, 'Tests what is due. Each site, and\nflow with a saved test input: once a week.\nBroken: a row and a log line.', 18)
mark('B', -24, T + 60)

shape('out', 'zone', 2700, T, 'Outside', width=440, height=1200)
shape('llm', 'model', 2810, C + 50, 'a model', width=170); text(2740, C + 200, 'Explore, name an unknown\npage, repair one act.\nAt most 3,000,000 tokens a day,\nClaude Code sessions not counted.', 18)

y = T + 1260
text(0, y, 'Choices', 32)
choices(y + 70, [
 ('API or browser, for each site?', 'one facade in the shape of the official API. The API when the token and grants are there, else the browser', 'a site gives us API access later: no caller changes', 'two ways to keep alike for each route, and the browser one is slow', ['only the browser: fragile, and slow where an API exists', 'a client for each site: each caller learns the gaps of each site']),
 ('Where does it run?', 'one worker on my Mac', 'a home address and a real graphics card: sites flagged the data center', 'the Mac sleeps, and all work stops', ['a home address by proxy: a cost each month', 'a cloud machine with a graphics card: about $400 a month'], 'a second machine, or many owners'),
 ('How does a person watch?', 'headless Chrome, its frames streamed to one hub window', 'Chrome never jumps to the front, and an unwatched run costs nothing', 'menus and dialogs must be drawn again by the viewer. A moving page costs 0.5 to 1.25 cores', ['Chrome with a window: it took the focus at each launch', 'a shell in Electron: about 100 MB']),
 ('Who runs the queued calls?', 'the worker claims its rows in durable, straight from Postgres. A user of the npm package gets one SQLite file', 'one place to pause, and a wait of days keeps its state', 'two runtimes to keep working', ['over HTTP: a pulled run has no journal', 'only SQLite: two job systems on one Mac'], 'a second machine. The queue is ready for it. Sends, caps and profile locks are files on this Mac: they move to that database first')])
done()
