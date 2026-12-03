/** Instagram (src/browser/flows/instagram-*.ts): page moves the flows make on instagram.com. */
import { scrollsY } from "./dom.js";

/** Scroll every box under main or a dialog that scrolls to its end; false when none can. */
export function scrollComments(): boolean {
  const boxes = [...document.querySelectorAll("main *, [role=dialog] *")].filter((el) =>
    scrollsY(el, 20),
  );
  for (const el of boxes) el.scrollTop = el.scrollHeight;
  return boxes.length > 0;
}

/** The home feed's last post to the bottom, then one screen more; false when no post shows. */
export function feedEnd(): boolean {
  const last = [...document.querySelectorAll("article")].pop();
  if (!last) return false;
  last.scrollIntoView({ block: "end" });
  scrollBy(0, innerHeight);
  return true;
}
