/** The CLI's backend, its code loaded at the first `local()`: most commands never call it. */
import type { LocalBackend } from "./backend.js";
import type { Settings } from "./config.js";

export function localOnUse(settings: Settings): LocalBackend {
  let made: Promise<LocalBackend> | undefined;
  const load = async () => {
    const [{ localBackend }, { clientFor }] = await Promise.all([
      import("./backend.js"),
      import("./client.js"),
    ]);
    return localBackend(settings, clientFor(settings));
  };
  const local: LocalBackend = Object.assign(
    async (o?: Parameters<LocalBackend>[0]) => {
      made ??= load();
      return (await made)(o);
    },
    { closeBrowsers: async () => void (made && (await (await made).closeBrowsers())) },
  );
  return local;
}
