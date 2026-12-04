/**
 * LEARN (learn.uwaterloo.ca, D2L Brightspace) behind the University of Waterloo's
 * sign-in (`uwaterloo.ts`): the `microsoft@uw` credential (the WatIAM account).
 */

import type { WalkSpecInput } from "../spec.js";
import { ADFS, uwSignIn } from "./uwaterloo.js";

export default {
  site: "learn",
  name: "login",
  goal: "signed in to LEARN",
  start: "https://learn.uwaterloo.ca/d2l/home",
  // adfs.uwaterloo.ca shares the home's registrable name; the password is never typed on Duo
  signInHere: ADFS,
  ask: "Your University of Waterloo account (WatIAM), for LEARN",
  // names the credential: `microsoft@uw`, the account Outlook signs in with too
  secrets: [{ key: "microsoft@uw.password", label: "WatIAM password" }],
  screens: [
    {
      name: "signed-in",
      looks: "a LEARN page past the sign-in",
      at: "/^https:\\/\\/learn\\.uwaterloo\\.ca\\/d2l\\/(?!login)/",
      goal: true,
    },
    ...uwSignIn(),
  ],
} satisfies WalkSpecInput;
