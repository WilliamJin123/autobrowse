/**
 * Its own process, so the note goes out also when the CLI that made the save ends at once:
 * `node busy-note.ts <text>` sends the text over every channel that reaches a person.
 */
import { boot } from "./owner.js";
import { channelsFor, gmailFor } from "./services-reach.js";

const text = process.argv[2];
if (text) {
  const { settings } = boot();
  const people = channelsFor(settings, gmailFor(settings)).filter((c) => c.note);
  await Promise.allSettled(people.map((c) => c.note?.(text)));
}
process.exit(0);
