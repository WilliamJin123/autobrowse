/** Answer engines (src/browser/flows/answer-engines.ts, perplexity-ask.ts): the answer as it streams. */

type H = HTMLElement;
type Read = { done: boolean; text: string; links: [string, string][]; wall: string | null };

/** A sign-in or limit dialog's words over the page, cut to 300. */
function wall(): string | null {
  const d = [...document.querySelectorAll<H>("[role=dialog]")]
    .map((e) => e.innerText)
    .find((t) => /log in|sign in|sign up|limit/i.test(t));
  return d ? d.slice(0, 300) : null;
}

const linksIn = (el: Element): [string, string][] =>
  [...el.querySelectorAll<HTMLAnchorElement>("a[href^=http]")].map((l) => [l.href, l.innerText]);

/** ChatGPT's last assistant message: done when complete, its words and links, any wall. */
export function chatgpt(): Read {
  const a = [...document.querySelectorAll<H>("li[data-message-role=assistant]")].at(-1);
  const w = wall();
  if (!a) return { done: false, text: "", links: [], wall: w };
  return {
    done: a.hasAttribute("data-message-complete"),
    text: a.innerText.trim(),
    links: linksIn(a),
    wall: w,
  };
}

/** Gemini's last response: done when no Stop button shows, its words and links, any wall. */
export function gemini(): Read {
  const r = [...document.querySelectorAll<H>("model-response")].at(-1);
  const w = wall();
  const c = r?.querySelector<H>("message-content") ?? r;
  if (!c) return { done: false, text: "", links: [], wall: w };
  return {
    done: !document.querySelector("button[aria-label*=Stop i]"),
    text: c.innerText.trim(),
    links: linksIn(c),
    wall: w,
  };
}

/** Perplexity's answer prose without citation chips and controls; "" before it shows. */
export function perplexityAnswer(): string {
  const p = document.querySelector("main .prose");
  if (!p) return "";
  const c = p.cloneNode(true) as H;
  for (const e of c.querySelectorAll("[data-pplx-citation], .citation, button, svg, img"))
    e.remove();
  c.style.cssText = "position:fixed;left:-99999px;top:0;width:800px";
  document.body.appendChild(c);
  const t = c.innerText;
  c.remove();
  return t
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Perplexity's Sources tab: each card's link, then its lines. */
export function perplexitySources(): string[][] {
  const panel = document.querySelector("[role=tabpanel][id$=content-sources]");
  if (!panel) return [];
  return [...panel.querySelectorAll<HTMLAnchorElement>("a[href^=http]")].map((a) => [
    a.href,
    ...a.innerText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
  ]);
}
