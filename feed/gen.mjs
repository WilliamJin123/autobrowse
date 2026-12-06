// queue-feed.mjs → queue-feed.schema.json (the hub host's read check). node feed/gen.mjs [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { Feed } from "./queue-feed.mjs";

const out = new URL("./queue-feed.schema.json", import.meta.url);
const schema = z.toJSONSchema(Feed, { target: "draft-2020-12", unrepresentable: "any" });
// --check compares parsed JSON: biome owns the file's format
if (!process.argv.includes("--check")) writeFileSync(out, `${JSON.stringify(schema, null, 2)}\n`);
else if (JSON.stringify(JSON.parse(readFileSync(out, "utf8"))) !== JSON.stringify(schema)) {
  console.error("queue-feed.schema.json is stale: node feed/gen.mjs");
  process.exit(1);
}
