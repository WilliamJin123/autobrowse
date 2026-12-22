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

/**
 * Playwright's own list. Chrome keeps only the last `--disable-features`, so ours must carry it;
 * the test compares it with the installed playwright-core.
 */
export const PLAYWRIGHT_DISABLED = [
  "AvoidUnnecessaryBeforeUnloadCheckSync",
  "DestroyProfileOnBrowserClose",
  "DialMediaRouteProvider",
  "GlobalMediaControls",
  "HttpsUpgrades",
  "LensOverlay",
  "MediaRouter",
  "PaintHolding",
  "ThirdPartyStoragePartitioning",
  "BlockOriginHeaderModificationOnRedirect",
  "Translate",
  "AutoDeElevate",
  "OptimizationHints",
  "msForceBrowserSignIn",
  "msEdgeUpdateLaunchServicesPreferredVersion",
];

/**
 * A page that plays media took the owner's AirPods from their phone and paused it (12-22). No sound
 * reaches the Mac, and Chrome does not report itself as a media player. `--mute-audio` stops neither.
 */
const NO_SOUND = ["--disable-audio-output"];
const NOT_A_PLAYER = "HardwareMediaKeyHandling";

export function chromeFlags(c: ChromeLaunch = {}): string[] {
  return [
    ...(c.lang ? [`--lang=${c.lang}`] : []),
    ...(c.enableFeatures?.length ? [`--enable-features=${c.enableFeatures.join(",")}`] : []),
    `--disable-features=${[...PLAYWRIGHT_DISABLED, NOT_A_PLAYER, ...(c.disableFeatures ?? [])].join(",")}`,
    ...NO_SOUND,
    ...(c.extra ?? []),
  ];
}
