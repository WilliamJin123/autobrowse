// Synthetic live-view states for the harness (scripts/hub-harness.mjs): what the session server sends viewer.html
// (src/browser/live-view.ts: hello, tabs, needs, signing, dialog) and the data the app puts in toast.html
// (native/overlay/src/hub_mac.rs ask: {site, why}). One state per name; `worst` is the break-ui catalog.
const svg = (fill) =>
  `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${fill}"/></svg>`).toString("base64")}`;
const ICONS = [svg("#2f6fde"), svg("#1f9d55"), "data:image/png;base64,AAAAbroken"]; // a favicon that fails to decode (the page CSP allows data: only)
const tab = (id, o = {}) => ({
  id,
  title: `Careers ${id}`,
  url: `https://jobs.example.com/apply/${id}`,
  main: id === 1,
  loading: false,
  ic: 0,
  on: false,
  ...o,
});
const hello = (o = {}) => ({
  t: "hello",
  site: "jobs.example.com",
  scale: 1,
  view: { w: 1280, h: 800 },
  fixed: false,
  needs: null,
  window: true,
  readOnly: false,
  signing: null,
  term: null,
  termLines: [],
  ...o,
});
const ACCOUNTS = {
  provider: "google",
  accounts: [
    { user: "jordan@example.com", key: "google:jordan", own: true },
    { user: "jordan.work@example.org", key: "google:work" },
  ],
};
const LONG_URL = `https://careers.example.com/en-US/apply/req_${"a1b2c3d4e5".repeat(30)}?utm_source=${"x".repeat(200)}`;
const LONG_WHY =
  "The site asks for a one-time code sent to the phone on file, and the code expires in 10 minutes. هذا الموقع يطلب رمز تحقق 🔐 — supercalifragilisticexpialidociousverificationtokenthatneverbreaks_0123456789abcdef";

/** messages the session sends on connect, in order; `close` ends the socket after them */
export const VIEWS = {
  typical: {
    send: [
      hello(),
      {
        t: "tabs",
        tabs: [
          tab(1, { on: true }),
          tab(2, { title: "Greenhouse · Apply", ic: 1 }),
          tab(3, { title: "", url: "https://example.org/" }),
        ],
        icons: ICONS.slice(0, 2),
        overlay: true,
        accounts: ACCOUNTS,
      },
      { t: "agent", held: false },
    ],
  },
  one: {
    send: [
      hello(),
      {
        t: "tabs",
        tabs: [tab(1, { on: true })],
        icons: ICONS.slice(0, 1),
        overlay: false,
        accounts: null,
      },
    ],
  },
  needs: {
    send: [
      hello({ needs: "a one-time code" }),
      {
        t: "tabs",
        tabs: [tab(1, { on: true })],
        icons: ICONS.slice(0, 1),
        overlay: false,
        accounts: ACCOUNTS,
      },
    ],
  },
  watch: {
    send: [
      hello({ readOnly: true, window: false }),
      {
        t: "tabs",
        tabs: [tab(1, { on: true }), tab(2)],
        icons: ICONS.slice(0, 1),
        overlay: false,
        accounts: null,
      },
    ],
  },
  ended: {
    send: [
      hello(),
      {
        t: "tabs",
        tabs: [tab(1, { on: true })],
        icons: ICONS.slice(0, 1),
        overlay: false,
        accounts: null,
      },
    ],
    close: true,
  },
  loading: {
    send: [
      hello(),
      {
        t: "tabs",
        tabs: [tab(1, { on: true, loading: true, title: "", url: "about:blank" })],
        icons: [],
        overlay: false,
        accounts: null,
      },
    ],
    frame: false,
  },
  worst: {
    send: [
      hello({
        site: "careers.example.com",
        needs: LONG_WHY,
        signing: null,
        term: { name: `claude-${"careers-apply-".repeat(6)}session`, ended: false },
        termLines: [
          "⏺ Reading the form: 14 required fields, 3 file uploads, 1 CAPTCHA 🤖",
          "x".repeat(400),
          "سؤال: هل أنت مخوّل بالعمل؟",
        ],
      }),
      {
        t: "tabs",
        tabs: [
          tab(1, {
            title: "株式会社ノースウィンド・ラボ | 採用情報 | ソフトウェアエンジニア インターン",
            on: true,
            url: LONG_URL,
          }),
          tab(2, { title: "شركة نورثويند — الوظائف — التقديم", ic: 1 }),
          tab(3, { title: "🎮🚀 Wingtip Games — Careers ✨✨✨", ic: 2 }),
          tab(4, { title: "X" }),
          tab(5, { title: "", url: LONG_URL }),
          tab(6, { title: "", url: "", ic: -1 }),
          tab(7, {
            title:
              "Senior Staff Principal Distinguished Software Engineering Internship Program, Infrastructure Reliability",
            loading: true,
          }),
          ...Array.from({ length: 13 }, (_, i) =>
            tab(8 + i, { title: "Contoso Capital · Apply", ic: i % 2 }),
          ),
        ],
        icons: ICONS,
        overlay: true,
        accounts: {
          provider: "google",
          accounts: Array.from({ length: 30 }, (_, i) => ({
            user:
              i === 0
                ? `jordan.${"averyverylongname".repeat(4)}@subdomain.example.com`
                : i === 1
                  ? "ジョーダン@example.jp"
                  : `user${i}@example.com`,
            key: `google:${i}`,
            ...(i < 2 ? { own: true } : {}),
          })),
        },
      },
      { t: "agent", held: true },
      {
        t: "dialog",
        id: 1,
        type: "prompt",
        message: `${LONG_WHY} ${"Please confirm. ".repeat(20)}`,
        value: "x".repeat(120),
      },
    ],
  },
};

/** the data blob the app writes into toast.html; the app sets the window 380 px wide, at most 360 px tall */
export const TOASTS = {
  typical: { site: "jobs.example.com", why: "Sign-in needs a code" },
  none: {},
  worst: {
    site: `株式会社ノースウィンド・ラボ.${"careers".repeat(8)}.example.com`,
    why: Array.from({ length: 24 }, (_, i) =>
      i % 3 === 0
        ? "هذا الموقع يطلب رمز تحقق 🔐"
        : i % 3 === 1
          ? "supercalifragilisticexpialidociousverificationtoken_0123456789abcdef"
          : `Line ${i + 1}: the form asks again`,
    ).join("\n"),
  },
};
