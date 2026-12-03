/** AWS CLI sign-in (src/browser/flows/aws-cli-login.ts): pick the session card, catch the copied code. */

/**
 * Press "Copy verification code" and catch what it writes: the page's own handler calls the
 * clipboard, so the catch sits in its world.
 * @main
 */
export function copyCode(): string {
  let captured = "";
  navigator.clipboard.writeText = (t: string) => {
    captured = t;
    return Promise.resolve();
  };
  const button = [...document.querySelectorAll("button")].find((b) =>
    /copy verification code/i.test(b.getAttribute("aria-label") ?? b.textContent ?? ""),
  );
  if (!button) throw new Error("no copy button");
  button.click();
  return captured;
}

/**
 * Press the session card for `who` (else one naming an account id, else the first leaf that is
 * not page chrome). React handlers are not `onclick`: text decides, the nearest `onclick` presses.
 */
export function pickSession(who: string | null): void {
  const leaves = [...document.querySelectorAll<HTMLElement>("div, span")].filter(
    (e) => e.childElementCount === 0 && e.textContent?.trim(),
  );
  const leaf = who
    ? leaves.find((e) => e.textContent?.trim() === who)
    : (leaves.find((e) => /\b\d{4}-?\d{4}-?\d{4}\b/.test(e.textContent ?? "")) ??
      leaves.find(
        (e) => !/^(english|feedback|privacy|terms)$|new session/i.test(e.textContent?.trim() ?? ""),
      ));
  if (!leaf)
    throw new Error(
      `no session card among: ${leaves
        .slice(0, 30)
        .map((e) => (e.textContent ?? "").trim().replace(/\d/g, "#").slice(0, 40))
        .join(" | ")}`,
    );
  let n: HTMLElement | null = leaf;
  while (n && !n.onclick) n = n.parentElement;
  (n ?? leaf).click();
}
