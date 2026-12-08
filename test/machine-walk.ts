import type { AnyStateNode } from "xstate";
import type { Motion } from "../src/browser/viewer-machine.js";

// machine tests share these (WA-1630)

/** every transition of a state and the states under it */
export function* transitions(node: AnyStateNode): Generator<[string, { meta?: unknown }]> {
  for (const [event, list] of node.transitions)
    for (const t of list) yield [`${node.id} ${event}`, t];
  for (const t of node.always ?? []) yield [`${node.id} always`, t];
  for (const child of Object.values(node.states)) yield* transitions(child);
}
export const motionOf = (meta: unknown): meta is Motion => {
  const m = meta as { motion?: unknown; instant?: unknown } | undefined;
  return (
    (typeof m?.motion === "string" && !!m.motion) || (typeof m?.instant === "string" && !!m.instant)
  );
};
export function* ids(node: AnyStateNode): Generator<string> {
  yield node.id;
  for (const c of Object.values(node.states)) yield* ids(c);
}
