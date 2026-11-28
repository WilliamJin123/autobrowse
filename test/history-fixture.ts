import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "../src/runtime/sqlite.js";

type Row = {
  url: string;
  title?: string;
  visits?: number;
  typed?: number;
  last?: number;
  hidden?: number;
};

/** Chrome's History schema, the columns we read. */
export function writeHistory(profileDir: string, rows: Row[]) {
  mkdirSync(join(profileDir, "Default"), { recursive: true });
  const db = openDatabase(join(profileDir, "Default", "History"));
  db.exec(`CREATE TABLE IF NOT EXISTS urls (id INTEGER PRIMARY KEY, url LONGVARCHAR, title LONGVARCHAR,
    visit_count INTEGER DEFAULT 0, typed_count INTEGER DEFAULT 0, last_visit_time INTEGER, hidden INTEGER DEFAULT 0)`);
  const ins = db.prepare(
    "INSERT INTO urls (url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?, ?)",
  );
  for (const r of rows)
    ins.run(r.url, r.title ?? "", r.visits ?? 1, r.typed ?? 0, r.last ?? 1, r.hidden ?? 0);
  db.close();
}
