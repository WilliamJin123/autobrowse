/**
 * Article text (PinchTab audit P7): Mozilla Readability (Firefox's reader view, Apache 2.0), run
 * in the isolated world (src/page/article.ts), so the page never sees it. Opt-in: most pages
 * are apps, not articles.
 * - `isProbablyReaderable` first: a cheap, deterministic skip, no extraction on a non-article.
 * - PinchTab's fallback: an article under 25 % of the page's `innerText` chars, on a page of
 *   400+ chars, is a bad cut; the caller answers layout text instead.
 */
import type { Page } from "playwright";
import { type PageResult, pageCall } from "./page-world.js";

const MIN_SHARE = 0.25;
const MIN_PAGE_CHARS = 400;

export type Article =
  | {
      article: true;
      title: string | null;
      byline: string | null;
      site: string | null;
      text: string;
    }
  /** No article: the caller falls back to layout text. */
  | { article: false; why: string };

type Parsed = PageResult<"article.readArticle">;

/** Judges a parse: kept, or why not (pure, for tests). */
export function judge(p: Parsed): Article {
  if (p.skip) return { article: false, why: p.skip };
  const text = (p.text ?? "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (p.pageChars >= MIN_PAGE_CHARS && text.length < p.pageChars * MIN_SHARE)
    return {
      article: false,
      why: `article was ${text.length} of ${p.pageChars} page chars (under 25 %)`,
    };
  return {
    article: true,
    title: p.title ?? null,
    byline: p.byline ?? null,
    site: p.site ?? null,
    text,
  };
}

export async function articleText(page: Page): Promise<Article> {
  return judge(await pageCall(page, "article.readArticle"));
}
