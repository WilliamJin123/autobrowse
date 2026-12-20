#!/usr/bin/env node
// The hub page outside the app, for shots and checks (ui-design step 5): serves assets/live-view, stubs the app's ipc,
// feeds synthetic data (test/fixtures/hub-feeds.mjs). Each state is a URL:
//   /?f=<real|typical|empty|one|many|long|partial|stale|nohost|bad|none>&host=<running|idle|busy|paused|stopped>&rec=<off|on|err|clip|none>
//     &rows=<none|mix|many|one|helper|two|done|orphan|noref|worst>&hostw=<n>&theme=<dark|light>&side=<full|rail|hidden>&do=<css>|<css>
// rows=one…worst: a job's helper browsers (HELPERS in the fixture file).
// `rows=mix`: one explore running, one flow at 2×, one paused, two not watched; each live view is /stub (`view=real`: the real viewer.html, its session state `vk`, default typical).
// `hostw`: n more host writes, a new `updatedAt` and load each (the load line). `do`: clicks in order, 350 ms apart
// (hover and drag states: your own Playwright lines). window.__sent holds what the page sent the app;
// window.__row(id, patch) sends the app's `row` message (a stale echo: patch `{state: {...}}` with the old value).
// /viewer.html?k=<typical|one|needs|watch|ended|loading|worst>: the run's live view, its session faked over the socket
//   (test/fixtures/viewer-states.mjs; no k: no session, the view ends). /toast?s=<typical|none|worst>: the toast at the
//   app's 380 px window, height capped at 360. `f=worst&host=worst` and k=worst and s=worst: the break-ui catalog.
// /viewer.html?k=probe: no session until the motion probe sends one (POST /probe; scripts/motion-probe.ts).
// usage: node scripts/hub-harness.mjs [port]   (default 4710)
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { feeds, HELPERS } from "../test/fixtures/hub-feeds.mjs";
import { TOASTS, VIEWS } from "../test/fixtures/viewer-states.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "assets/live-view");
const port = Number(process.argv[2] ?? 4710);
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".wasm": "application/wasm",
};

// runs before the page's own theme script: the look and fresh prefs per URL
const STUB = `<script>
{ const q = new URLSearchParams(location.search);
  try { localStorage.clear(); localStorage.setItem('hub.theme', q.get('theme') || 'dark'); localStorage.setItem('hub.empty', q.get('empty') || '0');
    if (q.get('side')) localStorage.setItem('hub.side', q.get('side'));
    // hist=1: an hour of dock samples, [time, value, limit or cap]
    if (q.get('hist')) { const t0 = Date.now() - 3600_000, n = 60, at = (i) => t0 + i * 60_000;
      // hist=step: a load peak, then auto's limit 25 for the last 20 min (the feed may say 30 now)
      const step = q.get('hist') === 'step', lv = (i) => (step ? Math.round(12 + 50 * Math.exp(-(((i - 35) / 5) ** 2)) + (i % 7) / 2) : Math.round(10 + 3 * Math.sin(i / 5) + (i % 7) / 3));
      localStorage.setItem('hub.loadHist', JSON.stringify(Array.from({ length: n }, (_, i) => [at(i), lv(i), step && i >= 40 ? 25 : 30])));
      localStorage.setItem('hub.memHist', JSON.stringify(Array.from({ length: n }, (_, i) => [at(i), Math.round(3300 + 300 * Math.sin(i / 9) + (i % 5) * 20), 4608]))); }
  } catch {}
  window.__sent = [];
  window.webkit = { messageHandlers: { ipc: { postMessage: (m) => window.__sent.push(JSON.parse(m)) } } };
  addEventListener('load', async () => {
    const feeds = await (await fetch('/feeds?' + q)).json();
    // the recorder (WA-1566): none = an app without it
    const base = { on: false, every: 5, width: 1280, fps: 30, dir: '~/Movies/Autobrowse Live', last: null, frames: 0, error: null, roll: null, clip: null, clipFps: 30, clipMax: 5, clipFrames: 0, clipFile: null };
    const recs = { off: base, on: { ...base, on: true, last: Date.now() - 2000, frames: 412 }, err: { ...base, on: true, last: Date.now() - 4000, frames: 37, roll: 'ffmpeg is not installed (brew install ffmpeg). The frames are kept.' }, clip: { ...base, clip: Date.now() - 12_000, clipFrames: 360, clipFile: '/Users/x/Movies/Autobrowse Live/Clip 2026-12-11 14.02.10.mp4' }, none: undefined };
    const at = Date.now() - 4 * 60_000, live = (n) => location.origin + (q.get('view') === 'real' ? '/viewer.html?k=' + (q.get('vk') ?? 'typical') + '&n=' : '/stub?n=') + n;
    const help = __HELPERS__[q.get('rows')];
    const rows = help ? help.rows.map(({ min, ...r }) => ({ ...r, url: r.url == null ? null : live(r.url), since: Date.now() - min * 60_000 })) : q.get('rows') === 'mix' ? [
      { id: 'run:1', kind: 'explore', site: 'jobs.example.com', url: live(1), pausable: true, since: at, job: { ref: 'job:1' }, state: { agent: true } },
      { id: 'run:2', kind: 'flow', site: 'careers.example.org', url: live(2), pausable: true, since: at, job: { ref: 'job:2' }, state: { agent: true, pace: 2, flow: { name: 'apply-workday', label: 'Apply on Workday', type: 'flow', step: 3, of: 7, at: 'Contact details' } } },
      { id: 'run:3', kind: 'explore', site: 'portal.example.net', url: live(3), pausable: true, since: at, state: { agent: true, held: true } },
      { id: 'run:4', kind: 'workflow', site: 'apply.example.com', url: null, lazy: true, pausable: true, since: at, state: {} },
      { id: 'run:5', kind: 'run', site: 'mail.example.com', url: null, lazy: true, pausable: true, since: at, state: {} },
    ] : q.get('rows') === 'many' ? Array.from({ length: 30 }, (_, i) => (
      // 30 runs: the flat Live runs list past the sidebar's height
      { id: 'run:' + (i + 1), kind: i % 3 ? 'flow' : 'explore', site: 'site' + (i + 1) + '.example.com', url: i < 9 ? live(i + 1) : null, lazy: i >= 9, pausable: true, since: at - i * 60_000, job: { ref: 'job:' + (i + 1) }, state: i < 9 ? { agent: true, ...(i === 4 ? { held: true } : {}) } : {} }
    )) : [];
    window.__row = (id, patch) => { const r = rows.find((x) => x.id === id); window.hub.recv({ t: 'row', row: { ...r, ...patch } }); };
    window.hub.recv({ t: 'all', visible: true, prefs: {}, rows, feeds, rec: recs[q.get('rec') || 'off'] });
    // host writes: the load walks over the limit and back; one write per 40 ms
    const hw = Number(q.get('hostw') || 0);
    for (let i = 1; i <= hw && feeds.host; i++) {
      await new Promise((r) => setTimeout(r, 40));
      const load = Math.round(14 + 10 * Math.sin(i / 4));
      window.hub.recv({ t: 'feeds', feeds: { host: { ...feeds.host, updatedAt: new Date(Date.now() + i * 1000).toISOString(), load } } });
    }
    // the last write is the fixture's own load
    if (hw && feeds.host) window.hub.recv({ t: 'feeds', feeds: { host: { ...feeds.host, updatedAt: new Date(Date.now() + (hw + 1) * 1000).toISOString() } } });
    if (help?.end) { await new Promise((r) => setTimeout(r, 400)); for (const id of help.end) window.hub.recv({ t: 'gone', id }); await new Promise((r) => setTimeout(r, help.wait ?? 0)); }
    for (const sel of (q.get('do') || '').split('|').filter(Boolean)) {
      await new Promise((r) => setTimeout(r, 350));
      document.querySelector(sel)?.click();
    }
    await new Promise((r) => setTimeout(r, 400));
    document.documentElement.dataset.harness = 'ready';
  });
}
</script>`;

// f=real: this Mac's live feeds, read-only
const realFeeds = () => {
  const dir = join(homedir(), ".local/state/feeds");
  return Object.fromEntries(
    readdirSync(dir)
      .filter((n) => n.endsWith(".json"))
      .map((n) => [n.slice(0, -5), JSON.parse(readFileSync(join(dir, n), "utf8"))]),
  );
};
const server = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  // k=probe: the motion probe plays the session's side: POST {send}, {frame: true} or {close: true}
  if (u.pathname === "/probe" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const m = JSON.parse(body);
      if (probeWs?.readyState !== 1) res.writeHead(409);
      else if (m.close) probeWs.close();
      else probeWs.send(m.frame ? FRAME : JSON.stringify(m.send));
      res.end();
    });
    return;
  }
  // the terminal's files and the frame decoder, as src/browser/live-term.ts serves them
  const X = {
    "/x/xterm.js": "@xterm/xterm/lib/xterm.js",
    "/x/xterm.css": "@xterm/xterm/css/xterm.css",
    "/x/fit.js": "@xterm/addon-fit/lib/addon-fit.js",
    "/x/jpeg.js": "@jsquash/jpeg/codec/dec/mozjpeg_dec.js",
    "/x/jpeg.wasm": "@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm",
  };
  if (X[u.pathname]) {
    res.writeHead(200, { "content-type": TYPES[extname(u.pathname)] });
    res.end(readFileSync(createRequire(import.meta.url).resolve(X[u.pathname])));
    return;
  }
  // the toast as the app loads it: data in, at the window's size
  if (u.pathname === "/toast") {
    const data = JSON.stringify(
      TOASTS[u.searchParams.get("s") ?? "typical"] ?? TOASTS.typical,
    ).replace(/</g, "\\u003c");
    const page = readFileSync(join(dir, "toast.html"), "utf8")
      .replace('"__TOAST__"', data)
      .replace("</style>", "html{width:380px;max-height:360px;overflow:hidden}</style>");
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page);
    return;
  }
  if (u.pathname === "/feeds") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify(
        u.searchParams.get("f") === "real"
          ? realFeeds()
          : feeds(u.searchParams.get("f") ?? "typical", u.searchParams.get("host") ?? "running"),
      ),
    );
    return;
  }
  // a run's live view: a plain page with its number
  if (u.pathname === "/stub") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(
      `<!doctype html><body style="margin:0;display:grid;place-items:center;height:100vh;font:600 15px system-ui;background:#eef1f5;color:#556">Live view ${Number(u.searchParams.get("n")) || 0}</body>`,
    );
    return;
  }
  const p = u.pathname === "/" ? "hub.html" : normalize(u.pathname).replace(/^(\.\.[/\\])+/, "");
  try {
    let body = readFileSync(join(dir, p));
    if (p === "hub.html")
      body = String(body).replace(
        "<head>",
        () =>
          `<head>\n${STUB.replace("__HELPERS__", JSON.stringify(HELPERS).replace(/</g, "\\u003c"))}`,
      );
    res.writeHead(200, { "content-type": TYPES[extname(p)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(port, "127.0.0.1", () => console.log(`hub harness: http://127.0.0.1:${port}/?f=typical`));

// viewer.html's session: the state's messages, then one page frame; k="" or unknown: closed, as a run that ended
const FRAME = readFileSync(join(root, "test/fixtures/viewer-frame.jpg"));
/** the last k=probe socket: it sends nothing until the probe says */
let probeWs = null;
const SUGGEST = [
  { kind: "history", title: "Careers at Example", url: "https://jobs.example.com/careers" },
  { kind: "search", title: "jobs example", url: "https://www.google.com/search?q=jobs+example" },
];
new WebSocketServer({ server }).on("connection", (ws, req) => {
  // /term: the Claude terminal's own socket, held open and silent (the strip shows the hello's termLines)
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/term") return;
  // the address field's suggestions, for any view
  ws.on("message", (d) => {
    const m = JSON.parse(String(d));
    if (m.t === "suggest") ws.send(JSON.stringify({ t: "suggest", id: m.id, rows: SUGGEST }));
  });
  if (u.searchParams.get("k") === "probe") {
    probeWs = ws;
    return;
  }
  const v = VIEWS[u.searchParams.get("k") ?? ""];
  if (!v) return ws.close();
  for (const m of v.send) ws.send(JSON.stringify(m));
  if (v.frame !== false) ws.send(FRAME);
  if (v.close) setTimeout(() => ws.close(), 300);
});
