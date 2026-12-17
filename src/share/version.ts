import { readFileSync } from "node:fs";

/** This autobrowse's version, from its package.json. */
export const autobrowseVersion = (): string =>
  (
    JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
      version: string;
    }
  ).version;
