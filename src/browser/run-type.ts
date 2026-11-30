/**
 * What drives a browser run, in the words the hub row and the overlay show
 * (assets/live-view/hub.html keeps the same table: the page imports nothing).
 */
export type RunType = "flow" | "workflow" | "explore" | "repair";

export const RUN_TYPE_WORDS: Record<RunType, string> = {
  flow: "Hand-written flow",
  workflow: "Compiled workflow",
  explore: "Explore agent",
  repair: "Agent repair step",
};
