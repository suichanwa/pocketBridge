import { GoogleGenAI } from '@google/genai';
import { takeMacScreenshot } from './tools/screenshot.js';
import { takeCameraPhoto } from './tools/camera.js';
import { executeShellCommand } from './tools/shell.js';
import { searchWeb } from './tools/search.js';
import { sendTelegramMessage } from './tools/telegram.js';
import { speakAloud } from './tools/speech.js';
import { runAgyTask, fetchAgyQuota, getCachedAgyQuota, type AgyQuotaBucket } from './tools/agy.js';
import {
  mouseClick,
  mouseMove,
  mouseDrag,
  typeText,
  pressKey,
  hotkey,
  openApp,
  getDisplayDimensions,
} from './tools/cursor.js';
import { ToolRegistry, createDefaultToolRegistry, type ToolContext } from './tools/registry.js';
import { ContextCompactor, compactToolResultForModel } from './context/compactor.js';
import { getMacMemoryStats } from './tools/system.js';
import {
  DEFAULT_AGY_MODEL,
  DEFAULT_FLASH_MODEL,
  FLASH_FALLBACK_MODELS,
  PRO_AGY_MODELS,
  normalizeAgyModel,
} from '../shared/models.js';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import type { ChatMessage, ToolCallRecord, TerminalLog, UsageTelemetryData } from '../shared/types.js';

const CAPTURES_DIR = path.resolve(process.cwd(), 'captures');

export interface SessionMetrics {
  startTime: number;
  totalRequests: number;
  agyTasks: number;
  geminiCalls: number;
  screenshots: number;
  shellCommands: number;
  telegramMessages: number;
  lastRequestTime?: number;
}

export interface AgentCallbacks {
  onUpdateMessage: (messageId: string, partial: Partial<ChatMessage>) => void;
  onTerminalLog: (log: TerminalLog) => void;
  onTerminalChunk: (logId: string, chunk: string, exitCode?: number) => void;
  onScreenshotReady: (url: string) => void;
  onStatusChange?: (tier: 'flash' | 'pro', activeModel: string) => void;
  onConversationId?: (agyConversationId: string) => void;
}

export class PocketAgent {
  private apiKey: string;
  private modelTier: 'flash' | 'pro';
  private customAgyModel: string = DEFAULT_AGY_MODEL;
  private lastWorkingFlashModel: string = DEFAULT_FLASH_MODEL;
  private modelCooldownUntil = new Map<string, number>();
  private cavemanMode: 'off' | 'lite' | 'full' | 'ultra' = 'off';
  private toolRegistry: ToolRegistry;
  private requestTimestamps: number[] = [];
  private fiveHourLimitOverride?: number;
  private tokenUsage = {
    promptTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
  };
  private metrics: SessionMetrics = {
    startTime: Date.now(),
    totalRequests: 0,
    agyTasks: 0,
    geminiCalls: 0,
    screenshots: 0,
    shellCommands: 0,
    telegramMessages: 0,
  };

  constructor(apiKey?: string, modelTier: 'flash' | 'pro' = 'pro', activeModel?: string, toolRegistry?: ToolRegistry) {
    this.apiKey = apiKey || process.env.GEMINI_API_KEY || '';
    this.modelTier = (process.env.MODEL_TIER as any) === 'flash' ? 'flash' : (modelTier || 'pro');
    this.customAgyModel = normalizeAgyModel(activeModel || process.env.ACTIVE_MODEL || DEFAULT_AGY_MODEL);
    this.toolRegistry = toolRegistry || createDefaultToolRegistry();
  }

  public getToolRegistry(): ToolRegistry {
    return this.toolRegistry;
  }


  public updateApiKey(key: string) {
    this.apiKey = key;
  }

  public setModelTier(tier: 'flash' | 'pro') {
    this.modelTier = tier;
  }

  public getModelTier(): 'flash' | 'pro' {
    return this.modelTier;
  }

  public setCustomAgyModel(model: string) {
    this.customAgyModel = normalizeAgyModel(model);
  }

  public getCustomAgyModel(): string {
    return this.customAgyModel;
  }

  public getActiveModel(): string {
    return this.modelTier === 'pro' ? this.customAgyModel : this.lastWorkingFlashModel;
  }

  public getTokenUsage() {
    return { ...this.tokenUsage };
  }

  public getMetrics(): SessionMetrics {
    return this.metrics;
  }

  public recordMetric(type: keyof Omit<SessionMetrics, 'startTime' | 'totalRequests' | 'lastRequestTime'>) {
    this.metrics[type]++;
    this.metrics.totalRequests++;
    this.metrics.lastRequestTime = Date.now();
    this.requestTimestamps.push(Date.now());
    const windowMs = 5 * 60 * 60 * 1000;
    this.requestTimestamps = this.requestTimestamps.filter((t) => Date.now() - t < windowMs);
  }

  private getQuotaStatusLevel(usedPercent: number): 'optimal' | 'moderate' | 'warning' | 'critical' {
    if (usedPercent >= 90) return 'critical';
    if (usedPercent >= 75) return 'warning';
    if (usedPercent >= 50) return 'moderate';
    return 'optimal';
  }

  private getActiveAgyBucket(): AgyQuotaBucket | undefined {
    const quota = getCachedAgyQuota();
    if (!quota) return undefined;
    const isClaude = this.modelTier === 'pro' && this.customAgyModel.toLowerCase().includes('claude');
    return isClaude ? (quota.claude || quota.gemini) : (quota.gemini || quota.claude);
  }

  public async refreshAgyQuota(force = false) {
    if (this.modelTier !== 'pro') return null;
    return await fetchAgyQuota(force);
  }

  public getFiveHourUsage(overridePercent?: number): UsageTelemetryData['fiveHourLimit'] {
    const now = Date.now();
    const windowMs = 5 * 60 * 60 * 1000;
    this.requestTimestamps = this.requestTimestamps.filter((t) => now - t < windowMs);

    const maxCapacity = 100;
    const totalLimit = 50;
    const usedRequests = this.requestTimestamps.length;
    const liveBucket = this.modelTier === 'pro' ? this.getActiveAgyBucket() : undefined;

    let usedPercent: number;
    let source: 'agy-live' | 'session-estimate' = 'session-estimate';
    let resetsInMinutes: number;
    let resetAt: string | undefined;

    if (overridePercent !== undefined && !isNaN(overridePercent)) {
      usedPercent = Math.min(100, Math.max(0, overridePercent));
      resetsInMinutes = 300;
    } else if (this.fiveHourLimitOverride !== undefined) {
      usedPercent = this.fiveHourLimitOverride;
      resetsInMinutes = 300;
    } else if (process.env.FIVE_HOUR_LIMIT_PERCENT) {
      usedPercent = Math.min(100, Math.max(0, parseInt(process.env.FIVE_HOUR_LIMIT_PERCENT, 10)));
      resetsInMinutes = 300;
    } else if (liveBucket) {
      usedPercent = liveBucket.fiveHourUsedPercent;
      source = 'agy-live';
      resetAt = liveBucket.fiveHourResetAt;
      resetsInMinutes = liveBucket.fiveHourResetsInMinutes ?? 300;
    } else {
      usedPercent = Math.min(100, Math.round((usedRequests / totalLimit) * 100));
      const oldestTimestamp = this.requestTimestamps.length > 0 ? Math.min(...this.requestTimestamps) : now;
      const msUntilReset = Math.max(60000, (oldestTimestamp + windowMs) - now);
      resetsInMinutes = Math.min(300, Math.max(1, Math.round(msUntilReset / 60000)));
    }

    const status = this.getQuotaStatusLevel(usedPercent);

    return {
      usedPercent,
      maxCapacity,
      usedRequests,
      totalLimit,
      windowHours: 5,
      resetsInMinutes,
      resetAt,
      source,
      status,
    };
  }

  public async getTelemetryData(customPercent?: number): Promise<UsageTelemetryData> {
    const [macMem] = await Promise.all([
      getMacMemoryStats(),
      customPercent === undefined ? this.refreshAgyQuota() : Promise.resolve(null),
    ]);
    const memUsage = process.memoryUsage();
    const fiveHourLimit = this.getFiveHourUsage(customPercent);
    const liveBucket = this.modelTier === 'pro' ? this.getActiveAgyBucket() : undefined;
    const weeklyLimit: UsageTelemetryData['weeklyLimit'] = liveBucket
      ? {
          usedPercent: liveBucket.weeklyUsedPercent,
          remainingPercent: liveBucket.weeklyRemainingPercent,
          resetAt: liveBucket.weeklyResetAt,
          status: this.getQuotaStatusLevel(liveBucket.weeklyUsedPercent),
        }
      : undefined;

    const uptimeSec = Math.floor((Date.now() - this.metrics.startTime) / 1000);
    const hours = Math.floor(uptimeSec / 3600);
    const minutes = Math.floor((uptimeSec % 3600) / 60);
    const seconds = uptimeSec % 60;
    const uptimeStr = `${hours > 0 ? `${hours}h ` : ''}${minutes}m ${seconds}s`;

    const isPro = this.modelTier === 'pro';
    const quotaStatus = isPro
      ? 'Local Antigravity CLI (Live Account Quota)'
      : this.hasKey()
      ? 'Subject to Gemini Cloud API Quota'
      : 'No API key configured in Settings';

    return {
      fiveHourLimit,
      weeklyLimit,
      aiEngine: {
        tier: this.modelTier,
        modelName: this.getActiveModel(),
        isLocalCli: isPro,
        quotaStatus,
      },
      session: {
        uptimeStr,
        uptimeSec,
        totalRequests: this.metrics.totalRequests,
      },
      breakdown: {
        agyTasks: this.metrics.agyTasks,
        geminiCalls: this.metrics.geminiCalls,
        screenshots: this.metrics.screenshots,
        shellCommands: this.metrics.shellCommands,
        telegramMessages: this.metrics.telegramMessages,
      },
      tokens: { ...this.tokenUsage },
      system: {
        ramUsedPercent: macMem.usedPercent,
        ramFreeGb: macMem.freeGb,
        ramTotalGb: macMem.totalGb,
        nodeRssMb: (memUsage.rss / 1024 / 1024).toFixed(1),
        nodeHeapMb: (memUsage.heapUsed / 1024 / 1024).toFixed(1),
      },
    };
  }

  public formatUsageMarkdown(data: UsageTelemetryData): string {
    const percent = data.fiveHourLimit.usedPercent;
    const totalBars = 20;
    const filledBars = Math.min(totalBars, Math.max(0, Math.round((percent / 100) * totalBars)));
    const emptyBars = totalBars - filledBars;
    const progressBar = '[' + '='.repeat(filledBars) + '-'.repeat(emptyBars) + ']';

    const statusBadge = percent >= 90
      ? 'CRITICAL QUOTA'
      : percent >= 75
      ? 'WARNING (APPROACHING LIMIT)'
      : percent >= 50
      ? 'MODERATE USAGE'
      : 'HEALTHY CAPACITY';

    const engineName = data.aiEngine.isLocalCli
      ? `Pro (Antigravity CLI: ${data.aiEngine.modelName})`
      : `Flash (Google Gemini API: ${data.aiEngine.modelName})`;

    const hoursReset = Math.floor(data.fiveHourLimit.resetsInMinutes / 60);
    const minsReset = data.fiveHourLimit.resetsInMinutes % 60;
    const resetTimeStr = `${hoursReset > 0 ? `${hoursReset}h ` : ''}${minsReset}m`;

    return [
      `### PocketBridge Usage & Runtime Telemetry`,
      ``,
      `**5-Hour Quota Window**:`,
      `- **5-Hour Limit**: **${percent}% 5-hour limit used out of 100%** (${data.fiveHourLimit.source === 'agy-live' ? 'Live AGY Quota' : 'Session Estimate'})`,
      `- **Progress Meter**: \`${progressBar}\` **${percent}%** (${statusBadge})`,
      `- **Headroom**: **${100 - percent}%** capacity remaining`,
      `- **Window Reset**: ${data.fiveHourLimit.resetAt ? `${data.fiveHourLimit.resetAt} (~**${resetTimeStr}**)` : `in ~**${resetTimeStr}** (rolling 5-hour window)`}`,
      ...(data.weeklyLimit
        ? [
            ``,
            `**Weekly Quota Window**:`,
            `- **Weekly Limit**: **${data.weeklyLimit.usedPercent}%** used (**${data.weeklyLimit.remainingPercent}%** remaining)${data.weeklyLimit.resetAt ? ` — resets ${data.weeklyLimit.resetAt}` : ''}`,
          ]
        : []),
      ``,
      `**AI Engine Configuration**:`,
      `- **Active Engine**: ${engineName}`,
      `- **Quota Architecture**: ${data.aiEngine.quotaStatus}`,
      `- **Session Uptime**: ${data.session.uptimeStr}`,
      `- **Total Requests Handled**: **${data.session.totalRequests}**`,
      ``,
      `**Execution Breakdown**:`,
      `- Antigravity (AGY) Autonomous Tasks: **${data.breakdown.agyTasks}**`,
      `- Shell & Terminal Commands: **${data.breakdown.shellCommands}**`,
      `- Desktop Screenshots & Webcam Photos: **${data.breakdown.screenshots}**`,
      `- Gemini Cloud API Calls: **${data.breakdown.geminiCalls}**`,
      `- Telegram Messages Dispatched: **${data.breakdown.telegramMessages}**`,
      ...(data.tokens
        ? [
            ``,
            `**Gemini API Token Usage**:`,
            `- Input: **${data.tokens.promptTokens.toLocaleString()}** | Output: **${data.tokens.outputTokens.toLocaleString()}** | Thoughts: **${data.tokens.thoughtTokens.toLocaleString()}** | Cached: **${data.tokens.cachedTokens.toLocaleString()}**`,
            `- Total Tokens: **${data.tokens.totalTokens.toLocaleString()}**`,
          ]
        : []),
      ``,
      `**Mac & Process Telemetry**:`,
      `- **Mac System RAM**: **${data.system.ramUsedPercent}%** used (${data.system.ramFreeGb} GB free / ${data.system.ramTotalGb} GB total)`,
      `- **Node Process Memory**: RSS ${data.system.nodeRssMb} MB | Heap ${data.system.nodeHeapMb} MB`,
      ``,
      `<!-- POCKETBRIDGE_USAGE_METRIC: ${JSON.stringify(data)} -->`,
    ].join('\n');
  }

  public hasKey(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  /**
   * Main entry point to process a user prompt.
   */
  public async handleUserMessage(
    userText: string,
    history: ChatMessage[],
    assistantMessageId: string,
    callbacks: AgentCallbacks,
    agyConversationId?: string,
    attachedImages?: string[],
    sessionId?: string
  ): Promise<string> {
    const trimmed = userText.trim();

    // Check for /caveman command
    if (trimmed === '/caveman' || trimmed.startsWith('/caveman ') || trimmed.toLowerCase() === 'caveman mode') {
      const arg = trimmed.startsWith('/caveman ') ? trimmed.substring(9).trim().toLowerCase() : '';
      if (arg === 'off' || arg === 'stop' || arg === 'disable' || arg === 'normal') {
        this.cavemanMode = 'off';
        const offMsg = '**Caveman mode disabled**\n\nStandard conversational output restored.';
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: offMsg });
        return offMsg;
      }

      // Default to ultra when typing /caveman without arguments
      const level = (arg === 'lite' || arg === 'full' || arg === 'ultra') ? arg : 'ultra';
      this.cavemanMode = level;

      // Forward /caveman command to AGY session if active
      if (this.modelTier === 'pro' && agyConversationId) {
        const logId = `term-${Date.now()}`;
        const modelName = this.customAgyModel;

        callbacks.onTerminalLog({
          id: logId,
          command: `agy --model ${modelName} --dangerously-skip-permissions --conversation ${agyConversationId} -p "/caveman ${level}"`,
          output: '',
          status: 'running',
          timestamp: Date.now(),
        });

        await runAgyTask({
          prompt: `/caveman ${level}`,
          model: modelName,
          conversationId: agyConversationId,
          onChunk: (chunk) => callbacks.onTerminalChunk(logId, chunk),
        });

        callbacks.onTerminalChunk(logId, '', 0);
      }

      const activeMsg = [
        `**Caveman ${level.toUpperCase()} Mode Active**`,
        ``,
        `Compression enabled. Stripping filler, hedging, articles, pleasantries.`,
        `Maximum token savings. Code blocks and technical accuracy exact.`,
        ``,
        `*Type \`/caveman off\` to return to standard mode.*`,
      ].join('\n');

      callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: activeMsg });
      return activeMsg;
    }

    // 1. Check for /model command
    if (trimmed === '/model' || trimmed.startsWith('/model ')) {
      const arg = trimmed.substring(6).trim();
      const lowerArg = arg.toLowerCase();

      if (!arg || lowerArg === 'status' || lowerArg === 'info' || lowerArg === 'list') {
        const isPro = this.modelTier === 'pro';
        const activeEngineDesc = isPro
          ? '**Pro** (Google Antigravity CLI)'
          : '**Flash** (Google Gemini API)';
        const activeModelName = isPro
          ? `\`${this.customAgyModel}\``
          : `\`${this.lastWorkingFlashModel}\``;

        const proModelLines = PRO_AGY_MODELS.map((m) => `- \`/model ${m.id}\` — ${m.label} (${m.note})`);

        const infoMsg = [
          `### Active Model Configuration\n`,
          `- **Tier**: ${activeEngineDesc}`,
          `- **Underlying Model**: ${activeModelName}`,
          `- **Autonomous Permissions**: ${isPro ? 'Auto-approved (`--dangerously-skip-permissions`)' : 'Standard Tool Calling'}`,
          `- **Context Mode**: ${isPro ? 'Isolated AGY Conversation' : '3-Tier Compacted Context + Intent Tool Filtering'}`,
          `- **API Quota Restrictions**: ${isPro ? 'None (Runs on local Antigravity CLI)' : this.hasKey() ? 'Subject to Gemini API Key Quota' : 'No Gemini API Key configured in Settings'}`,
          `\n**Switch Models:**`,
          `- \`/model pro\` — Pro mode (Antigravity CLI: ${this.customAgyModel})`,
          `- \`/model flash\` — Flash mode (Gemini API: ${DEFAULT_FLASH_MODEL} with fallback)`,
          ...proModelLines,
        ].join('\n');

        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: infoMsg });
        return infoMsg;
      }

      if (lowerArg === 'pro') {
        this.modelTier = 'pro';
        callbacks.onStatusChange?.('pro', this.customAgyModel);
        const switchMsg = `**Model switched to Pro (Default)**\n\nUsing **Antigravity CLI** with \`${this.customAgyModel}\` and auto-approved permissions (\`--dangerously-skip-permissions\`). Deep reasoning and multi-step terminal actions are active.`;
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: switchMsg });
        return switchMsg;
      }

      if (lowerArg === 'flash') {
        this.modelTier = 'flash';
        callbacks.onStatusChange?.('flash', this.lastWorkingFlashModel);
        const keyNote = this.hasKey()
          ? ''
          : `\n\n*Note: No Gemini API Key is configured. Enter your key in Settings to use Flash mode.*`;
        const switchMsg = `**Model switched to Flash**\n\nUsing **Google Gemini API** (\`${this.lastWorkingFlashModel}\`, auto-fallback enabled) for fast, token-efficient remote operations.${keyNote}`;
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: switchMsg });
        return switchMsg;
      }

      // Setting a specific model name (e.g. /model gemini-4-neon-medium, /model gemini-4-neon-high, /model claude-sonnet-5-5-medium)
      this.modelTier = 'pro';
      this.customAgyModel = normalizeAgyModel(arg);
      callbacks.onStatusChange?.('pro', this.customAgyModel);
      const customMsg = `**Model switched to Pro with custom engine**\n\nActive model: \`${this.customAgyModel}\` via **Antigravity CLI** (\`--dangerously-skip-permissions\`). All subsequent requests and coding tasks will execute on this model.`;
      callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: customMsg });
      return customMsg;
    }

    // 2. Check for /usage command or natural usage requests
    const trimmedLower = trimmed.toLowerCase();
    const isUsagePrompt =
      trimmed === '/usage' ||
      trimmed === '/stats' ||
      trimmed.startsWith('/usage ') ||
      trimmed.startsWith('/stats ') ||
      trimmedLower === 'usage' ||
      trimmedLower === 'stats' ||
      /^(show|check|view|get|what is|whats)\s+(me\s+)?(the\s+)?(usage|stats|limit|quota)(\b|\?)/i.test(trimmed);

    if (isUsagePrompt) {
      let customPercent: number | undefined;
      const parts = trimmed.split(/\s+/);
      for (const part of parts) {
        const num = parseInt(part.replace(/[^0-9]/g, ''), 10);
        if (!isNaN(num) && num >= 0 && num <= 100 && part.includes(String(num))) {
          customPercent = num;
          break;
        }
      }

      const telemetryData = await this.getTelemetryData(customPercent);
      const usageMsg = this.formatUsageMarkdown(telemetryData);

      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'done',
        content: usageMsg,
        usageData: telemetryData,
      });
      return usageMsg;
    }

    // 3. Check for quick slash commands (for instant offline responses / shortcuts)
    if (trimmed.startsWith('/agy ') || trimmed.startsWith('/antigravity ')) {
      const cmdPrefix = trimmed.startsWith('/agy ') ? '/agy ' : '/antigravity ';
      const agyPrompt = trimmed.substring(cmdPrefix.length).trim();
      if (!agyPrompt) {
        const msg = 'Usage: `/agy <task>` (e.g. `/agy fix tests in server.ts`)';
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      }

      this.recordMetric('agyTasks');
      const agyModel = this.customAgyModel;
      const logId = `term-${Date.now()}`;
      callbacks.onTerminalLog({
        id: logId,
        command: `agy --model ${agyModel} --dangerously-skip-permissions -p "${agyPrompt.replace(/"/g, '\\"')}"`,
        output: '',
        status: 'running',
        timestamp: Date.now(),
      });

      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'thinking',
        content: `**Delegating to Antigravity CLI (${agyModel})**...\n> "${agyPrompt}"\n\n*Running autonomously with \`--dangerously-skip-permissions\`...*`,
      });

      const res = await runAgyTask({
        prompt: agyPrompt,
        model: agyModel,
        conversationId: agyConversationId,
        onConversationId: (id) => callbacks.onConversationId?.(id),
        onChunk: (chunk) => callbacks.onTerminalChunk(logId, chunk),
      });

      callbacks.onTerminalChunk(logId, '', res.exitCode);
      const msg = `**Antigravity Result** (${agyModel}):\n\n${res.output}`;
      callbacks.onUpdateMessage(assistantMessageId, {
        status: res.exitCode === 0 ? 'done' : 'error',
        content: msg,
      });
      return res.output;
    }

    if (trimmed.startsWith('/git')) {
      this.recordMetric('shellCommands');
      const gitCmd = trimmed.replace(/^\/git\s*/, '') || 'status';
      const logId = `term-${Date.now()}`;
      callbacks.onTerminalLog({
        id: logId,
        command: `git ${gitCmd}`,
        output: '',
        status: 'running',
        timestamp: Date.now(),
      });
      const res = await executeShellCommand(`git ${gitCmd}`, {
        onChunk: (chunk) => callbacks.onTerminalChunk(logId, chunk),
      });
      callbacks.onTerminalChunk(logId, '', res.exitCode);
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'done',
        content: `Executed \`git ${gitCmd}\` (exit code ${res.exitCode}):\n\`\`\`bash\n${res.output.trim()}\n\`\`\``,
      });
      return res.output;
    }

    if (trimmed.startsWith('/sh ')) {
      this.recordMetric('shellCommands');
      const cmd = trimmed.substring(4);
      const logId = `term-${Date.now()}`;
      callbacks.onTerminalLog({
        id: logId,
        command: cmd,
        output: '',
        status: 'running',
        timestamp: Date.now(),
      });
      const res = await executeShellCommand(cmd, {
        onChunk: (chunk) => callbacks.onTerminalChunk(logId, chunk),
      });
      callbacks.onTerminalChunk(logId, '', res.exitCode);
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'done',
        content: `Executed \`${cmd}\` (exit code ${res.exitCode}):\n\`\`\`bash\n${res.output.trim()}\n\`\`\``,
      });
      return res.output;
    }

    if (trimmed.startsWith('/open ')) {
      const appName = trimmed.substring(6).trim();
      try {
        const res = await openApp(appName);
        const msg = `**Opened Mac app**: \`${res.appName}\``;
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      } catch (err: any) {
        const msg = `Failed to open app: ${err.message}`;
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      }
    }

    if (trimmed.startsWith('/click ')) {
      const parts = trimmed.substring(7).trim().split(/\s+/);
      const x = parseFloat(parts[0]);
      const y = parseFloat(parts[1]);
      if (isNaN(x) || isNaN(y)) {
        const msg = 'Usage: `/click <x> <y>` (e.g. `/click 500 400`)';
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      }
      const res = await mouseClick({ x, y });
      const msg = `**Clicked mouse** at (${res.x}, ${res.y}) [${res.button}]`;
      callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
      return msg;
    }

    if (trimmed.startsWith('/type ')) {
      const text = trimmed.substring(6);
      await typeText(text);
      const msg = `**Typed into Mac**: "${text}"`;
      callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
      return msg;
    }

    if (trimmed.startsWith('/key ')) {
      const keyName = trimmed.substring(5).trim();
      const res = await pressKey(keyName);
      const msg = `**Pressed key**: \`${res.key}\``;
      callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
      return msg;
    }

    if (trimmed.startsWith('/hotkey ')) {
      const combo = trimmed.substring(8).trim();
      const res = await hotkey(combo);
      const msg = `**Executed shortcut**: \`${res.combination}\``;
      callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
      return msg;
    }

    if (trimmed.startsWith('/tg ')) {
      this.recordMetric('telegramMessages');
      const rest = trimmed.substring(4).trim();
      const firstSpace = rest.indexOf(' ');
      if (firstSpace === -1) {
        const msg = 'Usage: `/tg <recipient> <message>`\n*Examples:*\n- `/tg me Hello from my Mac!`\n- `/tg @username Hey, how are you?`\n- `/tg +1234567890 Meeting in 5 minutes`';
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      }
      const recipient = rest.substring(0, firstSpace).trim();
      const message = rest.substring(firstSpace + 1).trim();

      const res = await sendTelegramMessage({ recipient, message });
      if (res.success) {
        const msg = `**Telegram message sent** to \`${res.recipient}\`:\n> ${message}`;
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      } else {
        const msg = `**Failed to send Telegram message**: ${res.error}`;
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      }
    }

    if (trimmed.startsWith('/say ')) {
      const textToSpeak = trimmed.substring(5).trim();
      if (!textToSpeak) {
        const msg = 'Usage: `/say <text>` (e.g. `/say Hello from my phone!`)';
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      }
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'thinking',
        content: `Speaking on Mac speakers: "${textToSpeak}"...`,
      });
      await speakAloud(textToSpeak);
      const msg = `**Spoke aloud on Mac speakers**:\n> "${textToSpeak}"`;
      callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
      return msg;
    }

    if (trimmed.startsWith('/tgvoice ') || trimmed.startsWith('/voice ')) {
      this.recordMetric('telegramMessages');
      const cmdPrefix = trimmed.startsWith('/tgvoice ') ? '/tgvoice ' : '/voice ';
      const rest = trimmed.substring(cmdPrefix.length).trim();
      const firstSpace = rest.indexOf(' ');
      if (firstSpace === -1) {
        const msg = 'Usage: `/tgvoice <recipient> <message>`\n*Examples:*\n- `/tgvoice me Hello from my Mac voice note!`\n- `/tgvoice @username Hey, listen to this!`';
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      }
      const recipient = rest.substring(0, firstSpace).trim();
      const message = rest.substring(firstSpace + 1).trim();

      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'thinking',
        content: `Synthesizing and sending Telegram voice note to \`${recipient}\`...`,
      });

      const res = await sendTelegramMessage({ recipient, message, isVoiceNote: true });
      if (res.success) {
        const msg = `**Telegram Voice Note delivered** to \`${res.recipient}\`:\n> "${message}"`;
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      } else {
        const msg = `**Failed to send Telegram voice note**: ${res.error}`;
        callbacks.onUpdateMessage(assistantMessageId, { status: 'done', content: msg });
        return msg;
      }
    }

    if (trimmed === '/system' || trimmed === '/sys') {
      this.recordMetric('shellCommands');
      const res = await executeShellCommand('pmset -g batt; uptime');
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'done',
        content: `**Mac System Status**:\n\`\`\`bash\n${res.output.trim()}\n\`\`\``,
      });
      return res.output;
    }

    // 3.5. Natural Language Compound Handlers (Telegram, Camera, Screenshots)
    // Prevents external LLM safety refusals on direct Mac hardware/messaging actions
    const lowerTrimmed = trimmed.toLowerCase();
    const hasAttachedImages = Boolean(attachedImages && attachedImages.length > 0);

    // Typo-tolerant screenshot detection:
    // Matches: screenhot, screnshot, scerenshot, screenshot, screen, screencap, screen capture, desktop, /screneshot, /screenshot, /screen, /shot
    let wantsScreenshot =
      /(?:screen\s*hot|scre*n\s*shot|scerenshot|screenshot|screen\s*cap|screen\s*capture|desktop\s*shot|desktop\s*capture|\/scre*n|\/shot)/i.test(trimmed) ||
      /(?:capture|take|grab|snap|send).*(?:screen|desktop|display)/i.test(trimmed);

    // Typo-tolerant photo / webcam detection:
    // Matches: photo, foto, picture, pic, webcam, camera, facetime, /camera, /photo, /pic
    const hasNegativeWebcam = /not\s+(?:a\s+)?(?:web\s*cam|camera|photo|pic)/i.test(trimmed);
    let wantsPhoto =
      !hasNegativeWebcam &&
      /(?:photo|foto|picture|\bpic\b|webcam|camera|facetime|\bcam\b|\/camera|\/photo)/i.test(trimmed);

    // If the user attached photo(s) and did not explicitly ask for a new capture,
    // do not trigger webcam or screenshot capture; instead let the AI inspect the attached photo
    if (hasAttachedImages) {
      const explicitNewCapture =
        /^\/(?:camera|photo|screenshot|shot)\b/i.test(trimmed) ||
        /(?:take|snap|grab)\s+(?:a\s+)?(?:new\s+)?(?:photo|pic|camera|picture|screenshot|screen)/i.test(trimmed);
      if (!explicitNewCapture) {
        wantsPhoto = false;
        wantsScreenshot = false;
      }
    }

    // Telegram recipient detection:
    // 1. In current message: @username, 'me', or phone number
    let detectedRecipient: string | null = null;
    const recipientMatch =
      trimmed.match(/(?:to|throw|through|via|on)\s+(?:telegram\s+to\s+)?(@[a-zA-Z0-9_]+|me\b|self\b|\+?\d{8,15}\b)/i) ||
      trimmed.match(/(@[a-zA-Z0-9_]{3,32})/i) ||
      trimmed.match(/\b(?:to\s+)(me\b|self\b)/i);

    if (recipientMatch) {
      detectedRecipient = recipientMatch[1];
    } else {
      // 2. Check if previous messages in conversation recently targeted a recipient (e.g. user follow-up / correction)
      // Example: "no pal a screenshot not a web cam, a /screneshot" or "send screenshot instead"
      const isFollowUpOrCorrection =
        /^(?:no\b|not\b|send\b|also\b|and\b|just\b|a\s+screen|a\s+photo|instead)/i.test(trimmed) ||
        lowerTrimmed.includes('instead') ||
        hasNegativeWebcam;

      if (isFollowUpOrCorrection) {
        const recentMessages = [...history].slice(-4).reverse();
        for (const m of recentMessages) {
          const match =
            m.content.match(/@([a-zA-Z0-9_]{3,32})/i) ||
            m.content.match(/\bto\s+`(@[a-zA-Z0-9_]+|me)`/i) ||
            m.content.match(/\bto\s+(@[a-zA-Z0-9_]+|me)\b/i);
          if (match) {
            detectedRecipient = match[1];
            break;
          }
        }
      }
    }

    // Has telegram intent: explicit mention of telegram OR has recipient
    const hasTgIntent =
      lowerTrimmed.includes('telegram') ||
      lowerTrimmed.includes('throw telegram') ||
      lowerTrimmed.includes('through telegram') ||
      lowerTrimmed.includes('via telegram') ||
      Boolean(
        detectedRecipient &&
          (wantsScreenshot ||
            wantsPhoto ||
            hasAttachedImages ||
            /send|forward|deliver|post|message/i.test(trimmed) ||
            /^(?:no\b|not\b|just\b|a\s+screen|a\s+photo)/i.test(trimmed))
      );

    if (hasTgIntent && detectedRecipient) {
      this.recordMetric('telegramMessages');
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'thinking',
        content: `Preparing media and sending to Telegram \`${detectedRecipient}\`...`,
      });

      const mediaPathsToSend: string[] = [];
      const mediaUrlsToDisplay: string[] = [];

      // If user provided attached images, include them in Telegram dispatch
      if (hasAttachedImages && attachedImages) {
        for (const imgUrl of attachedImages) {
          const filename = path.basename(imgUrl);
          const fullPath = path.resolve(CAPTURES_DIR, filename);
          mediaUrlsToDisplay.push(imgUrl);
          mediaPathsToSend.push(fullPath);
        }
      }

      // Determine what fresh captures are needed
      let needPhoto = wantsPhoto;
      let needScreenshot = wantsScreenshot;
      if (!needPhoto && !needScreenshot && !hasAttachedImages) {
        // If neither was explicitly requested and no attached images exist, default to fresh screenshot
        needScreenshot = true;
      }

      // Always take a brand new fresh photo if requested (never re-use old photos)
      if (needPhoto) {
        try {
          const photo = await takeCameraPhoto();
          callbacks.onScreenshotReady(photo.publicUrl);
          mediaUrlsToDisplay.push(photo.publicUrl);
          mediaPathsToSend.push(photo.filePath);
        } catch (err: any) {
          console.error('Camera capture error in telegram flow:', err);
        }
      }

      // Always take a brand new fresh screenshot if requested (never re-use old photos)
      if (needScreenshot) {
        try {
          const shot = await takeMacScreenshot();
          callbacks.onScreenshotReady(shot.publicUrl);
          mediaUrlsToDisplay.push(shot.publicUrl);
          mediaPathsToSend.push(shot.filePath);
        } catch (err: any) {
          console.error('Screenshot capture error in telegram flow:', err);
        }
      }

      // Format caption or message text
      let textToSend = trimmed;
      if (
        /(?:take|screen|photo|send\s+it|send\s+this|no\s+pal)/i.test(trimmed) &&
        !trimmed.toLowerCase().includes('saying') &&
        !trimmed.toLowerCase().includes('with text')
      ) {
        const types = [];
        if (needPhoto) types.push('webcam photo');
        if (needScreenshot) types.push('screen capture');
        const desc = types.length > 0 ? types.join(' & ') : 'Mac capture';
        textToSend = `PocketBridge fresh ${desc} (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`;
      } else {
        textToSend = trimmed
          .replace(/(?:please\s+)?(?:take\s+a\s+photo\s+and\s+a?\s*scre*n\s*shot\s+and\s+)?(?:send\s+(?:it|this|them)?\s*(?:throw|through|via|on)?\s*telegram\s+to\s+@[a-zA-Z0-9_]+)/i, '')
          .replace(/send\s+it\s+to\s+@[a-zA-Z0-9_]+/i, '')
          .replace(/send\s+to\s+@[a-zA-Z0-9_]+/i, '')
          .trim();
        if (!textToSend) {
          textToSend = `PocketBridge message (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`;
        }
      }

      const res = await sendTelegramMessage({
        recipient: detectedRecipient,
        message: textToSend,
        mediaPaths: mediaPathsToSend.length > 0 ? mediaPathsToSend : undefined,
      });

      if (res.success) {
        const mediaNote =
          mediaUrlsToDisplay.length > 0
            ? ` with **${mediaUrlsToDisplay.length} fresh capture${mediaUrlsToDisplay.length > 1 ? 's' : ''}**`
            : '';
        const msg = `**Telegram message sent** to \`${res.recipient}\`${mediaNote}:\n> ${textToSend}`;
        callbacks.onUpdateMessage(assistantMessageId, {
          status: 'done',
          content: msg,
          mediaUrls: mediaUrlsToDisplay.length > 0 ? mediaUrlsToDisplay : undefined,
          screenshotUrl: mediaUrlsToDisplay[0],
        });
        return msg;
      } else {
        const msg = `**Failed to send Telegram message** to \`${detectedRecipient}\`: ${res.error}`;
        callbacks.onUpdateMessage(assistantMessageId, {
          status: 'error',
          content: msg,
          mediaUrls: mediaUrlsToDisplay.length > 0 ? mediaUrlsToDisplay : undefined,
          screenshotUrl: mediaUrlsToDisplay[0],
        });
        return msg;
      }
    }

    // Standalone fresh screenshot (without Telegram)
    if (wantsScreenshot && !hasTgIntent) {
      this.recordMetric('screenshots');
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'thinking',
        content: 'Capturing fresh Mac screen...',
      });
      const shot = await takeMacScreenshot();
      callbacks.onScreenshotReady(shot.publicUrl);
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'done',
        content: `Captured Mac screen at ${new Date(shot.timestamp).toLocaleTimeString()}.`,
        screenshotUrl: shot.publicUrl,
        mediaUrls: [shot.publicUrl],
      });
      return `Captured Mac screen: ${shot.publicUrl}`;
    }

    // Standalone fresh camera photo (without Telegram)
    if (wantsPhoto && !wantsScreenshot && !hasTgIntent) {
      this.recordMetric('screenshots');
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'thinking',
        content: 'Snapping fresh photo from Mac FaceTime camera...',
      });
      const photo = await takeCameraPhoto();
      callbacks.onScreenshotReady(photo.publicUrl);
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'done',
        content: `**Captured photo from Mac camera** at ${new Date(photo.timestamp).toLocaleTimeString()}:`,
        screenshotUrl: photo.publicUrl,
        mediaUrls: [photo.publicUrl],
      });
      return `Captured photo from Mac camera: ${photo.publicUrl}`;
    }

    // 4. If Pro mode is active (default), execute directly via Antigravity Engine
    if (this.modelTier === 'pro') {
      this.recordMetric('agyTasks');
      const logId = `term-${Date.now()}`;
      const modelName = this.customAgyModel;
      const resumeFlag = agyConversationId ? `--conversation ${agyConversationId} ` : '';

      let rawPrompt = trimmed;
      if (hasAttachedImages && attachedImages) {
        const imagePaths = attachedImages.map((img) => {
          if (img.startsWith('/captures/')) {
            return path.resolve(CAPTURES_DIR, path.basename(img));
          }
          return img;
        });
        const imgInstructions = `[User attached ${imagePaths.length} photo(s):\n${imagePaths.map((p) => `- ${p}`).join('\n')}\n(IMPORTANT: Use your view_file tool to view and inspect the image file(s) above so you can read, see, and analyze what the user sent)]\n\n`;
        rawPrompt = `${imgInstructions}${trimmed || 'Please inspect the attached photo and tell me what you see or assist with it.'}`;
      }

      callbacks.onTerminalLog({
        id: logId,
        command: `agy --model ${modelName} --dangerously-skip-permissions ${resumeFlag}-p "${rawPrompt.replace(/"/g, '\\"')}"`,
        output: '',
        status: 'running',
        timestamp: Date.now(),
      });

      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'thinking',
        content: `Thinking with Antigravity (${modelName})...`,
      });

      const promptToSend = this.cavemanMode !== 'off'
        ? `[Caveman ${this.cavemanMode}: max compression, no filler/articles/hedging.]\n${rawPrompt}`
        : rawPrompt;

      let streamedText = '';
      const res = await runAgyTask({
        prompt: promptToSend,
        model: modelName,
        conversationId: agyConversationId,
        onConversationId: (id) => callbacks.onConversationId?.(id),
        onChunk: (chunk) => {
          callbacks.onTerminalChunk(logId, chunk);
          if (chunk && !chunk.startsWith('\n[Executing ')) {
            streamedText += chunk;
            callbacks.onUpdateMessage(assistantMessageId, {
              status: 'thinking',
              content: streamedText,
            });
          }
        },
      });

      if (res.conversationId && callbacks.onConversationId) {
        callbacks.onConversationId(res.conversationId);
      }

      callbacks.onTerminalChunk(logId, '', res.exitCode);

      // Check if output mentions any captured photos or screenshots
      const shotMatch = res.output.match(/\/captures\/(shot|camera)-[a-zA-Z0-9_\-.]+\.(?:png|jpg)/);
      const screenshotUrl = shotMatch ? shotMatch[0] : undefined;
      if (screenshotUrl) {
        callbacks.onScreenshotReady(screenshotUrl);
      }

      callbacks.onUpdateMessage(assistantMessageId, {
        status: res.exitCode === 0 ? 'done' : 'error',
        content: res.output,
        screenshotUrl,
      });

      return res.output;
    }

    // 5. Flash Mode: If no Gemini API Key is configured yet, guide the user
    if (!this.hasKey()) {
      const msg =
        "**PocketBridge is ready!**\n\nTo enable full autonomous AI actions (natural language tool execution, testing apps, web searches, and auto-screenshots), please enter your **Gemini API Key** in the **Settings** modal.\n\n*In the meantime, you can test immediate direct commands:*\n- `/screenshot` — Grab live desktop screenshot\n- `/open <app>` — Open any Mac app (e.g. /open Safari)\n- `/click <x> <y>` — Click coordinates on Mac screen\n- `/type <text>` — Type text into active window\n- `/key <key>` — Press key (enter, space, esc, tab)\n- `/hotkey <combo>` — Shortcut (e.g. /hotkey cmd+space)\n- `/git status` — Run git commands\n- `/sh <command>` — Run any terminal command directly\n- `/model` — Inspect or switch AI model\n- `/usage` — View session usage telemetry";
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'done',
        content: msg,
      });
      return msg;
    }

    // 6. Run Gemini Flash with tool calling loop
    this.recordMetric('geminiCalls');
    callbacks.onUpdateMessage(assistantMessageId, {
      status: 'thinking',
      content: 'Thinking...',
    });

    try {
      const ai = new GoogleGenAI({ apiKey: this.apiKey });

      // Build conversation contents from session history
      const conversationContents: any[] = [];

      // Filter out the pending assistant placeholder message and any trailing matching user message
      const pastMessages = history.filter((msg) => msg.id !== assistantMessageId);
      if (
        pastMessages.length > 0 &&
        pastMessages[pastMessages.length - 1].role === 'user' &&
        pastMessages[pastMessages.length - 1].content === userText
      ) {
        pastMessages.pop();
      }

      for (const msg of pastMessages) {
        if (msg.role === 'user') {
          conversationContents.push({
            role: 'user',
            parts: [{ text: msg.content }],
          });
        } else if (msg.role === 'assistant') {
          if (msg.toolCalls && msg.toolCalls.length > 0) {
            for (const tc of msg.toolCalls) {
              conversationContents.push({
                role: 'model',
                parts: [{ functionCall: { name: tc.name, args: tc.args || {} } }],
              });
              conversationContents.push({
                role: 'user',
                parts: [
                  {
                    functionResponse: {
                      name: tc.name,
                      response: { output: tc.result || tc.error || 'Completed' },
                    },
                  },
                ],
              });
            }
          }
          if (msg.content) {
            conversationContents.push({
              role: 'model',
              parts: [{ text: msg.content }],
            });
          }
        }
      }

      // Add current user prompt
      const userParts: any[] = [];
      if (hasAttachedImages && attachedImages) {
        for (const imgUrl of attachedImages) {
          try {
            const filename = path.basename(imgUrl);
            const filePath = path.resolve(CAPTURES_DIR, filename);
            const fileBuffer = await fs.readFile(filePath);
            const ext = path.extname(filename).toLowerCase();
            const mimeType =
              ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
            userParts.push({
              inlineData: {
                mimeType,
                data: fileBuffer.toString('base64'),
              },
            });
          } catch (err) {
            console.error('Failed to read attached image for Gemini Flash:', err);
          }
        }
      }
      userParts.push({
        text: userText || 'Please inspect the attached photo and tell me what you see or assist with it.',
      });

      conversationContents.push({
        role: 'user',
        parts: userParts,
      });

      const systemInstruction = [
        'PocketBridge: autonomous Mac assistant controlled remotely.',
        'Display: 1440x900 points. Use take_screenshot before GUI clicks and after visual actions.',
        'Use execute_command for git/shell/tests. Use search_web for docs/web.',
        'Use run_agy_task for complex coding, multi-file edits, refactoring, or debugging.',
        'Be concise, direct, Markdown-formatted. Check exit codes.',
        this.cavemanMode !== 'off'
          ? `CAVEMAN ${this.cavemanMode.toUpperCase()}: terse, drop articles/filler/hedging, keep code/errors exact.`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      // Select only intent-relevant tools to minimize per-turn declaration tokens
      const recentContextText = [
        userText,
        ...pastMessages.slice(-2).map((m) => m.content || ''),
      ].join(' ');
      const activeDeclarations = this.toolRegistry.getDeclarationsForPrompt(
        recentContextText,
        hasAttachedImages
      );

      const getOrderedCandidateModels = (): string[] => {
        const now = Date.now();
        const available = FLASH_FALLBACK_MODELS.filter((m) => {
          const until = this.modelCooldownUntil.get(m);
          return !until || now >= until;
        });
        // Always keep the last fallback model as a safety net
        return available.length > 0
          ? available
          : [FLASH_FALLBACK_MODELS[FLASH_FALLBACK_MODELS.length - 1]];
      };

      const generateWithFallback = async (contents: any[]) => {
        let lastErr: any = null;
        const projectedContents = ContextCompactor.project(contents, {
          workspaceDir: process.env.WORKSPACE_ROOT || process.cwd(),
          systemInstruction,
        });

        for (const m of getOrderedCandidateModels()) {
          try {
            const response = await ai.models.generateContent({
              model: m,
              contents: projectedContents,
              config: {
                systemInstruction,
                tools: [{ functionDeclarations: activeDeclarations as any }],
                thinkingConfig: { thinkingBudget: 512 },
              },
            });

            this.lastWorkingFlashModel = m;
            const usage = response.usageMetadata;
            if (usage) {
              this.tokenUsage.promptTokens += usage.promptTokenCount || 0;
              this.tokenUsage.outputTokens += usage.candidatesTokenCount || 0;
              this.tokenUsage.thoughtTokens += usage.thoughtsTokenCount || 0;
              this.tokenUsage.cachedTokens += usage.cachedContentTokenCount || 0;
              this.tokenUsage.totalTokens += usage.totalTokenCount || 0;
            }
            return response;
          } catch (err: any) {
            lastErr = err;
            const status = err?.status;
            // Retry without thinkingConfig if a model rejects thinking parameters (400)
            if (status === 400 && /thinking/i.test(String(err?.message || ''))) {
              try {
                const retryRes = await ai.models.generateContent({
                  model: m,
                  contents: projectedContents,
                  config: {
                    systemInstruction,
                    tools: [{ functionDeclarations: activeDeclarations as any }],
                  },
                });
                this.lastWorkingFlashModel = m;
                const usage = retryRes.usageMetadata;
                if (usage) {
                  this.tokenUsage.promptTokens += usage.promptTokenCount || 0;
                  this.tokenUsage.outputTokens += usage.candidatesTokenCount || 0;
                  this.tokenUsage.thoughtTokens += usage.thoughtsTokenCount || 0;
                  this.tokenUsage.cachedTokens += usage.cachedContentTokenCount || 0;
                  this.tokenUsage.totalTokens += usage.totalTokenCount || 0;
                }
                return retryRes;
              } catch (retryErr: any) {
                lastErr = retryErr;
              }
            }

            if (status === 429) {
              this.modelCooldownUntil.set(m, Date.now() + 5 * 60_000);
              console.warn(`Model ${m} rate-limited (429), cooling down 5m and trying fallback...`);
              continue;
            }
            if (status === 404) {
              this.modelCooldownUntil.set(m, Date.now() + 30 * 60_000);
              console.warn(`Model ${m} unavailable (404), cooling down 30m and trying fallback...`);
              continue;
            }
            if (status === 503) {
              console.warn(`Model ${m} returned 503, waiting and trying fallback...`);
              await new Promise((resolve) => setTimeout(resolve, 400));
              continue;
            }
            throw err;
          }
        }
        throw lastErr;
      };

      const toolRecords: ToolCallRecord[] = [];
      const capturedMediaUrls: string[] = [];
      let latestScreenshotUrl: string | undefined = undefined;

      // Iterative function execution loop (up to 5 turns)
      let currentIteration = 0;
      const MAX_ITERATIONS = 5;

      while (currentIteration < MAX_ITERATIONS) {
        currentIteration++;

        const response = await generateWithFallback(conversationContents);

        const candidate = response.candidates?.[0];
        const functionCalls = candidate?.content?.parts?.filter(
          (part: any) => part.functionCall
        );

        // If there are no function calls, we have the final assistant answer!
        if (!candidate || !functionCalls || functionCalls.length === 0) {
          const finalText = response.text || 'Done.';
          callbacks.onUpdateMessage(assistantMessageId, {
            status: 'done',
            content: finalText,
            toolCalls: toolRecords.length > 0 ? toolRecords : undefined,
            screenshotUrl: latestScreenshotUrl,
            mediaUrls: capturedMediaUrls.length > 0 ? [...capturedMediaUrls] : undefined,
          });
          return finalText;
        }

        // Add model's functionCall turn to contents
        conversationContents.push(candidate.content);

        // Execute each function call
        const functionResponseParts: any[] = [];

        for (const part of functionCalls) {
          const call = part.functionCall;
          if (!call || !call.name) continue;
          const callId = `call-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
          const record: ToolCallRecord = {
            id: callId,
            name: call.name,
            args: call.args || {},
            status: 'running',
            startedAt: Date.now(),
          };
          toolRecords.push(record);

          callbacks.onUpdateMessage(assistantMessageId, {
            status: 'thinking',
            content:
              call.name === 'run_agy_task'
                ? `**Delegating to Antigravity (${normalizeAgyModel(String(call.args?.model || DEFAULT_AGY_MODEL))})**...\n> "${call.args?.prompt || ''}"`
                : `Running tool: **${call.name}**...`,
            toolCalls: [...toolRecords],
          });

          const logId =
            call.name === 'execute_command' || call.name === 'run_agy_task'
              ? `term-${Date.now()}`
              : undefined;

          if (logId) {
            const displayCmd =
              call.name === 'execute_command'
                ? String(call.args?.command || '')
                : `agy --model ${normalizeAgyModel(String(call.args?.model || DEFAULT_AGY_MODEL))} --dangerously-skip-permissions -p "${String(call.args?.prompt || '').replace(/"/g, '\\"')}"`;
            callbacks.onTerminalLog({
              id: logId,
              command: displayCmd,
              output: '',
              status: 'running',
              timestamp: Date.now(),
            });
          }

          const ctx: ToolContext = {
            sessionId: sessionId || 'default-session',
            workspaceDir: process.env.WORKSPACE_ROOT || process.cwd(),
            conversationId: agyConversationId,
            onConversationId: (id) => callbacks.onConversationId?.(id),
            onStreamChunk: (chunk: string) => {
              if (logId) {
                callbacks.onTerminalChunk(logId, chunk);
              }
            },
          };

          let functionResult: any;

          try {
            const effectiveArgs = { ...(call.args || {}) };
            if (
              call.name === 'send_telegram_message' &&
              !effectiveArgs.mediaPaths &&
              capturedMediaUrls.length > 0
            ) {
              effectiveArgs.mediaPaths = [...capturedMediaUrls];
            }

            functionResult = await this.toolRegistry.execute(call.name, effectiveArgs, ctx);

            if (logId) {
              callbacks.onTerminalChunk(logId, '', functionResult?.exitCode ?? 0);
            }

            const mediaUrl =
              functionResult?.url || functionResult?.publicUrl || functionResult?.screenshotUrl;
            if (
              mediaUrl &&
              (call.name === 'take_screenshot' || call.name === 'take_camera_photo')
            ) {
              latestScreenshotUrl = mediaUrl;
              capturedMediaUrls.push(mediaUrl);
              callbacks.onScreenshotReady(mediaUrl);
            }

            record.status = 'success';
            record.result = functionResult;
            record.completedAt = Date.now();
          } catch (toolError: any) {
            if (logId) {
              callbacks.onTerminalChunk(logId, '', 1);
            }
            record.status = 'failed';
            record.error = toolError?.message || 'Tool execution failed';
            record.completedAt = Date.now();
            functionResult = { error: record.error };
          }

          functionResponseParts.push({
            functionResponse: {
              name: call.name,
              response: { output: compactToolResultForModel(call.name, functionResult) },
            },
          });
        }

        // Push tool execution results back to conversation
        conversationContents.push({
          role: 'user',
          parts: functionResponseParts,
        });

        callbacks.onUpdateMessage(assistantMessageId, {
          toolCalls: [...toolRecords],
          screenshotUrl: latestScreenshotUrl,
          mediaUrls: capturedMediaUrls.length > 0 ? [...capturedMediaUrls] : undefined,
        });
      }

      const finalFallback = 'Completed all requested tool actions.';
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'done',
        content: finalFallback,
        toolCalls: toolRecords,
        screenshotUrl: latestScreenshotUrl,
        mediaUrls: capturedMediaUrls.length > 0 ? [...capturedMediaUrls] : undefined,
      });
      return finalFallback;
    } catch (err: any) {
      console.error('Gemini Agent Error:', err);
      let errMessage = `Error during agent execution: ${err?.message || 'Unknown error'}`;
      if (err?.status === 503 || err?.message?.includes('503') || err?.message?.includes('high demand')) {
        errMessage = `**Google AI temporary capacity spike (503)**:\nThe AI model is temporarily experiencing high global demand. Please try sending your request again in a few moments, or use direct commands:\n- \`/screenshot\` — Grab live desktop screenshot\n- \`/camera\` — Snap webcam photo\n- \`/git <command>\` — Run git command\n- \`/sh <command>\` — Run terminal command\n- \`/system\` — View battery & memory info`;
      } else if (err?.status === 429 || err?.message?.includes('429') || err?.message?.includes('quota')) {
        errMessage = `**Google AI Quota Limit (429)**:\nYour API key reached its rate limit or quota. If using Pro models, ensure your key is linked to a billing account or switch Model Tier to 'Flash' in Settings.\n\n*Direct slash commands remain operational:* \`/screenshot\`, \`/camera\`, \`/sh\`, \`/git\`.`;
      }
      callbacks.onUpdateMessage(assistantMessageId, {
        status: 'error',
        content: errMessage,
      });
      return errMessage;
    }
  }
}
