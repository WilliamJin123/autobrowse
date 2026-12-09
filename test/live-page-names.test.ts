// the live pages' inline scripts share one global scope and no linter reads them:
// a second top-level `function x` replaces the first without an error (rowEl, kindOf in WA-1639)
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const topNames = (src: string) => {
  const f = ts.createSourceFile("page.js", src, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const out: string[] = [];
  for (const st of f.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) out.push(st.name.text);
    else if (ts.isClassDeclaration(st) && st.name) out.push(st.name.text);
    else if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name)) out.push(d.name.text);
        else
          for (const el of (d.name as ts.BindingPattern).elements)
            if (ts.isBindingElement(el) && ts.isIdentifier(el.name)) out.push(el.name.text);
      }
  }
  return out;
};

describe("live pages: one top-level name each", () => {
  for (const page of ["hub", "viewer"]) {
    it(page, () => {
      const html = readFileSync(`assets/live-view/${page}.html`, "utf8");
      const names = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].flatMap((m) =>
        topNames(m[1]),
      );
      expect(names.length).toBeGreaterThan(50);
      expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    });
  }
});
