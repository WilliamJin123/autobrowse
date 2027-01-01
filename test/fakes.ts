import type { BrowserFlow, FlowRunner } from "../src/browser/flow.js";
import { NeedsHuman } from "../src/browser/session.js";
import type { GateAnswer, GateName } from "../src/engine/effects.js";
import type { RunEvent } from "../src/engine/events.js";
import type { FeedPoint } from "../src/engine/feed.js";
import { memoryEffects } from "../src/engine/memory.js";
import type { OpenGate } from "../src/engine/run.js";

const NOW = "2026-09-19T12:00:00Z";

/** In-memory host with a fixed clock. */
export const fakeEffects = () => memoryEffects({ now: () => new Date(NOW) });

/** Collects what a run object tells the world; `subjects` mirrors the old notify emails. */
export function fakeHost() {
  const events: RunEvent[] = [];
  const feeds: (FeedPoint & { type: RunEvent["type"] })[] = [];
  return {
    events,
    feeds,
    feedHosts: ["feed.example.com"],
    emit: async (e: RunEvent, feed?: FeedPoint) => {
      events.push(e);
      if (feed) feeds.push({ ...feed, type: e.type });
    },
    subjects: () =>
      events.flatMap((e) =>
        e.type === "gate-opened"
          ? [
              `${e.run.key}: ${e.gate.name === "human" ? `needs you at ${e.gate.step}` : `approve ${e.gate.name}?`}`,
            ]
          : e.type === "finished"
            ? [`${e.run.key}: ${e.status}`]
            : [],
      ),
  };
}

/** Scripted gate answers for `runFlow`; records every gate it was asked. */
export function scriptedAnswers(script: Partial<Record<GateName, Array<Partial<GateAnswer>>>>) {
  const asked: string[] = [];
  const answer = (gate: OpenGate): GateAnswer | null => {
    asked.push(gate.name);
    const next = script[gate.name]?.shift();
    if (!next) return null;
    return { approved: true, note: null, at: NOW, ...next };
  };
  return { answer, asked };
}

/** Browser flows by name; a test overrides one to throw NeedsHuman or return something else. */
export function fakeBrowser() {
  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  const runner: FlowRunner & {
    on: <I, O>(flow: BrowserFlow<I, O>, fn: (input: I) => Promise<O>) => void;
  } = {
    on(flow, fn) {
      handlers.set(flow.name, fn as (input: unknown) => Promise<unknown>);
    },
    async run(flow, input) {
      const h = handlers.get(flow.name);
      if (!h) throw new Error(`no fake for browser flow ${flow.name}`);
      return (await h(input)) as never;
    },
  };
  return runner;
}

export { NeedsHuman };

/** A fetch that records requests and answers from a table by method + path. */
export function fakeFetch(
  answer: (req: { method: string; url: URL; headers: Headers; body: string }) => {
    status?: number;
    body?: unknown;
    headers?: Record<string, string>;
  },
) {
  const calls: { method: string; url: URL; headers: Headers; body: string }[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const req = {
      method: init?.method ?? "GET",
      url: new URL(url),
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : init?.body ? "<bytes>" : "",
    };
    calls.push(req);
    const a = answer(req);
    return new Response(a.body === undefined ? "" : JSON.stringify(a.body), {
      status: a.status ?? 200,
      headers: { "content-type": "application/json", ...(a.headers ?? {}) },
    });
  };
  return { calls, fetch };
}
