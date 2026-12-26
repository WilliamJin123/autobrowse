import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { chooseForm, chooseOption } from "../src/browser/flow.js";
import { instantHands } from "../src/browser/human/index.js";

describe("chooseOption", () => {
  it("picks on a native select, and on a custom dropdown by opening it and clicking the option", async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.setContent(`
      <select id="native"><option>January</option><option>June</option></select>
      <div>
        <button id="open" aria-haspopup="listbox" onclick="document.getElementById('list').hidden=false">Month</button>
        <ul id="list" role="listbox" hidden>
          <li role="option" onclick="document.getElementById('picked').textContent='January'">January</li>
          <li role="option" onclick="document.getElementById('picked').textContent='June'">June</li>
        </ul>
        <span id="picked"></span>
      </div>`);
    await chooseOption(page.locator("#native"), "June", 2_000);
    expect(await page.locator("#native").inputValue()).toBe("June");
    await chooseOption(page.locator("#open"), "June", 2_000);
    expect(await page.locator("#picked").textContent()).toBe("June");
    await expect(chooseOption(page.locator("#open"), "Smarch", 500)).rejects.toThrow();
    await browser.close();
  });

  it("paste picks from a dropdown of plain divs, the way place fills a card expiry", async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.setContent(`
      <div id="month"><div id="trigger" onclick="document.getElementById('list').hidden=false">01</div></div>
      <div id="list" hidden>
        <div onclick="document.getElementById('trigger').textContent='01'">01</div>
        <div onclick="document.getElementById('trigger').textContent='07'">07</div>
      </div>
      <input id="name">`);
    await instantHands.paste(page.locator("#trigger"), "07", { timeout: 2_000 });
    expect(await page.locator("#trigger").textContent()).toBe("07");
    await instantHands.paste(page.locator("#name"), "Ann", { timeout: 2_000 });
    expect(await page.locator("#name").inputValue()).toBe("Ann");
    await browser.close();
  });

  it("paste picks month 03 on a native select that spells it 3, and keeps 03 where it is listed", async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.setContent(`
      <select id="short"><option value="">Choose a month</option><option value="3">3 - March</option></select>
      <select id="padded"><option value="3">other</option><option value="03">March</option></select>`);
    await instantHands.paste(page.locator("#short"), "03", { timeout: 2_000 });
    expect(await page.locator("#short").inputValue()).toBe("3");
    await instantHands.paste(page.locator("#padded"), "03", { timeout: 2_000 });
    expect(await page.locator("#padded").inputValue()).toBe("03");
    await browser.close();
  });

  it("chooseForm: a toggle list of plain divs, spelled its own way, open or not; never a stray text", async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    const row = (v: string) =>
      `<div onclick="b.firstChild.textContent='${v}'; list.hidden=true">${v}</div>`;
    const list = (label: string, rows: string[], stray = "") =>
      page.setContent(`<p>${stray}</p>
        <button id="b" onclick="list.hidden=!list.hidden"><span>${label}</span> <i>v</i></button>
        <div id="list" hidden>${rows.map(row).join("")}</div>`);
    const month = ["April", "4", "04", "Apr"];
    const b = page.locator("#b");
    const label = () => b.locator("span").textContent();

    await list("Month", ["Month", "Jan", "Feb", "Mar", "Apr"], "4");
    expect(await chooseForm(b, month, 2_000)).toBe(true);
    expect(await label()).toBe("Apr");

    await list("Month", ["Month", "Jan", "Feb", "Mar", "Apr"]);
    await b.click(); // already open: the press shuts it
    expect(await chooseForm(b, month, 2_000)).toBe(true);
    expect(await label()).toBe("Apr");

    await list("Day", ["1", "2"], "7");
    expect(await chooseForm(b, ["7", "07"], 2_000)).toBe(false);
    expect(await label()).toBe("Day");
    await browser.close();
  }, 30_000);

  it("opens a 0x0 combobox by its box and scrolls a long list to the option (Discord's years)", async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.setContent(`
      <div id="host" style="width:120px;height:40px;border:1px solid" onclick="open_()">
        <div role="combobox" aria-label="Year" style="width:0;height:0;overflow:hidden"></div>
        <span id="picked">Year</span>
      </div>
      <div id="list" role="listbox" hidden style="height:160px;overflow:auto;position:relative">
        <div id="rows" style="height:${40 * 32}px"></div>
      </div>
      <script>
        // Only the rows in view exist, as a virtualized list renders them.
        const years = Array.from({ length: 40 }, (_, i) => String(2026 - i));
        const list = document.getElementById("list"), rows = document.getElementById("rows");
        function paint() {
          const first = Math.floor(list.scrollTop / 32);
          rows.innerHTML = years
            .slice(first, first + 6)
            .map((y, i) => \`<div role="option" style="position:absolute;top:\${(first + i) * 32}px;height:32px">\${y}</div>\`)
            .join("");
        }
        list.addEventListener("click", (e) => {
          if (e.target.getAttribute("role") === "option") document.getElementById("picked").textContent = e.target.textContent;
        });
        list.addEventListener("scroll", paint);
        function open_() { list.hidden = false; paint(); }
      </script>`);
    await chooseOption(page.getByRole("combobox", { name: "Year" }), "2007", 2_000);
    expect(await page.locator("#picked").textContent()).toBe("2007");
    await browser.close();
  });
});
