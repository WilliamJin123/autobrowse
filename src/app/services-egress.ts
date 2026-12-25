/** Where browsers leave from: its own file, since `browsers` and `doctor` ask only this. */
import { join } from "node:path";
import { SITE_LOGINS } from "../auth/sites.js";
import { fileStore } from "../browser/blocks.js";
import { type Egress, egressOf } from "../browser/egress.js";
import type { Settings } from "./config.js";
import { stateDirFor } from "./services-state.js";

/**
 * Where browsers leave from (`browser/egress`). Exits are named in the env (`EGRESS_SITES`,
 * `EGRESS_<NAME>`, `EGRESS_ESCALATE`); hot sites and the day counters in `egress.json`,
 * shared by every process here.
 */
export function egressFor(settings: Settings): Egress {
  return egressOf((n) => process.env[n], {
    signsIn: (site) => SITE_LOGINS.some((l) => l.site === site),
    state: fileStore(join(stateDirFor(settings), "egress.json")),
  });
}
