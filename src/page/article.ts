/** Article text (src/browser/article.ts): Mozilla Readability, bundled into the snippet. */
import { isProbablyReaderable, Readability } from "@mozilla/readability";

/** Readability's parse plus the page's `innerText` length; `skip` says why there is none. */
export function readArticle(): {
  skip?: string;
  title?: string | null;
  byline?: string | null;
  site?: string | null;
  text?: string;
  pageChars: number;
} {
  const pageChars = (document.body?.innerText ?? "").length;
  if (!isProbablyReaderable(document))
    return { skip: "not an article (Readability's pre-check)", pageChars };
  const a = new Readability(document.cloneNode(true) as Document).parse();
  if (!a?.textContent) return { skip: "Readability found no article", pageChars };
  return {
    title: a.title || null,
    byline: a.byline || null,
    site: a.siteName || null,
    text: a.textContent,
    pageChars,
  };
}
