/** The film terminal page (ttyd's xterm, src/film/director.ts): its `term` global lives in the page's world. */

interface TermLike {
  buffer: {
    active: {
      length: number;
      getLine(i: number): { translateToString(trim: boolean): string } | undefined;
    };
  };
}

const termOf = () => (globalThis as unknown as { term?: TermLike }).term;

/**
 * The terminal is up.
 * @main
 */
export function ready(): boolean {
  return Boolean(termOf());
}

/**
 * The terminal's text, scrollback and all.
 * @main
 */
export function text(): string {
  const t = termOf();
  if (!t) return "";
  const b = t.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
  return lines.join("\n").trimEnd();
}

/**
 * Refit the terminal to its new box.
 * @main
 */
export function refit(): void {
  window.dispatchEvent(new Event("resize"));
}
