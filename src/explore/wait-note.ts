/**
 * `autobrowse cmd wait [minutes]` (WA-1620): the person's next panel note, or none after `minutes`.
 * Run in the background with the turn ended: no model call while it waits, and a terminal answer
 * starts the agent's next turn at once. One `waitNote` call per 10 min: under the client's 15 min timeout.
 */
export const WAIT_DEFAULT_MIN = 45;
const CALL_S = 600;

export async function waitNote(
  send: (body: { cmd: "waitNote"; timeoutS: number }) => Promise<{ ok: boolean; body: string }>,
  minutes = WAIT_DEFAULT_MIN,
  now: () => number = Date.now,
): Promise<{ ok: boolean; body: string }> {
  const end = now() + minutes * 60_000;
  for (;;) {
    const left = Math.ceil((end - now()) / 1000);
    if (left <= 0) return { ok: true, body: JSON.stringify({ notes: [], waitedMin: minutes }) };
    const res = await send({ cmd: "waitNote", timeoutS: Math.min(left, CALL_S) });
    if (!res.ok) return res;
    // a note, or anything but an empty list
    const notes = (JSON.parse(res.body) as { notes?: unknown[] }).notes;
    if (!Array.isArray(notes) || notes.length) return res;
  }
}
