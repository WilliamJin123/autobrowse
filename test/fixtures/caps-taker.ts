/** One process of `site-caps.test.ts`: takes invites until the shared cap refuses; prints how many it got. */
import { fileCaps } from "../../src/sites/caps.js";

const caps = fileCaps(process.argv[2] as string);
let got = 0;
while (caps.take("linkedin", "a@x.com", { invite: 1 }, { invite: 500 }).ok) got++;
process.stdout.write(String(got));
