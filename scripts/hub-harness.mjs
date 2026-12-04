#!/usr/bin/env node
// The hub page outside the app, for shots and checks (ui-design step 5): serves assets/live-view, stubs the app's ipc,
// feeds synthetic data (test/fixtures/hub-feeds.mjs). Each state is a URL:
//   /?f=<typical|empty|one|many|long|partial|stale|nohost>&host=<running|idle|busy|paused|stopped>&theme=<dark|light>&do=<css>|<css>
// `do`: clicks in order, 350 ms apart (hover and drag states: your own Playwright lines). window.__sent holds what the page sent the app.
// usage: node scripts/hub-harness.mjs [port]   (default 4710)
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { feeds } from "../test/fixtures/hub-feeds.mjs";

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
};

// runs before the page's own theme script: the look and fresh prefs per URL
const STUB = `<script>
{ const q = new URLSearchParams(location.search);
  try { localStorage.clear(); localStorage.setItem('hub.theme', q.get('theme') || 'dark'); localStorage.setItem('hub.empty', q.get('empty') || '0'); } catch {}
  window.__sent = [];
  window.webkit = { messageHandlers: { ipc: { postMessage: (m) => window.__sent.push(JSON.parse(m)) } } };
  addEventListener('load', async () => {
    const feeds = await (await fetch('/feeds?' + q)).json();
    window.hub.recv({ t: 'all', visible: true, prefs: {}, rows: [], feeds });
    for (const sel of (q.get('do') || '').split('|').filter(Boolean)) {
      await new Promise((r) => setTimeout(r, 350));
      document.querySelector(sel)?.click();
    }
    await new Promise((r) => setTimeout(r, 400));
    document.documentElement.dataset.harness = 'ready';
  });
}
</script>`;

createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/feeds") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify(
        feeds(u.searchParams.get("f") ?? "typical", u.searchParams.get("host") ?? "running"),
      ),
    );
    return;
  }
  const p = u.pathname === "/" ? "hub.html" : normalize(u.pathname).replace(/^(\.\.[/\\])+/, "");
  try {
    let body = readFileSync(join(dir, p));
    if (p === "hub.html") body = String(body).replace("<head>", `<head>\n${STUB}`);
    res.writeHead(200, { "content-type": TYPES[extname(p)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(port, "127.0.0.1", () => console.log(`hub harness: http://127.0.0.1:${port}/?f=typical`));
