import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** assets/live-view: the viewer, the hub and the toast pages, and their machines bundle */
export const LIVE_DIR = fileURLToPath(new URL("../../assets/live-view/", import.meta.url));
/** the pages' one external script, as the harness serves it; every real host inlines it */
const MACHINES_TAG = '<script src="machines.js"></script>';

/**
 * A live page as the app shows it: machines.js inlined. Its hosts load no script by URL (the hub's
 * abhub scheme answers every path with the hub; the viewer's server answers only its token).
 */
export function livePage(name: string): string {
  const html = readFileSync(join(LIVE_DIR, name), "utf8");
  if (!html.includes(MACHINES_TAG)) return html;
  const js = readFileSync(join(LIVE_DIR, "machines.js"), "utf8").replaceAll(
    "</script",
    "<\\/script",
  );
  return html.replace(MACHINES_TAG, () => `<script>${js}</script>`);
}
