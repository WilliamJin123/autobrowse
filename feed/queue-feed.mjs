// Queue feed contract v1 (wren designs/2026-12-02-queue-feed.md §2; autobrowse decisions/2026-12-06-queue-feed-schema.md).
// One JSON file per producer in ~/.local/state/feeds/<source>.json; the hub renders every feed with one view.
// Rules: objects are loose (a new optional field is not a break); a breaking change bumps `v`.
// Producers: safeParse before write, write the ORIGINAL object (parse output drops nothing here, but never rely on it).
// Readers: the hub host checks queue-feed.schema.json (generated: node feed/gen.mjs).
// careers vendors a byte copy (careers/jobs/queue-feed-schema.mjs); its test fails on drift.
import { z } from "zod";

const str = z.string();
const when = z.iso.datetime({ offset: true });
const words = z.record(str, str);

/** an item action: `a` goes back in a reply file, `l` is the button word */
export const Act = z.looseObject({ a: str.min(1), l: str.min(1) });
/** why an item waits; `you`: it waits on the person */
export const Hold = z.looseObject({
  why: str,
  until: when.nullable().optional(),
  you: z.boolean().optional(),
});
/** a question the hub asks in place */
export const Ask = z.looseObject({
  q: str.optional(),
  n: z.number().int().nonnegative().optional(),
  kind: z.enum(["select", "multi", "text", "file"]),
  options: z.array(str).optional(),
  max: z.number().int().positive().optional(),
  hint: str.optional(),
  follow: z.boolean().optional(),
});
/** a column: values sit on each item under `k`; `kind` picks the cell look, `tones` colour values */
export const Column = z.looseObject({
  k: str.min(1),
  l: str.min(1),
  kind: str.optional(),
  tones: words.optional(),
});

/** a column value: text, a number or a list of text */
export const Cell = z.union([str, z.number(), z.array(str)]);

export const Item = z.looseObject({
  id: str.min(1),
  /** missing: the hub shows its fallback word */
  title: str.optional(),
  sub: str.optional(),
  detail: str.optional(),
  /** a section key (labels name it); no group: sections come from state */
  group: str.optional(),
  state: str.optional(),
  hold: Hold.nullable().optional(),
  ask: Ask.optional(),
  acts: z.array(Act).optional(),
  url: str.nullable().optional(),
  /** a key into the feed's `icons` */
  icon: str.optional(),
  due: str.nullable().optional(),
});
/** a finished item: `at` when it left, `via` how (the feed's `vias` names it) */
export const Done = Item.extend({ at: when, via: str.optional() });

export const FEED_V = 1;
export const Feed = z
  .looseObject({
    v: z.literal(FEED_V),
    source: str.regex(/^[a-z0-9][a-z0-9-]*$/),
    topic: str.optional(),
    label: str.min(1),
    icon: str.optional(),
    updatedAt: when,
    /** the producer's cadence: the hub greys a feed past 3 missed writes */
    everySec: z.number().positive(),
    /** state, why and counts by key */
    status: z.record(str, z.union([str, z.number(), z.null()])).optional(),
    /** run counts by service (host) */
    runs: z.record(str, z.number()).optional(),
    /** display words by key: status counts, groups, fields */
    labels: words.optional(),
    /** display words for a done item's `via` */
    vias: words.optional(),
    /** what one item is: [one, many] */
    unit: z.tuple([str.min(1), str.min(1)]).optional(),
    /** false: the item order means nothing (no place numbers) */
    ordered: z.boolean().optional(),
    columns: z.array(Column).max(8).optional(),
    /** icon key → data: URI (another value: the hub skips it) */
    icons: z.record(str, str).optional(),
    items: z.array(Item).optional(),
    done: z.array(Done).optional(),
  })
  .superRefine((f, ctx) => {
    const ks = (f.columns ?? []).map((c) => c.k);
    for (const [list, rows] of [
      ["items", f.items],
      ["done", f.done],
    ])
      (rows ?? []).forEach((it, i) => {
        for (const k of ks)
          if (it[k] != null && !Cell.safeParse(it[k]).success)
            ctx.addIssue({
              code: "custom",
              path: [list, i, k],
              message: `column ${k}: text, a number or a list of text`,
            });
      });
  });

/** the first issue as one short line ("items.3.title: expected string"), or null when the feed is good */
export function feedProblem(feed) {
  const r = Feed.safeParse(feed);
  if (r.success) return null;
  const i = r.error.issues[0];
  return `${i.path.join(".") || "feed"}: ${i.message}`.slice(0, 200);
}
