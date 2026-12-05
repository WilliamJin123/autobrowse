// Ashby: the shared form flow (flows/form.mjs). Site module contract: designs/2026-12-01-flow-compile.md
import { formApply } from "../form.js";

export const site = "ashby";
export const hosts = [/ashbyhq/, /zapply\.jobs\/l\/d\/ashby-/]; // lowercased link
export const reads = "page"; // prepare: Ashby GraphQL, else pageFields
export const apply = formApply;
