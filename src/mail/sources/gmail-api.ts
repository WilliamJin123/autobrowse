/** `{via: "gmail-api"}`: the address's own Gmail, by its consent token or the Workspace service account. */
import { z } from "zod";
import type { SourceKind } from "../source.js";

export const gmailApi: SourceKind = {
  via: "gmail-api",
  options: z.object({}),
  make: (_o, ctx) => ({
    id: "gmail-api",
    everyMs: 3_000,
    read: ({ since }) => ctx.gmail.recent(ctx.address, since),
  }),
};
