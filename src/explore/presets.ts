/**
 * Explore session presets: named bundles of Chrome flags and page-level
 * scripts that run in every document. `--preset proctored` on the CLI.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ChromeLaunch } from "../browser/chrome-launch.js";

export interface Preset {
  chrome?: ChromeLaunch;
  /** JS source strings run via runInEveryDocument on every page load. */
  initScripts?: string[];
}

const ANTI_BLUR = `
Object.defineProperty(document, 'hidden', { get: () => false });
Object.defineProperty(document, 'visibilityState', { get: () => 'visible' });
document.addEventListener('visibilitychange', e => e.stopImmediatePropagation(), true);
window.addEventListener('blur', e => e.stopImmediatePropagation(), true);
`.trim();

const FAKE_FULLSCREEN = `
Object.defineProperty(document, 'fullscreenElement', { get: () => document.documentElement });
Object.defineProperty(document, 'fullscreenEnabled', { get: () => true });
Element.prototype.requestFullscreen = function() { return Promise.resolve(); };
document.exitFullscreen = function() { return Promise.resolve(); };
`.trim();

const WEBCAM_PATHS = [
  join(homedir(), ".local/share/autobrowse/webcam_loop.y4m"),
  "/private/tmp/claude-502/s/651493448600/scratchpad/webcam_loop.y4m",
];

function findWebcam(explicit?: string): string {
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`webcam file not found: ${explicit}`);
    return explicit;
  }
  const found = WEBCAM_PATHS.find(existsSync);
  if (!found)
    throw new Error(
      `no webcam Y4M found; record one and place at ${WEBCAM_PATHS[0]}, or pass --preset proctored:<path>`,
    );
  return found;
}

function proctored(webcamSource?: string): Preset {
  const y4m = findWebcam(webcamSource);
  return {
    chrome: {
      extra: ["--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${y4m}`],
    },
    initScripts: [ANTI_BLUR, FAKE_FULLSCREEN],
  };
}

const PRESETS: Record<string, (arg?: string) => Preset> = { proctored };

export function loadPreset(name: string, arg?: string): Preset {
  const fn = PRESETS[name];
  if (!fn)
    throw new Error(`unknown preset: ${name} (available: ${Object.keys(PRESETS).join(", ")})`);
  return fn(arg);
}
