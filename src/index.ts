/**
 * Library surface: define workflows and flows, host them, drive them. The
 * layers a caller can take on their own live under subpaths (README "Use
 * as a library"): `autobrowse/sites` (site APIs, the facade, OAuth consent
 * and token minting), `autobrowse/auth` (site logins, providers, credential
 * stores), `autobrowse/do` (the one verb), `autobrowse/agent` (the page
 * outline, the exploring agent), `autobrowse/flows` (the hand-written legs).
 */

/** Compiled workflows ask for their redacted values through this. */
export { envSecrets, memorySecrets, type SecretSource } from "credvault";
/** The stored-login hook for a flow runner (`fp.signIn`): this install's logins. */
export { localAccount, localLogin } from "./app/local-login.js";
export type {
  AccountAsk,
  AccountHook,
  AccountOutcome,
  MailAsk,
  MailReader,
} from "./auth/account.js";
/**
 * A durable call's key: a run under `withCall` never repeats an irreversible act on a retry,
 * and its next try resumes where it stopped (`RunnerOptions.resume`).
 */
export {
  type CallTry,
  currentCall,
  type DoneActs,
  fileDoneActs,
  withCall,
} from "./browser/attempt.js";
export {
  type CaptchaOutcome,
  type Eyes,
  findCaptcha,
  solveCaptcha,
} from "./browser/captcha/index.js";
/** A captcha's eyes from any model that sees: `makeLlm` counts its calls by default. */
export { eyesOf } from "./browser/captcha/llm-eyes.js";
export { type CodeCall, CodeFailed, type CodeResult, runCode } from "./browser/code.js";
export type {
  ActOptions,
  BrowserFlow,
  FlowPage,
  FlowRunner,
  Op,
  RunnerOptions,
  Site,
} from "./browser/flow.js";
export { defineFlow, flowRunner, SITES } from "./browser/flow.js";
/** The runner's `pace` (RunnerOptions.pace): `brisk(HUMAN_PACE, k)` runs k times faster. */
export {
  brisk,
  FILM_PACE,
  HUMAN_PACE,
  PACE_MAX,
  PACE_MIN,
  PACE_STEP,
  PACE_STEPS,
  type Pace,
  paced,
  paceOf,
  setPace,
} from "./browser/human/index.js";
/** `BrowserOptions.hub`: `start` opens the live hub behind the front app when a headless run finds none. */
export type { HubMode } from "./browser/live-hub.js";
export { type Hints, type LocatorPlan, locate, planLocator } from "./browser/locate.js";
export { PoolFull, ProfileGate, ProfilePool } from "./browser/profile-pool.js";
export { type RecordsOp, type Row, records } from "./browser/records.js";
export {
  llmRepairer,
  noRepairer,
  type Repairer,
  type RepairReport,
  snapshotPage,
} from "./browser/repair.js";
export {
  fileResumes,
  memoryResumes,
  type ResumeRecord,
  type Resumes,
} from "./browser/resume.js";
export { fileField, resolveFile } from "./browser/run-files.js";
export { readScript } from "./browser/script.js";
export { type BrowserOptions, NeedsHuman } from "./browser/session.js";
export * from "./channels/index.js";
export { httpClient } from "./clients/http.js";
export {
  type Compiled,
  type CompileOptions,
  compile,
  loadOutline,
  OUTLINE_FILE,
  type Outline,
  outlineSchema,
  polish,
  render as renderWorkflow,
  saveOutline,
  structure,
  writeRendered,
} from "./compiler/index.js";
export { type KeyKeeper, noKeys } from "./deps/keys.js";
export { fakeShell, localShell, type Shell, type ShellResult } from "./deps/shell.js";
export { envFileSink, memorySink, type SecretSink } from "./deps/sink.js";
export { resumeDir, statsDir } from "./deps/stats.js";
export { type DesktopHands, desktopHands } from "./desktop/hands.js";
export { localDesktop, macDesktop } from "./desktop/mac.js";
export {
  type Desktop,
  type DesktopAct,
  type DesktopOp,
  fakeDesktop,
  fakeWindow,
  noDesktop,
  snapText,
} from "./desktop/types.js";
export type { Effects, GateAnswer, GateName } from "./engine/effects.js";
export { GateOpen, Unrecoverable } from "./engine/effects.js";
export type { RunEvent, RunRef } from "./engine/events.js";
export { memoryEffects } from "./engine/memory.js";
export { type HostDeps, makeRunObject, type RunObject } from "./engine/object.js";
export { runsRegistry, runsRegistryFor } from "./engine/registry.js";
export { advance, applyAnswer, nextStep, type Outcome, runFlow, summarize } from "./engine/run.js";
export { registryOf } from "./engine/service-names.js";
export {
  defineWorkflow,
  done,
  rejected,
  type StepDef,
  type StepOf,
  skipped,
  type Workflow,
} from "./engine/workflow.js";
export * from "./llm/index.js";
/** Owners: one autobrowse, many tenants (designs/2026-09-30-owner-keys.md). */
export {
  type AwsConfig,
  awsConfig,
  checkOwner,
  isDefaultOwner,
  named,
  operator,
  ownerKeys,
} from "./owner.js";
export * from "./recorder/index.js";
export {
  type FlowGroup,
  type FlowOutcome,
  type FlowRunReport,
  type FlowRunRow,
  type FlowRuns,
  fileFlowRuns,
  flowRunReport,
  formatFlowRunReport,
  memoryFlowRuns,
  readFlowRuns,
} from "./runs/flows.js";
export { domainWorkflow } from "./workflows/domain/index.js";
