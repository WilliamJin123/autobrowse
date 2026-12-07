/**
 * A Claude Code session's launch config: the CLI's stable flags as one typed object.
 * `extra` carries any flag not typed here (a newer CLI's), verbatim.
 */
import { z } from "zod";

const list = z.array(z.string().min(1));
export const claudeLaunch = z
  .object({
    model: z.string().regex(/^[\w.[\]-]+$/),
    effort: z.enum(["low", "medium", "high", "xhigh", "max"]),
    /** tried in order when the main model is busy */
    fallbackModel: list,
    name: z.string().min(1),
    /** a session id or name */
    resume: z.string().min(1),
    continue: z.boolean(),
    forkSession: z.boolean(),
    sessionId: z.uuid(),
    permissionMode: z.enum([
      "acceptEdits",
      "auto",
      "bypassPermissions",
      "manual",
      "dontAsk",
      "plan",
    ]),
    tools: list,
    allowedTools: list,
    disallowedTools: list,
    addDir: list,
    systemPrompt: z.string(),
    appendSystemPrompt: z.string(),
    mcpConfig: list,
    strictMcpConfig: z.boolean(),
    /** no CLAUDE.md, skills, plugins, hooks, MCP or user settings (advisor too); auth and built-in tools stay */
    safeMode: z.boolean(),
    /** a file or a JSON string */
    settings: z.string().min(1),
    agent: z.string().min(1),
    extra: list,
  })
  .partial()
  .strict();
export type ClaudeLaunch = z.input<typeof claudeLaunch>;

// key -> flag; a list joins with commas, `repeat` lists give the flag once per value
const FLAGS: Record<Exclude<keyof ClaudeLaunch, "extra">, string> = {
  model: "--model",
  effort: "--effort",
  fallbackModel: "--fallback-model",
  name: "--name",
  resume: "--resume",
  continue: "--continue",
  forkSession: "--fork-session",
  sessionId: "--session-id",
  permissionMode: "--permission-mode",
  tools: "--tools",
  allowedTools: "--allowedTools",
  disallowedTools: "--disallowedTools",
  addDir: "--add-dir",
  systemPrompt: "--system-prompt",
  appendSystemPrompt: "--append-system-prompt",
  mcpConfig: "--mcp-config",
  strictMcpConfig: "--strict-mcp-config",
  safeMode: "--safe-mode",
  settings: "--settings",
  agent: "--agent",
};
const REPEAT = new Set(["addDir", "mcpConfig"]);

/** The config as CLI flags, in FLAGS order, then `extra`. */
export function claudeFlags(c: ClaudeLaunch): string[] {
  const out: string[] = [];
  for (const [k, flag] of Object.entries(FLAGS)) {
    const v = c[k as keyof typeof FLAGS];
    if (v === undefined || v === false) continue;
    if (v === true) out.push(flag);
    else if (Array.isArray(v)) {
      if (REPEAT.has(k)) for (const x of v) out.push(flag, x);
      else out.push(flag, v.join(","));
    } else out.push(flag, String(v));
  }
  return [...out, ...(c.extra ?? [])];
}
