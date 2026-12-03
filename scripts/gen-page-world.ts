/**
 * Writes src/browser/page-world.gen.ts from src/page (designs/2026-12-02-page-world.md):
 * each exported function of a top-level file there, bundled by esbuild into one self-contained
 * snippet, plus its arg and result types, expanded, read with the TypeScript checker.
 * `pnpm gen:page` after a page change; `--check` (in `pnpm lint`) fails when the file is stale.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { build } from "esbuild";
import ts from "typescript";

const ROOT = join(import.meta.dirname, "..");
const DIR = join(ROOT, "src/page");
const OUT = join(ROOT, "src/browser/page-world.gen.ts");
/** Helpers and data shapes, never called through the doors; mask-hit.ts is also imported by Node (no DOM). */
const NOT_ENTRIES = new Set(["dom.ts", "types.ts", "mask-hit.ts"]);

const config = ts.getParsedCommandLineOfConfigFile(
  join(DIR, "tsconfig.json"),
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    },
  },
);
if (!config) throw new Error("no src/page/tsconfig.json");
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();

type On = "page" | "element" | "elements";
interface Entry {
  key: string;
  file: string;
  name: string;
  on: On;
  main: boolean;
  arg: string | null;
  result: string;
}

const fails: string[] = [];
const isLib = (d: ts.Declaration) => program.isSourceFileDefaultLibrary(d.getSourceFile());

/** An Element (or subtype) from lib.dom. */
function isElement(t: ts.Type): boolean {
  const seen = new Set<ts.Type>();
  const walk = (x: ts.Type): boolean => {
    if (seen.has(x)) return false;
    seen.add(x);
    const s = x.getSymbol();
    if (s?.name === "Element" && s.declarations?.some(isLib)) return true;
    if (x.isClassOrInterface()) return (checker.getBaseTypes(x) ?? []).some(walk);
    return false;
  };
  return walk(t);
}

/** The type as a JSON shape, written out in full; DOM and class types fail (`where`). */
function shapeOf(t: ts.Type, where: string, elementOk: boolean, depth = 0): string {
  if (depth > 10) {
    fails.push(`${where}: type nests past 10`);
    return "unknown";
  }
  const f = t.flags;
  if (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return "unknown";
  if (f & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) return "undefined";
  if (f & ts.TypeFlags.Null) return "null";
  if (f & ts.TypeFlags.Never) return "never";
  if (f & ts.TypeFlags.StringLiteral) return JSON.stringify((t as ts.StringLiteralType).value);
  if (f & (ts.TypeFlags.NumberLiteral | ts.TypeFlags.BooleanLiteral))
    return checker.typeToString(t);
  if (f & ts.TypeFlags.String) return "string";
  if (f & ts.TypeFlags.Number) return "number";
  if (f & ts.TypeFlags.Boolean) return "boolean";
  if (t.isUnion()) return unionOf(t.types, where, elementOk, depth);
  if (elementOk && isElement(t)) return "ElementHandle";
  if (checker.isArrayType(t)) {
    const [el] = checker.getTypeArguments(t as ts.TypeReference);
    return `(${el ? shapeOf(el, where, false, depth + 1) : "unknown"})[]`;
  }
  if (checker.isTupleType(t))
    return `[${checker
      .getTypeArguments(t as ts.TypeReference)
      .map((e) => shapeOf(e, where, false, depth + 1))
      .join(", ")}]`;
  if (t.getCallSignatures().length > 0) {
    fails.push(`${where}: a function does not cross to Node`);
    return "never";
  }
  if (f & ts.TypeFlags.Object || t.isIntersection()) {
    const sym = t.getSymbol();
    if (sym?.declarations?.some(isLib) && sym.name !== "__type" && sym.name !== "__object") {
      fails.push(`${where}: ${sym.name} is not JSON data (DOM or built-in)`);
      return "never";
    }
    const index = checker.getIndexInfoOfType(t, ts.IndexKind.String);
    const props = checker.getPropertiesOfType(t).map((p) => {
      const pt = checker.getTypeOfSymbol(p);
      const opt = p.flags & ts.SymbolFlags.Optional ? "?" : "";
      // optional drops `undefined` only; `null` stays a value
      const v =
        opt && pt.isUnion()
          ? unionOf(
              pt.types.filter((x) => !(x.flags & ts.TypeFlags.Undefined)),
              `${where}.${p.name}`,
              false,
              depth + 1,
            )
          : shapeOf(pt, `${where}.${p.name}`, false, depth + 1);
      const k = /^[A-Za-z_$][\w$]*$/.test(p.name) ? p.name : JSON.stringify(p.name);
      // absent, never undefined: the Node side runs exactOptionalPropertyTypes
      return `${k}${opt}: ${v}`;
    });
    if (index) props.push(`[k: string]: ${shapeOf(index.type, `${where}[k]`, false, depth + 1)}`);
    return `{ ${props.join("; ")} }`;
  }
  fails.push(`${where}: type ${checker.typeToString(t)} is not JSON data`);
  return "never";
}

function unionOf(types: ts.Type[], where: string, elementOk: boolean, depth: number): string {
  const bools = types.filter((p) => p.flags & ts.TypeFlags.BooleanLiteral);
  const rest = types.filter((p) => !(p.flags & ts.TypeFlags.BooleanLiteral));
  const parts = [
    ...(bools.length === 2 ? ["boolean"] : bools.map((b) => checker.typeToString(b))),
    ...rest.map((p) => shapeOf(p, where, elementOk, depth + 1)),
  ];
  return [...new Set(parts)].join(" | ");
}

function entriesOf(sf: ts.SourceFile): Entry[] {
  const file = basename(sf.fileName, ".ts");
  const mod = checker.getSymbolAtLocation(sf);
  if (!mod) return [];
  const out: Entry[] = [];
  for (const sym of checker.getExportsOfModule(mod)) {
    const decl = sym.valueDeclaration;
    if (!decl) continue;
    const key = `${file}.${sym.name}`;
    const sigs = checker.getTypeOfSymbolAtLocation(sym, decl).getCallSignatures();
    if (sigs.length !== 1 || !sigs[0]) {
      fails.push(`${key}: export one function with one signature`);
      continue;
    }
    const sig = sigs[0];
    const params = sig.getParameters().map((p) => checker.getTypeOfSymbolAtLocation(p, decl));
    const first = params[0];
    let on: On = "page";
    if (first && isElement(first)) on = "element";
    else if (first && checker.isArrayType(first)) {
      const [el] = checker.getTypeArguments(first as ts.TypeReference);
      if (el && isElement(el)) on = "elements";
    }
    const argT = on === "page" ? params[0] : params[1];
    if (params.length > (on === "page" ? 1 : 2))
      fails.push(`${key}: one argument only; pass an object`);
    const main = ts.getJSDocTags(decl).some((t) => t.tagName.text === "main");
    out.push({
      key,
      file: sf.fileName,
      name: sym.name,
      on,
      main,
      arg: argT ? shapeOf(argT, `${key} arg`, true) : null,
      result: shapeOf(
        checker.getAwaitedType(sig.getReturnType()) ?? sig.getReturnType(),
        `${key} result`,
        false,
      ),
    });
  }
  return out;
}

const diags = ts.getPreEmitDiagnostics(program);
if (diags.length) {
  console.error(
    ts.formatDiagnosticsWithColorAndContext(diags, {
      ...ts.sys,
      getCanonicalFileName: (f) => f,
      getNewLine: () => "\n",
      getCurrentDirectory: () => ROOT,
    }),
  );
  process.exit(1);
}

const entries = program
  .getSourceFiles()
  .filter(
    (sf) => sf.fileName.startsWith(`${DIR}/`) && !sf.fileName.slice(DIR.length + 1).includes("/"),
  )
  .filter((sf) => !NOT_ENTRIES.has(basename(sf.fileName)))
  .flatMap(entriesOf)
  .sort((a, b) => a.key.localeCompare(b.key));

const bundled = await build({
  entryPoints: entries.map((e) => ({ in: `page:${e.key}`, out: e.key })),
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  target: "chrome120",
  outdir: "/page-world",
  minifyWhitespace: true,
  minifySyntax: true,
  keepNames: false,
  legalComments: "none",
  logLevel: "silent",
  plugins: [
    {
      name: "page-entry",
      setup(b) {
        b.onResolve({ filter: /^page:/ }, (a) => ({ path: a.path.slice(5), namespace: "page" }));
        b.onLoad({ filter: /.*/, namespace: "page" }, (a) => {
          const e = entries.find((x) => x.key === a.path);
          if (!e) throw new Error(`no entry ${a.path}`);
          return {
            contents: `export { ${e.name} as default } from ${JSON.stringify(e.file)};`,
            resolveDir: DIR,
            loader: "ts",
          };
        });
      },
    },
  ],
});

/** esbuild's ESM chunk → an expression that yields the function. */
const srcOf = new Map<string, string>();
for (const o of bundled.outputFiles) {
  const key = basename(o.path, ".js");
  const m = /export\s*\{\s*([\w$]+)\s+as\s+default\s*\}\s*;?\s*$/.exec(o.text);
  if (!m) {
    fails.push(`${key}: esbuild output has no default export`);
    continue;
  }
  const body = o.text.slice(0, m.index).trim();
  srcOf.set(key, `(()=>{${body}return ${m[1]}})()`);
}

if (fails.length) {
  console.error(`gen-page-world: ${fails.length} problem(s)\n  ${fails.join("\n  ")}`);
  process.exit(1);
}

const usesHandle = entries.some((e) => e.arg?.includes("ElementHandle"));
const lines = [
  "// Generated by scripts/gen-page-world.ts from src/page: `pnpm gen:page`. Do not edit.",
  ...(usesHandle ? ['import type { ElementHandle } from "playwright";', ""] : [""]),
  "/** Each page function: what it runs on, its arg and its result (JSON). */",
  "export interface PageFns {",
  ...entries.map(
    (e) =>
      `  ${JSON.stringify(e.key)}: { on: ${JSON.stringify(e.on)}; arg: ${e.arg ?? "undefined"}; result: ${e.result} };`,
  ),
  "}",
  "",
  "/** Each page function's world and its bundled source (an expression that yields the function). */",
  "export const PAGE_FNS: { [K in keyof PageFns]: { main: boolean; src: string } } = {",
  ...entries.map(
    (e) =>
      `  ${JSON.stringify(e.key)}: { main: ${e.main}, src: ${JSON.stringify(srcOf.get(e.key))} },`,
  ),
  "};",
  "",
];
const text = lines.join("\n");

if (process.argv.includes("--check")) {
  let now = "";
  try {
    now = readFileSync(OUT, "utf8");
  } catch {}
  if (now !== text) {
    console.error("src/browser/page-world.gen.ts is stale: run `pnpm gen:page`");
    process.exit(1);
  }
} else {
  writeFileSync(OUT, text);
  console.log(`page-world: ${entries.length} functions`);
}
