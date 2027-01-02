/**
 * The worker claims rows with its own copy of durable's library, and durable's tables can change
 * without it. A claim on tables the copy does not know may fail each second, or go wrong in
 * silence. So the worker claims only while the two versions are equal, and says when they are not.
 */

export interface TablesDeps {
  /** Null: the tables are at the version the library knows. */
  gap: () => Promise<{ tables: number; library: number } | null>;
  /** Start to claim rows. */
  start: () => Promise<void>;
  /** Claim no more; resolves when the runs in hand have ended. */
  stop: () => Promise<void>;
  /** A person has to look. */
  alert: (text: string) => Promise<void>;
  say: (msg: string, extra?: Record<string, unknown>) => void;
}

/** Each call looks once: starts, stops or leaves the claims as they are. One alert for each gap. */
export function claimWhileTablesMatch(d: TablesDeps): () => Promise<void> {
  let claims = false;
  let told = "";
  let busy = false;
  const look = async () => {
    const gap = await d.gap();
    if (!gap) {
      told = "";
      if (claims) return;
      await d.start();
      claims = true;
      d.say("claiming rows");
      return;
    }
    const { tables, library } = gap;
    const seen = `${tables}/${library}`;
    if (told !== seen) {
      told = seen;
      d.say("no claims: durable's tables are at another version", gap);
      await d.alert(
        `autobrowse worker: takes no rows. durable's tables are at version ${tables}, its library knows ${library}. ${
          tables > library
            ? "Update @william_jin/durable in autobrowse."
            : "Run durable's migrate() on the database."
        } It starts again by itself.`,
      );
    }
    if (!claims) return;
    claims = false;
    await d.stop();
  };
  return async () => {
    if (busy) return;
    busy = true;
    await look().finally(() => {
      busy = false;
    });
  };
}
