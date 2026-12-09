/**
 * `notify` (settings.json; AUTOBROWSE_NOTIFY): toasts and banners when a session asks for a person.
 * Read per ask, so `notify: off` holds with no restart.
 */
import { readSettings, settingsPath } from "./settings-file.js";

export function notifyOn(vars: NodeJS.ProcessEnv = process.env): boolean {
  let v: string | undefined;
  try {
    v = readSettings(settingsPath(vars)).notify;
  } catch {
    v = undefined;
  }
  return (v ?? vars.AUTOBROWSE_NOTIFY ?? "on") !== "off";
}
