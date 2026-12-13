import { spawn } from 'node:child_process';
import { execa } from 'execa';
import { Type } from '@google/genai';
import { DEFAULT_AGY_MODEL, normalizeAgyModel } from '../../shared/models.js';
import type { AgentTool } from './registry.js';

export interface AgyQuotaBucket {
  weeklyRemainingPercent: number;
  weeklyUsedPercent: number;
  weeklyResetAt?: string;
  fiveHourRemainingPercent: number;
  fiveHourUsedPercent: number;
  fiveHourResetAt?: string;
  fiveHourResetsInMinutes?: number;
}

export interface AgyQuotaSnapshot {
  fetchedAt: number;
  gemini?: AgyQuotaBucket;
  claude?: AgyQuotaBucket;
}

let cachedQuota: AgyQuotaSnapshot | null = null;
let inflightQuota: Promise<AgyQuotaSnapshot | null> | null = null;
const QUOTA_CACHE_TTL_MS = 60_000;

function parseResetMinutes(resetStr?: string): number | undefined {
  if (!resetStr) return undefined;
  const trimmed = resetStr.trim();
  // Try ISO-8601 directly (e.g. "2026-12-13T22:59:17Z" when non-TTY)
  let parsed = new Date(trimmed);
  if (isNaN(parsed.getTime())) {
    // Fallback for TTY format: "2026-12-14 00:59 EET"
    const m = trimmed.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/);
    if (!m) return undefined;
    parsed = new Date(`${m[1]}T${m[2]}:00`);
    if (isNaN(parsed.getTime())) return undefined;
  }
  const diffMin = Math.round((parsed.getTime() - Date.now()) / 60_000);
  if (diffMin < 0) return 1;
  return Math.min(300, Math.max(1, diffMin));
}

export function parseAgyUsageOutput(raw: string): AgyQuotaSnapshot {
  const clean = raw.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').replace(/\r/g, '\n');
  const snapshot: AgyQuotaSnapshot = { fetchedAt: Date.now() };

  const parseBucket = (prefixRegex: RegExp): AgyQuotaBucket | undefined => {
    let weeklyRem: number | undefined;
    let weeklyReset: string | undefined;
    let fiveHourRem: number | undefined;
    let fiveHourReset: string | undefined;

    for (const line of clean.split('\n')) {
      if (!prefixRegex.test(line)) continue;
      const weeklyMatch = line.match(/Weekly Limit Remaining\s+(\d+)%(?:\s+(.+))?/i);
      if (weeklyMatch) {
        weeklyRem = Math.min(100, Math.max(0, parseInt(weeklyMatch[1], 10)));
        weeklyReset = weeklyMatch[2]?.trim() || undefined;
      }
      const fiveHourMatch = line.match(/Five Hour Limit Remaining\s+(\d+)%(?:\s+(.+))?/i);
      if (fiveHourMatch) {
        fiveHourRem = Math.min(100, Math.max(0, parseInt(fiveHourMatch[1], 10)));
        fiveHourReset = fiveHourMatch[2]?.trim() || undefined;
      }
    }

    if (weeklyRem === undefined && fiveHourRem === undefined) return undefined;
    const wRem = weeklyRem ?? 100;
    const fRem = fiveHourRem ?? 100;
    return {
      weeklyRemainingPercent: wRem,
      weeklyUsedPercent: Math.max(0, 100 - wRem),
      weeklyResetAt: weeklyReset,
      fiveHourRemainingPercent: fRem,
      fiveHourUsedPercent: Math.max(0, 100 - fRem),
      fiveHourResetAt: fiveHourReset,
      fiveHourResetsInMinutes: parseResetMinutes(fiveHourReset),
    };
  };

  snapshot.gemini = parseBucket(/Gemini Models/i);
  snapshot.claude = parseBucket(/Claude and GPT models/i);
  return snapshot;
}

export function getCachedAgyQuota(): AgyQuotaSnapshot | null {
  return cachedQuota;
}

/**
 * Fetches live Antigravity account quota via `agy usage` with 60s caching.
 */
export async function fetchAgyQuota(force = false): Promise<AgyQuotaSnapshot | null> {
  if (!force && cachedQuota && Date.now() - cachedQuota.fetchedAt < QUOTA_CACHE_TTL_MS) {
    return cachedQuota;
  }
  if (inflightQuota) {
    return inflightQuota;
  }

  inflightQuota = (async () => {
    try {
      const { stdout } = await execa('agy', ['usage'], {
        timeout: 8_000,
        env: { ...process.env, FORCE_COLOR: '0' },
      });
      const parsed = parseAgyUsageOutput(stdout);
      if (parsed.gemini || parsed.claude) {
        cachedQuota = parsed;
        return parsed;
      }
      return cachedQuota;
    } catch {
      return cachedQuota;
    } finally {
      inflightQuota = null;
    }
  })();

  return inflightQuota;
}


export interface AgyTaskOptions {
  prompt: string;
  model?: string;
  cwd?: string;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  conversationId?: string;
  onChunk?: (chunk: string) => void;
  onConversationId?: (conversationId: string) => void;
}

export interface AgyTaskResult {
  prompt: string;
  model: string;
  output: string;
  exitCode: number;
  durationMs: number;
  conversationId?: string;
}

/**
 * Runs an autonomous task via Google Antigravity CLI (`agy`) with
 * auto-approved tool permissions (--dangerously-skip-permissions)
 * using streaming JSON (--output-format stream-json).
 *
 * Implements an activity-based heartbeat timer so active tasks will
 * never time out as long as progress/output continues.
 *
 * NOTE: Never pass `-c`. `-c` resumes stale global sessions which can
 * have thousands of messages and cause extreme hangs/timeouts.
 * Instead, pass an explicit `--conversation <id>` or start fresh.
 */
export async function runAgyTask(options: AgyTaskOptions): Promise<AgyTaskResult> {
  const model = normalizeAgyModel(options.model || DEFAULT_AGY_MODEL);
  const cwd = options.cwd || process.env.WORKSPACE_ROOT || process.cwd();
  // 30 min maximum wall-clock ceiling (or configured via AGY_MAX_TIMEOUT_MS, 0 = unlimited)
  const maxTimeoutMs =
    options.timeoutMs !== undefined
      ? options.timeoutMs
      : Number(process.env.AGY_MAX_TIMEOUT_MS) || 1_800_000;
  // 5 min sliding inactivity timeout (only triggers if total silence with no output)
  const idleTimeoutMs =
    options.idleTimeoutMs !== undefined
      ? options.idleTimeoutMs
      : Number(process.env.AGY_IDLE_TIMEOUT_MS) || 300_000;

  const startTime = Date.now();

  const args = [
    '--model',
    model,
    '--dangerously-skip-permissions',
    '--output-format',
    'stream-json',
  ];

  if (options.conversationId) {
    args.push('--conversation', options.conversationId);
  }

  args.push('-p', options.prompt);

  return new Promise((resolve) => {
    let idleTimer: NodeJS.Timeout | null = null;
    let maxTimer: NodeJS.Timeout | null = null;
    let finished = false;

    let stdoutBuffer = '';
    let capturedConversationId: string | undefined = options.conversationId;
    let finalResponse = '';
    let rawOutputFallback = '';
    let combinedErrorOutput = '';

    const child = spawn('agy', args, {
      cwd,
      env: {
        ...process.env,
        PAGER: 'cat',
        FORCE_COLOR: '0',
      },
    });

    const finish = (exitCode: number, errorMsg?: string) => {
      if (finished) return;
      finished = true;
      if (idleTimer) clearTimeout(idleTimer);
      if (maxTimer) clearTimeout(maxTimer);

      if (stdoutBuffer.trim()) {
        processLine(stdoutBuffer);
        stdoutBuffer = '';
      }

      let output = (finalResponse || rawOutputFallback).trim();
      if (!output && combinedErrorOutput.trim()) {
        output = combinedErrorOutput.trim();
      }
      if (errorMsg) {
        output += (output ? '\n' : '') + errorMsg;
      }

      const durationMs = Date.now() - startTime;
      resolve({
        prompt: options.prompt,
        model,
        output: output || '(No output produced)',
        exitCode,
        durationMs,
        conversationId: capturedConversationId,
      });
    };

    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (idleTimeoutMs > 0 && !finished) {
        idleTimer = setTimeout(() => {
          try {
            child.kill('SIGTERM');
            setTimeout(() => {
              try { child.kill('SIGKILL'); } catch {}
            }, 3000);
          } catch {}
          finish(
            124,
            `\n[AGY] Task hung (no output for ${Math.round(idleTimeoutMs / 1000)} seconds). Terminated.`
          );
        }, idleTimeoutMs);
      }
    };

    // Start initial idle timer
    resetIdleTimer();

    // Start maximum execution ceiling timer if configured
    if (maxTimeoutMs > 0) {
      maxTimer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
          setTimeout(() => {
            try { child.kill('SIGKILL'); } catch {}
          }, 3000);
        } catch {}
        finish(
          124,
          `\n[AGY] Task reached maximum execution limit of ${Math.round(maxTimeoutMs / 1000)} seconds.`
        );
      }, maxTimeoutMs);
    }

    const processLine = (line: string) => {
      const trimmedLine = line.trim();
      if (!trimmedLine) return;

      try {
        const parsed = JSON.parse(trimmedLine);
        const convId = parsed.conversation_id || parsed.init?.conversation_id || parsed.result?.conversation_id;
        if (convId && !capturedConversationId) {
          capturedConversationId = convId;
          if (options.onConversationId) {
            options.onConversationId(convId);
          }
        }

        if (parsed.event === 'step_update') {
          const update = parsed.step_update;
          if (update?.text_delta) {
            finalResponse += update.text_delta;
            if (options.onChunk) {
              options.onChunk(update.text_delta);
            }
          } else if (update?.step_type === 'tool' && update?.state === 'ACTIVE') {
            const toolName = update.tool_name || update.tool_info?.name || 'tool';
            const toolNotice = `\n[Executing ${toolName}...]\n`;
            if (options.onChunk) {
              options.onChunk(toolNotice);
            }
          }
        } else if (parsed.event === 'result') {
          const result = parsed.result;
          if (result?.response) {
            finalResponse = result.response;
          }
          if (result?.conversation_id && !capturedConversationId) {
            capturedConversationId = result.conversation_id;
            if (options.onConversationId) {
              options.onConversationId(result.conversation_id);
            }
          }
        }
      } catch {
        // Plain text fallback (e.g. non-JSON logs, warnings)
        rawOutputFallback += trimmedLine + '\n';
        if (options.onChunk) {
          options.onChunk(trimmedLine + '\n');
        }
      }
    };

    child.stdout?.on('data', (data: Buffer) => {
      const text = data.toString('utf-8');
      resetIdleTimer();
      stdoutBuffer += text;

      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop() || '';

      for (const line of lines) {
        processLine(line);
      }
    });

    child.stderr?.on('data', (data: Buffer) => {
      const text = data.toString('utf-8');
      resetIdleTimer();
      // Only capture if not an informational warning
      if (!text.includes('warning: conversation')) {
        combinedErrorOutput += text;
      }
    });

    child.on('error', (err: Error) => {
      finish(1, `[AGY] Failed to spawn agy process: ${err.message}`);
    });

    child.on('close', (code: number | null) => {
      finish(code ?? 0);
    });
  });
}

export interface RunAgyResult {
  status: 'success' | 'failed';
  model: string;
  output: string;
  exitCode: number;
  durationMs: number;
}

export const runAgyTaskTool: AgentTool<{ prompt: string; model?: string }, RunAgyResult> = {
  name: 'run_agy_task',
  description:
    'Delegate complex coding, refactoring, debugging, or multi-file tasks to Antigravity CLI (Gemini 4 Neon).',
  category: 'delegation',
  parameters: {
    type: Type.OBJECT,
    properties: {
      prompt: {
        type: Type.STRING,
        description: 'Task or bug description for Antigravity.',
      },
      model: {
        type: Type.STRING,
        description: 'Optional model ID (default: gemini-4-neon-medium).',
      },
    },
    required: ['prompt'],
  },
  execute: async (args, ctx) => {
    const prompt = String(args?.prompt || '');
    const model = normalizeAgyModel(args?.model ? String(args.model) : DEFAULT_AGY_MODEL);
    const agyRes = await runAgyTask({
      prompt,
      model,
      cwd: ctx.workspaceDir,
      conversationId: ctx.conversationId,
      onConversationId: ctx.onConversationId,
      onChunk: ctx.onStreamChunk,
    });
    return {
      status: agyRes.exitCode === 0 ? 'success' : 'failed',
      model: agyRes.model,
      output: agyRes.output,
      exitCode: agyRes.exitCode,
      durationMs: agyRes.durationMs,
    };
  },
};

