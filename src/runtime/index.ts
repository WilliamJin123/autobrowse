/**
 * The local runner, from @william_jin/durable: handlers run in this process on one SQLite file
 * (`settings.runnerFile`). `startRunner` serves and, when no live process holds the file,
 * dispatches; `localIngress` only calls.
 */
// the client library's second door (the first: src/app/client.ts): the runtime imports nothing from app
export { type Ingress, rpc } from "@restatedev/restate-sdk-clients";
export {
  Crash,
  Dispatcher,
  doorFetch,
  Registry,
  RUNNER_URL,
  type RuntimeStore,
  runTurn,
} from "@william_jin/durable";
export {
  ingressOf,
  localIngress,
  openDatabase,
  type Runner,
  type RunnerOptions,
  sqliteStore,
  startRunner,
} from "@william_jin/durable/sqlite";
