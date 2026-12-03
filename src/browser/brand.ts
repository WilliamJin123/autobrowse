/**
 * `web GET /brand`: what a person sees of a site's brand, read from one rendered page
 * (designs/2026-11-05-brand-probe.md). Computed styles (src/page/brand.ts), so a site whose
 * colours are set by script (no static stylesheet says them) still answers.
 */
import type { Page } from "playwright";
import { type PageResult, pageCall } from "./page-world.js";

/** The shape `@william_jin/read` votes on (`brand/brand.ts`, `BrandProbe`). */
export type BrandStyles = PageResult<"brand.readBrand">;

export const BRAND_CAPS = { headings: 6, buttons: 20, links: 30, logos: 12, svgChars: 20_000 };

const SETTLE_MS = 5_000;

/** One loaded page's brand styles; set the light scheme before the page loads. */
export async function brandStyles(page: Page): Promise<BrandStyles> {
  // Script-built styles land after `load`: wait for the network to go quiet, 5 s at most.
  await page.waitForLoadState("networkidle", { timeout: SETTLE_MS }).catch(() => undefined);
  return pageCall(page, "brand.readBrand", BRAND_CAPS);
}
