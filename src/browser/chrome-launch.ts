/**
 * A Chrome session's launch config: the stable switches as one typed object, on top of
 * session.ts's own (stealth, size, proxy). `extra` carries any other switch, verbatim.
 */
import { z } from "zod";

const list = z.array(z.string().min(1));
export const chromeLaunch = z
  .object({
    /** UI and Accept-Language, like `en-US` */
    lang: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/),
    enableFeatures: list,
    disableFeatures: list,
    extra: list,
  })
  .partial()
  .strict();
export type ChromeLaunch = z.input<typeof chromeLaunch>;

export function chromeFlags(c: ChromeLaunch = {}): string[] {
  return [
    ...(c.lang ? [`--lang=${c.lang}`] : []),
    ...(c.enableFeatures?.length ? [`--enable-features=${c.enableFeatures.join(",")}`] : []),
    ...(c.disableFeatures?.length ? [`--disable-features=${c.disableFeatures.join(",")}`] : []),
    ...(c.extra ?? []),
  ];
}
