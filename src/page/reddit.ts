/** Reddit (src/browser/flows/reddit*.ts, workflows/signup-reddit): what the flows read off reddit.com. */

/** A rendered post or comment: its attributes and the body's HTML (reddit-html `ShredditRow`). */
interface Row {
  attrs: Record<string, string>;
  body: string | null;
}

const attrsOf = (e: Element): Record<string, string> =>
  Object.fromEntries(Array.from(e.attributes).map((x) => [x.name, x.value]));
const txt = (e: Element | null | undefined): string | null =>
  e?.textContent?.replace(/\s+/g, " ").trim() || null;

/**
 * GET `url` from this origin with the session's cookies, parse it, read the rows of `kind`
 * (reddit-html `HtmlPage`; each kind's row shape is parsed in Node).
 */
export async function rows(a: {
  url: string;
  kind: "shreddit" | "old" | "oldSearch" | "wwwSearch";
}): Promise<{ status: number; url: string; rows: unknown[]; next: string | null }> {
  const r = await fetch(a.url, { credentials: "include" });
  const text = r.status === 200 ? await r.text() : "";
  const d = new DOMParser().parseFromString(text, "text/html");
  const all = (s: string, root: ParentNode = d) => Array.from(root.querySelectorAll(s));
  let out: unknown[] = [];
  let next: string | null = null;
  if (a.kind === "shreddit") {
    const posts = all("shreddit-post");
    out = posts.map((p) => ({
      attrs: attrsOf(p),
      // the slot wraps the body in a link to the post: the `.md` block inside
      body:
        (p.querySelector('[slot="text-body"] .md') ?? p.querySelector('[slot="text-body"]'))
          ?.innerHTML ?? null,
    }));
    // next page: base64 of the last post's name, padded (unpadded gets an empty page)
    const last = posts.at(-1)?.getAttribute("id");
    next = last ? btoa(last) : null;
  } else if (a.kind === "old") {
    out = all("#siteTable > .thing").map((t) => ({
      attrs: attrsOf(t),
      cls: t.className,
      title: txt(t.querySelector("a.title")),
      flair: txt(t.querySelector(".linkflairlabel")),
      body: t.querySelector(".expando .usertext-body .md")?.innerHTML ?? null,
    }));
    const href = d.querySelector(".next-button a")?.getAttribute("href") ?? "";
    next = /[?&]after=([^&]+)/.exec(href)?.[1] ?? null;
  } else if (a.kind === "oldSearch") {
    out = all(".search-result-link").map((s) => {
      const author = s.querySelector(".search-author .author");
      const title = s.querySelector("a.search-title");
      return {
        name: s.getAttribute("data-fullname") ?? "",
        title: txt(title),
        titleHref: title?.getAttribute("href") ?? null,
        link: s.querySelector("a.search-link")?.getAttribute("href") ?? null,
        score: txt(s.querySelector(".search-score")),
        comments: txt(s.querySelector(".search-comments")),
        commentsHref: s.querySelector(".search-comments")?.getAttribute("href") ?? null,
        time: s.querySelector("time[datetime]")?.getAttribute("datetime") ?? null,
        author: txt(author),
        authorCls: author?.className ?? null,
        sub: txt(s.querySelector(".search-subreddit-link")),
        flair: txt(s.querySelector(".linkflairlabel")),
        body: s.querySelector(".search-result-body .md")?.innerHTML ?? null,
      };
    });
    const href = d.querySelector('.nextprev a[rel~="next"]')?.getAttribute("href") ?? "";
    next = /[?&]after=([^&]+)/.exec(href)?.[1] ?? null;
  } else {
    out = all('[data-testid="search-post-unit"]').map((u) => ({
      ctx:
        u
          .querySelector("search-telemetry-tracker[data-faceplate-tracking-context]")
          ?.getAttribute("data-faceplate-tracking-context") ?? null,
      href: u.querySelector('a[data-testid="post-title"]')?.getAttribute("href") ?? null,
      time: u.querySelector("faceplate-timeago")?.getAttribute("ts") ?? null,
      // `<faceplate-number number="227">`: the count only in the attribute
      counts:
        all('[data-testid="search-counter-row"] span', u)
          .map((e) => {
            const n = e.querySelector("faceplate-number")?.getAttribute("number");
            return n ? `${n} ${txt(e) ?? ""}` : "";
          })
          .join(" ")
          .trim() || null,
    }));
    const more = all("faceplate-partial")
      .map((p) => p.getAttribute("src") ?? "")
      .find((s) => s.includes("/svc/shreddit/search") && s.includes("cursor="));
    next = more ? (/[?&]cursor=([^&]+)/.exec(more)?.[1] ?? null) : null;
  }
  return { status: r.status, url: r.url, rows: out, next };
}

/** The rendered www thread: the post, and each comment with its place and text. */
export function thread(): { post: Row | null; comments: Row[] } {
  const post = document.querySelector("shreddit-post");
  return {
    post: post
      ? {
          attrs: attrsOf(post),
          body:
            (
              post.querySelector('[slot="text-body"] .md') ??
              post.querySelector('[slot="text-body"]')
            )?.innerHTML ?? null,
        }
      : null,
    comments: [...document.querySelectorAll("shreddit-comment")].map((c) => ({
      attrs: attrsOf(c),
      body: c.querySelector('[slot="comment"]')?.innerHTML ?? null,
    })),
  };
}

/** A refused old-Reddit form's shown errors, as `[code, message, field]`. */
export function formErrors(scope: string): [string, string, string][] {
  return [...document.querySelectorAll<HTMLElement>(`${scope} .error`)]
    .filter((e) => e.offsetParent !== null && (e.textContent ?? "").trim() !== "")
    .map((e) => {
      const cls = e.className.split(/\s+/).filter(Boolean);
      const code = cls.find((c) => c !== "error" && !c.startsWith("field-")) ?? "REFUSED";
      const field = (cls.find((c) => c.startsWith("field-")) ?? "").replace(/^field-/, "");
      return [code, (e.textContent ?? "").trim(), field];
    });
}

/** An old-Reddit form's first status line; "" when none. */
export function formStatus(scope: string): string {
  return (
    [...document.querySelectorAll(`${scope} .status`)]
      .map((e) => (e.textContent ?? "").trim())
      .find(Boolean) ?? ""
  );
}

const me = (): string => document.querySelector("#header .user a")?.textContent?.trim() ?? "";

/** The signed-in account's name from old Reddit's header; "" when signed out. */
export function signedIn(): string {
  return me();
}

/** The fullnames of the comments on the page by the signed-in account. */
export function mine(): string[] {
  const who = me();
  return [...document.querySelectorAll(".thing.comment")]
    .filter((c) => who !== "" && c.getAttribute("data-author") === who)
    .map((c) => c.getAttribute("data-fullname") ?? c.id.replace(/^thing_/, ""));
}
