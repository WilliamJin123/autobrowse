/** Threads (src/browser/flows/threads-*.ts): what the flows read off threads.com. */

/** Each feed card as plain fields (threads-act `Card`); Node drops replies and cards with no post link. */
export function cards(): {
  post: string;
  at: string;
  spans: string[];
  counts: Record<string, string>;
  text: string;
}[] {
  return [...document.querySelectorAll<HTMLElement>("[data-pressable-container]")].map((c) => ({
    post:
      [...c.querySelectorAll("a[href*='/post/']")]
        .map((a) => a.getAttribute("href"))
        .find(Boolean) ?? "",
    at: c.querySelector("time")?.getAttribute("datetime") ?? "",
    spans: [...c.querySelectorAll<HTMLElement>("span[dir=auto]")].map((s) => s.innerText.trim()),
    // each button's count by its icon's title (Like, Reply)
    counts: Object.fromEntries(
      [...c.querySelectorAll<HTMLElement>("[role=button]")].map((b) => [
        b.querySelector("title")?.textContent ?? "",
        b.innerText.trim(),
      ]),
    ),
    text: c.innerText,
  }));
}
