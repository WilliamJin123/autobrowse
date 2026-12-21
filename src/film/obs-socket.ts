/** The one door to obs-websocket-js (OBS 28+): a bare client; `src/film/obs.ts` logs in. */
import type OBSWebSocket from "obs-websocket-js";

export type Obs = OBSWebSocket;

/** A bare client, not connected. */
export async function newObs(): Promise<Obs> {
  const { default: Socket } = await import("obs-websocket-js");
  return new Socket();
}
