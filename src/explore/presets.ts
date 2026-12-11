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
(function() {
  const events = ['blur', 'focus', 'visibilitychange', 'webkitvisibilitychange'];
  events.forEach(evt => {
    window.addEventListener(evt, e => { e.stopImmediatePropagation(); e.stopPropagation(); if(e.cancelable) e.preventDefault(); }, true);
    document.addEventListener(evt, e => { e.stopImmediatePropagation(); e.stopPropagation(); if(e.cancelable) e.preventDefault(); }, true);
  });
  Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
  Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
  Object.defineProperty(document, 'webkitHidden', { get: () => false, configurable: true });
  Object.defineProperty(document, 'webkitVisibilityState', { get: () => 'visible', configurable: true });
  document.hasFocus = () => true;
  Object.defineProperty(window, 'onblur', { get: () => null, set: () => {}, configurable: true });
  Object.defineProperty(document, 'onblur', { get: () => null, set: () => {}, configurable: true });
  Object.defineProperty(window, 'onfocus', { get: () => null, set: () => {}, configurable: true });
  Object.defineProperty(document, 'onfocus', { get: () => null, set: () => {}, configurable: true });
  Object.defineProperty(document, 'onvisibilitychange', { get: () => null, set: () => {}, configurable: true });
})()
`.trim();

const FAKE_FULLSCREEN = `
(function() {
  Object.defineProperty(document, 'fullscreenElement', { get: () => document.documentElement, configurable: true });
  Object.defineProperty(document, 'webkitFullscreenElement', { get: () => document.documentElement, configurable: true });
  Object.defineProperty(document, 'fullscreenEnabled', { get: () => true, configurable: true });
  Object.defineProperty(document, 'webkitIsFullScreen', { get: () => true, configurable: true });
  Object.defineProperty(document, 'webkitFullscreenEnabled', { get: () => true, configurable: true });
  Element.prototype.requestFullscreen = function() {
    document.dispatchEvent(new Event('fullscreenchange'));
    return Promise.resolve();
  };
  Element.prototype.webkitRequestFullscreen = Element.prototype.requestFullscreen;
  document.exitFullscreen = function() { return Promise.resolve(); };
  document.webkitExitFullscreen = document.exitFullscreen;
})()
`.trim();

const ANTI_DETECTION = `
(function() {
  Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
  if (window.screen) {
    Object.defineProperty(screen, 'isExtended', { get: () => false, configurable: true });
  }
  if (window.getScreenDetails) {
    window.getScreenDetails = async () => ({
      screens: [{ label: 'Built-in Display', isPrimary: true, isInternal: true,
        width: screen.width, height: screen.height, left: 0, top: 0,
        availWidth: screen.availWidth, availHeight: screen.availHeight, availLeft: 0, availTop: 0,
        devicePixelRatio: window.devicePixelRatio, colorDepth: screen.colorDepth }],
      currentScreen: { label: 'Built-in Display', isPrimary: true, isInternal: true,
        width: screen.width, height: screen.height, left: 0, top: 0 },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  }
})()
`.trim();

const FAKE_CLIPBOARD = `
(function() {
  const fake = { text: '' };
  const fakeClipboard = {
    readText: async () => fake.text,
    writeText: async (t) => { fake.text = t; },
    read: async () => new DataTransfer(),
    write: async () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  Object.defineProperty(navigator, 'clipboard', { get: () => fakeClipboard, configurable: true });
})()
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
    initScripts: [ANTI_DETECTION, ANTI_BLUR, FAKE_FULLSCREEN, FAKE_CLIPBOARD],
  };
}

const PRESETS: Record<string, (arg?: string) => Preset> = { proctored };

export function loadPreset(name: string, arg?: string): Preset {
  const fn = PRESETS[name];
  if (!fn)
    throw new Error(`unknown preset: ${name} (available: ${Object.keys(PRESETS).join(", ")})`);
  return fn(arg);
}
