// gate preflight: a wrong Node fails here in a second, not as 30 test files after 9 min (11-30: nvm default was 20)
import { readFileSync } from "node:fs";

const want = Number(
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).engines.node.match(
    /\d+/,
  )[0],
);
const have = Number(process.versions.node.split(".")[0]);
if (have < want) {
  console.error(
    `autobrowse needs Node >=${want}; this shell has ${process.version} (${process.execPath}). nvm use ${want}`,
  );
  process.exit(1);
}
