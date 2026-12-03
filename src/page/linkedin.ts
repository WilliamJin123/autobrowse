/** LinkedIn (src/browser/flows/linkedin-*.ts): what the flows read off linkedin.com. */

type H = HTMLElement;
const all = <E extends Element = H>(root: ParentNode, sel: string): E[] => [
  ...root.querySelectorAll<E>(sel),
];
const hrefOf = (a: Element): string => (a as HTMLAnchorElement).href;

// --- reach: people, companies, messages ---

/** Every card with a profile link (`sel`: what a card is); a nested card counts once, the innermost. */
export function rows(sel: string): { text: string; links: string[] }[] {
  return all(document, sel)
    .filter((li) => !li.querySelector(sel))
    .map((li) => ({ text: li.innerText, links: all(li, "a[href*='/in/']").map(hrefOf) }))
    .filter((r) => r.links.length);
}

/** What the page holds where rows were looked for (linkedin-reach `PageShape`). */
export function shape(): { main: boolean; items: number; links: number; mainLinks: number } {
  return {
    main: Boolean(document.querySelector("main")),
    items: document.querySelectorAll("main [role=listitem], main li").length,
    links: document.querySelectorAll("a[href*='/in/']").length,
    mainLinks: document.querySelectorAll("main a[href*='/in/']").length,
  };
}

/** A company's About tab: URL, name heading (`name`), main text, the dt/dd fields. */
export function company(name: string): {
  url: string;
  name: string;
  text: string;
  fields: Record<string, string>;
} {
  const fields: Record<string, string> = {};
  for (const dt of all(document, "main dt")) {
    const dd = dt.nextElementSibling as H | null;
    if (dd) fields[dt.innerText.trim()] = dd.innerText.trim();
  }
  return {
    url: location.href,
    name: document.querySelector<H>(name)?.innerText ?? "",
    text: document.querySelector<H>("main")?.innerText ?? "",
    fields,
  };
}

/** A profile's top card text and its About section's, if any. */
export function profileTop(): { top: string; about: string | null } {
  const sections = all(document, "main section");
  return {
    top: sections[0]?.innerText ?? "",
    about: sections.find((s) => /^\s*about\b/i.test(s.innerText))?.innerText ?? null,
  };
}

/** The experience page's company links: their lines and hrefs. */
export function roleAnchors(): { lines: string[]; href: string }[] {
  return all(document, "main a[href*='/company/']")
    .map((a) => ({
      lines: a.innerText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
      href: hrefOf(a),
    }))
    .filter((a) => a.lines.length);
}

/** The page's URL and every link on it. */
export function pageLinks(): { url: string; hrefs: string[] } {
  return { url: location.href, hrefs: all(document, "a[href]").map(hrefOf) };
}

/** The top card's button labels and the degree it shows (1st, 2nd, 3rd+). */
export function relationship(): { buttons: string[]; degree: string | null } {
  const card = document.querySelector("main section");
  const buttons = (card ? all(card, "button, a[href]") : [])
    .map((b) => (b.getAttribute("aria-label") || b.textContent || "").trim())
    .filter(Boolean);
  const text = card?.textContent ?? "";
  return { buttons, degree: /\b(1st|2nd|3rd\+?)\b/.exec(text)?.[1] ?? null };
}

/** The mailbox URN off the page's own conversations call (the signed-in member). */
export function mailbox(): string | null {
  const u = performance
    .getEntriesByType("resource")
    .map((e) => e.name)
    .find((n) => /messengerConversations/.test(n) && /mailboxUrn/.test(n));
  const m = u ? /mailboxUrn:(urn[^,)&]+)/.exec(u) : null;
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

/** Scroll the conversation list to its end, so the page asks for the next page. */
export function inboxScroll(): boolean {
  const boxes = all(document, "main *").filter(
    (el) =>
      el.scrollHeight > el.clientHeight + 20 &&
      /auto|scroll/.test(getComputedStyle(el).overflowY) &&
      el.querySelector("a[href*='/messaging/thread/']"),
  );
  for (const el of boxes) el.scrollTop = el.scrollHeight;
  return boxes.length > 0;
}

const BADGE = "a[href*='/messaging/'] .notification-badge__count";
const badgeCount = (): number =>
  Number(/\d+/.exec(document.querySelector(BADGE)?.textContent ?? "")?.[0] ?? "0");

/** The messaging nav badge's count; 0 when none. */
export function badge(): number {
  return badgeCount();
}

/** The inbox's left list: each thread's link, profile link, lines and unread mark; the badge. */
export function inbox(): {
  badge: number;
  rows: { url: string; profile: string; lines: string[]; unread: boolean }[];
} {
  const lis = all(document, "main li")
    .filter((li) => li.querySelector("a[href*='/messaging/thread/']"))
    .filter((li) => !li.querySelector("li"));
  return {
    badge: badgeCount(),
    rows: lis.map((li) => {
      const a = li.querySelector("a[href*='/messaging/thread/']");
      const profile = li.querySelector("a[href*='/in/']");
      return {
        url: a ? hrefOf(a) : "",
        profile: profile ? hrefOf(profile) : "",
        lines: li.innerText
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean),
        unread:
          /\bunread\b/i.test(li.className) ||
          Boolean(li.querySelector("[class*='unread'], .notification-badge")),
      };
    }),
  };
}

// --- activity ---

/** Each activity card (`card`): key, words, links, body, counts, and `vanity`'s own comment in it. */
export function activity(a: { card: string; vanity: string }): {
  key: string;
  text: string;
  links: string[];
  body?: string;
  reactions: number;
  comments: number;
  comment?: {
    urn: string;
    age?: string;
    text: string;
    reactions: number;
    replies: number;
  };
}[] {
  const BOX = '[data-testid="expandable-text-box"]';
  const CMT = '[componentkey^="replaceableComment_urn:li:comment:"]';
  const REACT = "button[aria-label^='Reaction button state']";
  const AGE = /^\s*(\d+(?:mo|min|yr|hr|s|m|h|d|w|y))\s*$/;
  const me = `/in/${a.vanity.toLowerCase()}/`;
  const num = (el: H | null): number => {
    const m = /([\d.,]+)\s*([KM])?/i.exec(el ? el.innerText : "");
    if (!m?.[1]) return 0;
    const mult = ({ k: 1e3, m: 1e6 } as Record<string, number>)[(m[2] || "").toLowerCase()] || 1;
    return Math.round(Number(m[1].replace(/,/g, "")) * mult);
  };
  const first = (root: Element, sel: string, inside: Element | null): H | null =>
    all(root, sel).find((e) => e.closest(CMT) === inside) || null;
  return all(document, a.card).map((card) => {
    const key = (card.getAttribute("componentkey") || "")
      .replace(/^update-card-focus/, "")
      .replace(/FeedType_\w+$/, "");
    const body = first(card, BOX, null)?.innerText.trim();
    const block = all(card, CMT).find((k) => {
      const author = first(k, "a[href*='/in/']", k);
      return decodeURIComponent(author ? hrefOf(author) : "")
        .toLowerCase()
        .includes(me);
    });
    const age = block?.innerText
      .split("\n")
      .map((l) => AGE.exec(l)?.[1])
      .find(Boolean);
    // a comment's counts are words ("2 reactions", "3 replies"), not button numbers
    const comment = block && {
      urn: (block.getAttribute("componentkey") || "").replace(/^replaceableComment_/, ""),
      ...(age ? { age } : {}),
      text: first(block, BOX, block)?.innerText.trim() || "",
      reactions: Number(
        /([\d,]+) reactions?\b/i.exec(block.innerText)?.[1]?.replace(/,/g, "") || 0,
      ),
      replies: Number(
        /([\d,]+) repl(?:y|ies)\b/i.exec(block.innerText)?.[1]?.replace(/,/g, "") || 0,
      ),
    };
    return {
      key,
      text: card.innerText,
      links: all(card, "a[href]").map(hrefOf),
      ...(body ? { body } : {}),
      reactions: num(first(card, REACT, null)),
      comments: num(first(card, "button[aria-label='Comment']", null)),
      ...(comment ? { comment } : {}),
    };
  });
}

// --- comments and counts on a post ---

/** Scroll to the last comment (`comments`) so the list loads more; press its own "load more" (`more`, a regex source). */
export function moreComments(a: { comments: string; more: string; flags: string }): void {
  const cs = document.querySelectorAll(a.comments);
  cs[cs.length - 1]?.scrollIntoView({ block: "end" });
  const re = new RegExp(a.more, a.flags);
  all(document, "button")
    .find((b) => re.test(b.textContent || ""))
    ?.click();
}

/** Each comment (`sel`): its id, author link (and how far in it sits), name and words. */
export function comments(sel: string): {
  ref: string;
  left: number;
  href: string | null;
  name: string | null;
  text: string;
}[] {
  return all(document, sel).map((c) => {
    const a = c.querySelector('a[href*="/in/"], a[href*="/company/"]');
    const opts = all(c, "button").find((b) =>
      /^View more options for /.test(b.getAttribute("aria-label") || ""),
    );
    const name = /^View more options for (.+?)(?:’s|'s|’|')? comment/.exec(
      opts?.getAttribute("aria-label") ?? "",
    );
    const box = c.querySelector<H>('[data-testid="expandable-text-box"]');
    return {
      ref: c.id.replace(/^replaceableComment_urn:li:comment:\(/, "").replace(/\)$/, ""),
      left: a ? Math.round(a.getBoundingClientRect().left) : 0,
      href: a ? a.getAttribute("href") : null,
      name: name?.[1] ?? null,
      text: box ? box.innerText : "",
    };
  });
}

/** The signed-in member's name: the nav's own photo, on every page. */
export function viewer(): string | null {
  const img = document.querySelector("img.global-nav__me-photo, .global-nav__me img[alt]");
  return img ? (img.getAttribute("alt") || "").trim() || null : null;
}

/**
 * The post's counts. The 10-24 layout: the post's own action buttons (the first Reaction button,
 * Comment and Repost beside it), blank at zero. The older one: labels outside every comment
 * (`comments` selector), first of each kind: `12 reactions`, `3 comments`.
 */
export function bar(comments: string): { reactions?: number; comments?: number; reposts?: number } {
  const like = document.querySelector('button[aria-label^="Reaction button state"]');
  if (like) {
    let row = like.parentElement;
    while (row && !row.querySelector('button[aria-label="Comment"]')) row = row.parentElement;
    if (row) {
      const count = (el: Element | null): number => {
        const m = /([\d.,]+)\s*([KkMm])?/.exec(el?.textContent || "");
        if (!m?.[1]) return 0;
        const n = Number(m[1].replace(/,/g, ""));
        return Math.round(m[2] ? n * (/k/i.test(m[2]) ? 1e3 : 1e6) : n);
      };
      return {
        reactions: count(like),
        comments: count(row.querySelector('button[aria-label="Comment"]')),
        reposts: count(row.querySelector('button[aria-label="Repost"]')),
      };
    }
  }
  const out: { reactions?: number; comments?: number; reposts?: number } = {};
  const words = { reaction: "reactions", comment: "comments", repost: "reposts" } as const;
  for (const el of all(document, "button, a, span, li")) {
    if (el.closest(comments)) continue;
    for (const t of [el.getAttribute("aria-label") || "", el.textContent || ""]) {
      const m = /^\s*([\d,]+)\s+(reaction|comment|repost)s?\s*$/i.exec(t);
      const k = m?.[2] ? words[m[2].toLowerCase() as keyof typeof words] : undefined;
      if (m?.[1] && k && !(k in out)) out[k] = Number(m[1].replace(/,/g, ""));
      const o = /\band ([\d,]+) others?\s*$/i.exec(t);
      if (o?.[1] && !("reactions" in out)) out.reactions = Number(o[1].replace(/,/g, "")) + 1;
    }
  }
  return out;
}

// --- posts ---

/** Every outermost card (`card`) on screen as a RawPost (linkedin-posts). */
export function posts(card: string): {
  layout: "classic" | "sdui";
  ids: string[];
  state?: string[];
  tools?: string[];
  text: string;
  links: string[];
  actors: { name: string; url: string }[];
  headline?: string;
  sub?: string;
  body?: string;
  reactions: string;
  comments: string;
}[] {
  const URN = /urn:li:(?:activity|ugcPost|share):\d+/;
  const CMT =
    '[componentkey^="replaceableComment_"], .comments-comments-list, .comments-comment-entity';
  const AUTHOR = /linkedin\.com\/(in|company|showcase|school)\//;
  const outside = (c: Element, el: Element) => {
    const k = el.closest(CMT);
    return !k || !c.contains(k);
  };
  const first = (c: Element, sel: string): H | null =>
    all(c, sel).find((e) => outside(c, e)) || null;
  const text = (el: H | null) => (el ? el.innerText.trim() : "");
  // the first of these that holds a number: its text, else its aria-label
  const count = (c: Element, sels: string[]): string => {
    for (const sel of sels)
      for (const el of all(c, sel)) {
        if (!outside(c, el)) continue;
        const t = text(el) || el.getAttribute("aria-label") || "";
        if (/\d/.test(t)) return t;
      }
    return "";
  };
  const ids = (c: Element): string[] => {
    const keyed = [c, ...all(c, "[data-urn], [data-id]")]
      .flatMap((el) => [el.getAttribute("data-urn"), el.getAttribute("data-id")])
      .filter((v): v is string => !!v && URN.test(v));
    const rest = [c, ...all(c, "*")].flatMap((el) =>
      [...el.attributes].filter((x) => x.name !== "href" && URN.test(x.value)).map((x) => x.value),
    );
    return [...new Set([...keyed, ...rest])];
  };
  // LinkedIn's state keys ("reactionsCount-urn:li:activity:N") in the action buttons' React props
  const STATE = /^[A-Za-z]+-urn:li:(?:activity|ugcPost|share):\d+$/;
  const state = (c: Element): string[] => {
    const out = new Set<string>();
    for (const el of all(c, "button")) {
      if (!outside(c, el)) continue;
      const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
      if (!key) continue;
      const seen = new Set<object>();
      const walk = (o: unknown, depth: number): void => {
        if (!o || typeof o !== "object" || depth > 12 || seen.has(o) || o instanceof Node) return;
        if (seen.size > 2000) return;
        seen.add(o);
        for (const k of Object.keys(o)) {
          if (k === "_owner" || k === "_store") continue;
          const v = (o as Record<string, unknown>)[k];
          if (typeof v === "string") {
            if (STATE.test(v)) out.add(v);
          } else walk(v, depth + 1);
        }
      };
      walk((el as unknown as Record<string, unknown>)[key], 0);
      if (out.size) break;
    }
    return [...out];
  };
  const tools = (c: Element) =>
    all(c, '[componentkey*="-replaceableCommentTools"]')
      .filter((el) => outside(c, el))
      // the selector matches on the attribute: never null
      .map((el) => el.getAttribute("componentkey") ?? "");
  const main = document.querySelector("main") || document;
  return all(main, card)
    .filter((c) => !c.parentElement?.closest(card))
    .map((c) => {
      const links = all(c, "a[href]").map(hrefOf);
      const base = { ids: ids(c), text: c.innerText, links };
      if (c.matches(".feed-shared-update-v2")) {
        const title = c.querySelector<H>(".update-components-actor__title");
        const named = title && (title.querySelector<H>("span[aria-hidden=true]") || title);
        const link = c.querySelector(
          "a.update-components-actor__meta-link, .update-components-actor__container a[href], a.update-components-actor__image",
        );
        const headline = text(c.querySelector<H>(".update-components-actor__description"));
        const sub = text(c.querySelector<H>(".update-components-actor__sub-description"));
        const body = text(c.querySelector<H>(".update-components-text"));
        return {
          layout: "classic" as const,
          ...base,
          actors:
            named && text(named) ? [{ name: text(named), url: link ? hrefOf(link) : "" }] : [],
          ...(headline ? { headline } : {}),
          ...(sub ? { sub } : {}),
          ...(body ? { body } : {}),
          reactions: count(c, [
            ".social-details-social-counts__reactions-count",
            ".social-details-social-counts__social-proof-fallback-number",
            "[aria-label*='reaction']",
          ]),
          comments: count(c, [
            ".social-details-social-counts__comments",
            "[aria-label*='comment']",
          ]),
        };
      }
      const actors: { name: string; url: string }[] = [];
      for (const a of all(c, "a[href]")) {
        const name = text(a);
        const url = hrefOf(a);
        if (outside(c, a) && AUTHOR.test(url) && name && !actors.some((x) => x.url === url))
          actors.push({ name, url });
      }
      const body = text(first(c, '[data-testid="expandable-text-box"]'));
      return {
        layout: "sdui" as const,
        ...base,
        state: state(c),
        tools: tools(c),
        actors,
        ...(body ? { body } : {}),
        reactions: count(c, ["button[aria-label^='Reaction button state']"]),
        comments: count(c, ["button[aria-label='Comment']"]),
      };
    });
}

/** Where the page stands: at its foot or not, its height, its last words. */
export function foot(): { atFoot: boolean; height: number; tail: string } {
  const e = document.scrollingElement || document.documentElement;
  return {
    atFoot: e.scrollTop + innerHeight >= e.scrollHeight - 200,
    height: e.scrollHeight,
    tail: document.body.innerText.slice(-400),
  };
}

// --- notifications, saved ---

/** Each card in the notifications column (`list`): words, links, bold runs, data-urn. */
export function notifications(list: string): {
  text: string;
  links: string[];
  bold: string[];
  urn?: string;
}[] {
  const column = document.querySelector(list);
  return [...(column?.children ?? [])]
    .map((card) => {
      const urn =
        card.getAttribute("data-urn") ?? card.querySelector("[data-urn]")?.getAttribute("data-urn");
      return {
        text: (card as H).innerText,
        links: all(card, "a[href]").map(hrefOf),
        bold: [...new Set(all(card, "strong, b").map((b) => b.innerText.trim()))],
        ...(urn ? { urn } : {}),
      };
    })
    .filter((c) => c.text.trim());
}

/** Each saved-post card (`card`): urn, words, actor and summary, links, images. */
export function saved(card: string): {
  urn: string;
  text: string;
  actor: string;
  summary?: string;
  links: string[];
  images: { alt: string; src: string }[];
}[] {
  return all(document, card).map((c) => {
    const actor = c.querySelector<H>(".entity-result__content-actor");
    const summary = c.querySelector<H>(".entity-result__content-summary");
    return {
      urn: c.getAttribute("data-chameleon-result-urn") || "",
      text: c.innerText,
      actor: actor ? actor.innerText : "",
      ...(summary ? { summary: summary.innerText.replace(/\s*…\s*see more\s*$/i, "").trim() } : {}),
      links: all(c, "a[href]").map(hrefOf),
      images: all<HTMLImageElement>(c, "img").map((i) => ({ alt: i.alt || "", src: i.src || "" })),
    };
  });
}
