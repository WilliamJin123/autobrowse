/**
 * `{via: "forward", inbox}`: the address forwards to a Gmail inbox that keeps `To`; read that
 * inbox by `to:<address>`, so a shared inbox gives only this address's mail.
 */
import { z } from "zod";
import type { SourceKind } from "../source.js";

const options = z.object({ inbox: z.string().trim().toLowerCase().email() });

export const forward: SourceKind<z.infer<typeof options>> = {
  via: "forward",
  arg: "inbox",
  options,
  make: (o, ctx) => ({
    id: `forward(${o.inbox})`,
    everyMs: 3_000,
    read: ({ since }) => ctx.gmail.recent(o.inbox, since, { to: ctx.address.toLowerCase() }),
  }),
};
