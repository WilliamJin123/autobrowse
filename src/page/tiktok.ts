/** TikTok (src/browser/flows/tiktok-*.ts): what the flows read off tiktok.com. */

/**
 * The form's checkboxes and switches by the label beside each: ids are random per load. `press`
 * is what a person clicks (a checkbox's `<label>`, a switch's `[aria-checked]`; the input is
 * hidden); `shown`: on screen now (the panel starts hidden).
 */
export function toggles(): { id: string; checked: boolean; shown: boolean; label: string }[] {
  return [...document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].map((i) => {
    let e: HTMLElement | null = i;
    for (let k = 0; k < 6 && e && !(e.innerText || "").trim(); k++) e = e.parentElement;
    const press = i.closest("label") ?? i.closest("[aria-checked]");
    const on = (i.closest("[aria-checked]") ?? i).getAttribute("aria-checked");
    return {
      id: i.id,
      checked: on === "true" || on === "false" ? on === "true" : i.checked,
      shown: !!press && press.getClientRects().length > 0,
      label: (e?.innerText || "").replace(/\s+/g, " ").trim(),
    };
  });
}

/** Scroll the first comment panel that can scroll to its end; false when none can. */
export function scrollComments(): boolean {
  const box = [
    ...document.querySelectorAll('[class*="CommentList"], [class*="comment-list"]'),
  ].find((el) => el.scrollHeight > el.clientHeight + 10);
  if (!box) return false;
  box.scrollTop = box.scrollHeight;
  return true;
}
