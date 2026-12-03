/** LEARN (D2L, src/browser/flows/learn.ts): course list tables and quiz pages. */

/** Each row of the page's tables: its title cell's words and the other cells' words. */
export function listRows(): { name: string; cells: string[] }[] {
  return [...document.querySelectorAll("table tr")].flatMap((tr) => {
    const cells = [...tr.querySelectorAll(":scope > td, :scope > th")];
    const first = cells[0];
    const title = first?.querySelector("strong, a, label");
    // section and column headers: no second cell, or `th scope=col`
    if (!first || cells.length < 2 || !title || first.getAttribute("scope") === "col") return [];
    return [
      { name: title.textContent ?? "", cells: cells.slice(1).map((c) => c.textContent ?? "") },
    ];
  });
}

/** Question `question`'s options in the quiz body: id, input type, checked, its words. */
export function options(
  body: Element,
  question: number,
): { id: string; type: string; checked: boolean; text: string }[] | null {
  const all = [...body.querySelectorAll("h2, fieldset")];
  const at = all.findIndex(
    (e) =>
      e.tagName === "H2" && new RegExp(`^\\s*Question ${question}\\b`).test(e.textContent ?? ""),
  );
  const set = at < 0 ? undefined : all.slice(at + 1).find((e) => e.tagName === "FIELDSET");
  if (!set) return null;
  return [...set.querySelectorAll<HTMLInputElement>("input[type=radio], input[type=checkbox]")].map(
    (i) => {
      const block = i.closest("tr")?.querySelector("d2l-html-block");
      const html = document.createElement("template");
      html.innerHTML = block?.getAttribute("html") ?? "";
      return {
        id: i.id,
        type: i.type ?? "",
        checked: !!i.checked,
        text: html.content.textContent ?? "",
      };
    },
  );
}

/** Questions in the quiz body with options and none picked. */
export function blanks(body: Element): number {
  return [...body.querySelectorAll("fieldset")].filter(
    (f) =>
      f.querySelector("input[type=radio], input[type=checkbox]") &&
      !f.querySelector("input:checked"),
  ).length;
}
