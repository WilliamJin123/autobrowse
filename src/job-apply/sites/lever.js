// Lever: the shared form flow (flows/form.mjs). Site module contract: designs/2026-12-01-flow-compile.md
import { formApply } from "../form.js";

export const site = "lever";
export const hosts = [/lever\.co/, /zapply\.jobs\/l\/d\/lever-/]; // lowercased link
export const reads = "page"; // prepare: the plain HTML form, else pageFields
// headed (bot checks) but hidden like ⌘H while it runs: never the front app
export const apply = { ...formApply, offscreen: true };
