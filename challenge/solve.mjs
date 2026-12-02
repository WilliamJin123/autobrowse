// The offline challenge solver (fetch ladder rung `solve`). Reads {"url", "html"} on stdin, runs the
// page's own scripts in happy-dom with no network, prints what they would send:
//   {"calls"?: [{method, url, body?, type?}], "method"?, "url"?, "body"?, "type"?, "cookie"?}
// `calls`: same-site POSTs the page makes in place (Akamai's `/_sec/verify` proof of work), each
// answered here with `{}`; the rest: the first navigation, else the page's meta refresh. {}: nothing.
// The caller sends these itself, with its own TLS fingerprint and cookie jar.
//
// The scripts are untrusted. The wall is the process: `deno compile` with no permissions but two
// env names (scripts/build-solver.sh), so an escape from happy-dom's VM still has no files and no
// network. The caller kills it at its own deadline (a `while(true)` never yields).
//
// After sharp-search's challenge.mjs (github.com/Belluxx/sharp-search, MIT, (c) 2026 Belluxx).
import { Buffer } from "node:buffer";
import fs from "node:fs";
import process from "node:process";
import { Browser, HTMLFormElement, PropertySymbol } from "happy-dom";
import JavaScriptCompiler from "happy-dom/lib/javascript/JavaScriptCompiler.js";
import XMLHttpRequest from "happy-dom/lib/xml-http-request/XMLHttpRequest.js";

const WAIT_MS = 5000;
const MAX_CALLS = 5;

// happy-dom keeps the method as written; browsers normalize it to get, post or dialog.
Object.defineProperty(HTMLFormElement.prototype, "method", {
  get() {
    const method = (this.getAttribute("method") || "").toLowerCase();
    return ["post", "dialog"].includes(method) ? method : "get";
  },
});

// Classic scripts share one global scope in a browser (`var j` in one, read in the next: Akamai's
// interstitial). happy-dom 21 wraps each in a function; run them in the window's context instead.
const compile = JavaScriptCompiler.prototype.compile;
JavaScriptCompiler.prototype.compile = function (sourceURL, code) {
  if (/\bimport\s*\(/.test(code)) return compile.call(this, sourceURL, code);
  return {
    execute: () => {
      try {
        this.window[PropertySymbol.evaluateScript](code, { filename: sourceURL });
      } catch (error) {
        this.window[PropertySymbol.dispatchError](error);
      }
    },
  };
};

// A sync XHR's body reaches the interceptor as a stream it cannot read: keep it as sent.
let sending;
const send = XMLHttpRequest.prototype.send;
XMLHttpRequest.prototype.send = function (body) {
  sending = typeof body === "string" ? body : undefined;
  try {
    return send.call(this, body);
  } finally {
    sending = undefined;
  }
};

const page = JSON.parse(fs.readFileSync(0, "utf8"));
const origin = new URL(page.url).origin;
let pageWindow = null;
let next = null;
const calls = [];
/** A same-site POST from the page itself: kept for the caller, answered `{}`. */
const isCall = (request, window) =>
  window === pageWindow &&
  !["GET", "HEAD"].includes(request.method) &&
  new URL(request.url).origin === origin;
const keep = (request, body) => {
  if (calls.length >= MAX_CALLS) return;
  const type = request.headers.get("content-type") ?? undefined;
  calls.push({
    method: request.method,
    url: request.url,
    ...(body ? { body } : {}),
    ...(type ? { type } : {}),
  });
};
let sent;
const answered = new Promise((resolve) => {
  sent = resolve;
});
const timeUp = new Promise((resolve) => setTimeout(resolve, WAIT_MS));

const browser = new Browser({
  settings: {
    enableJavaScriptEvaluation: true,
    // the sandbox is Deno's permissions, not happy-dom's VM
    suppressInsecureJavaScriptEnvironmentWarning: true,
    disableJavaScriptFileLoading: true,
    disableCSSFileLoading: true,
    disableIframePageLoading: true,
    disableComputedStyleRendering: true,
    errorCapture: "processLevel",
    fetch: {
      interceptor: {
        // 1st request = the page itself: serve its HTML. A navigation opens a new window, so the
        // 1st request from any other window is the answer. The page's own fetches and beacons: 204.
        async beforeAsyncRequest({ request, window }) {
          if (!pageWindow) {
            pageWindow = window;
            // an iframe throws mid-parse (loading off) and the scripts after it never run
            const html = page.html.replace(/<iframe\b[\s\S]*?(<\/iframe>|$)/gi, "");
            return new window.Response(html, {
              headers: { "content-type": "text/html; charset=utf-8" },
            });
          }
          if (isCall(request, window)) {
            keep(request, await request.text());
            return new window.Response("{}", { headers: { "content-type": "application/json" } });
          }
          if (!next && window !== pageWindow) {
            next = {
              method: request.method,
              url: request.url,
              cookie: window.document.cookie || undefined,
            };
            if (!["GET", "HEAD"].includes(request.method)) {
              next.type = request.headers.get("content-type") ?? undefined;
              // happy-dom posts every form multipart; browsers send all-text forms urlencoded
              const fields = next.type?.startsWith("multipart/form-data")
                ? [...(await request.clone().formData())]
                : [];
              if (fields.length && fields.every(([, value]) => typeof value === "string")) {
                next.body = new URLSearchParams(fields).toString();
                next.type = "application/x-www-form-urlencoded";
              } else {
                next.body = await request.text();
              }
            }
            sent();
          }
          return new window.Response(null, { status: 204 });
        },
        beforeSyncRequest({ request, window }) {
          if (!isCall(request, window)) return new window.Response(null, { status: 204 });
          keep(request, request[PropertySymbol.bodyBuffer]?.toString("utf8") ?? sending);
          return {
            status: 200,
            statusText: "OK",
            ok: true,
            url: request.url,
            redirected: false,
            headers: new window.Headers({ "content-type": "application/json" }),
            body: Buffer.from("{}"),
          };
        },
      },
    },
  },
});

try {
  const tab = browser.newPage();
  await tab.goto(page.url);
  // happy-dom fires no DOMContentLoaded
  tab.mainFrame.document.dispatchEvent(
    new tab.mainFrame.window.Event("DOMContentLoaded", { bubbles: true }),
  );
  // idle, a navigation, or time up; a navigation under way: wait for its request
  await Promise.race([answered, tab.waitUntilComplete(), timeUp]);
  if (!next && tab.mainFrame.window !== pageWindow) await Promise.race([answered, timeUp]);
  // no navigation: the page's own meta refresh (`5; URL='/s?bm-verify=…'`)
  if (!next && pageWindow) {
    const refresh = pageWindow.document
      .querySelector('meta[http-equiv="refresh" i]')
      ?.getAttribute("content")
      ?.match(/url\s*=\s*['"]?([^'"]+)/i)?.[1];
    if (refresh) next = { method: "GET", url: new URL(refresh, page.url).toString() };
  }
} catch {
  // a happy-dom crash = no navigation
}
process.stdout.write(
  `${JSON.stringify({ ...(next ?? {}), ...(calls.length ? { calls } : {}) })}\n`,
);
process.exit(0);
