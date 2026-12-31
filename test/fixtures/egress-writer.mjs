// One writer for test/blocks.test.ts: adds 1 byte to exit `resi` N times in the shared file.
// Run with tsx: blocks.ts imports by `.js` names.
import { fileStore } from "../../src/browser/blocks.ts";

const [file, times] = process.argv.slice(2);
const store = fileStore(file);
for (let i = 0; i < Number(times); i++)
  store.update((s) => {
    s.bytes.resi = (s.bytes.resi ?? 0) + 1;
  });
