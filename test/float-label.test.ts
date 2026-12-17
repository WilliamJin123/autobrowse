import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { HUMAN_PACE, handsFor } from "../src/browser/human/index.js";

// UKG's reset page: a label floats over the whole empty box until it has text (12-17).
const box = (over: string) => `
  <div style="position:relative;width:320px;height:50px">
    <input id="again" type="password" style="width:320px;height:50px">${over}
  </div>`;
const COVER = "position:absolute;inset:0";

describe("a field under its floating label", () => {
  it("takes the click and the keys; another control's cover still stops it", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const hands = handsFor(HUMAN_PACE, Math.random);
      await page.setContent(box(`<label for="again" style="${COVER}"><b>Re-enter</b></label>`));
      await hands.type(page.locator("#again"), "Ab1!", { timeout: 5_000 });
      expect(await page.locator("#again").inputValue()).toBe("Ab1!");
      await page.setContent(box(`<label for="other" style="${COVER}">Other</label>`));
      await expect(hands.click(page.locator("#again"), { timeout: 1_000 })).rejects.toThrow(
        /intercepts pointer events/,
      );
    } finally {
      await browser.close();
    }
  }, 30_000);
});
