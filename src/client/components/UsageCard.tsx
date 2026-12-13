import React from 'react';
import {
  Activity,
  Sparkles,
  Terminal,
  Camera,
  Zap,
  Send,
  Clock,
  Cpu,
  Layers,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge.js';
import type { UsageTelemetryData } from '../../shared/types.js';

interface UsageCardProps {
  data: UsageTelemetryData;
}

export function extractUsageData(
  content: string,
  explicitData?: UsageTelemetryData
): UsageTelemetryData | null {
  if (explicitData) return explicitData;
  if (!content) return null;

  const match = content.match(/<!--\s*POCKETBRIDGE_USAGE_METRIC:\s*(\{.+?\})\s*-->/);
  if (match) {
    try {
      return JSON.parse(match[1]) as UsageTelemetryData;
    } catch {
      return null;
    }
  }
  return null;
}

export const UsageCard: React.FC<UsageCardProps> = ({ data }) => {
  const { fiveHourLimit, weeklyLimit, aiEngine, session, breakdown, system } = data;
  const percent = Math.min(100, Math.max(0, fiveHourLimit.usedPercent));
  const remainingPercent = Math.max(0, 100 - percent);

  // Status styling based on percentage
  const isCritical = percent >= 90;
  const isWarning = percent >= 75 && !isCritical;
  const isModerate = percent >= 50 && percent < 75;

  let statusBadgeColor = 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
  let statusText = 'HEALTHY CAPACITY';
  let barGradient = 'from-emerald-500 via-teal-400 to-emerald-400';
  let cardGlow = 'border-emerald-500/30 shadow-emerald-950/20';
  let percentColor = 'text-emerald-400';
  let iconBoxColor = 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400';

  if (isCritical) {
    statusBadgeColor = 'bg-rose-500/20 text-rose-400 border-rose-500/40';
    statusText = 'CRITICAL LIMIT';
    barGradient = 'from-amber-500 via-rose-500 to-red-600';
    cardGlow = 'border-rose-500/40 shadow-rose-950/30';
    percentColor = 'text-rose-400';
    iconBoxColor = 'bg-rose-500/10 border-rose-500/25 text-rose-400';
  } else if (isWarning) {
    statusBadgeColor = 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    statusText = 'APPROACHING LIMIT';
    barGradient = 'from-amber-500 via-orange-400 to-rose-400';
    cardGlow = 'border-amber-500/40 shadow-amber-950/30';
    percentColor = 'text-amber-400';
    iconBoxColor = 'bg-amber-500/10 border-amber-500/25 text-amber-400';
  } else if (isModerate) {
    statusBadgeColor = 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    statusText = 'MODERATE USAGE';
    barGradient = 'from-sky-500 via-teal-400 to-amber-400';
    cardGlow = 'border-sky-500/30 shadow-sky-950/20';
    percentColor = 'text-sky-400';
    iconBoxColor = 'bg-sky-500/10 border-sky-500/25 text-sky-400';
  }

  const hoursReset = Math.floor(fiveHourLimit.resetsInMinutes / 60);
  const minsReset = fiveHourLimit.resetsInMinutes % 60;
  const resetStr = `${hoursReset > 0 ? `${hoursReset}h ` : ''}${minsReset}m`;

  return (
    <div className={`rounded-2xl border ${cardGlow} bg-card p-4 sm:p-5 shadow-lg space-y-4 my-2 text-foreground`}>
      {/* Top Banner: 5-Hour Limit Hero */}
      <div className="rounded-xl border border-border/70 bg-gradient-to-br from-secondary/80 via-card to-background p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className={`w-8 h-8 rounded-lg border flex items-center justify-center ${iconBoxColor}`}>
              <Activity className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  5-Hour Rolling Limit
                </span>
                <Badge variant="outline" className={`text-[10px] py-0 px-1.5 h-4.5 font-mono ${statusBadgeColor}`}>
                  {isWarning || isCritical ? <AlertTriangle className="w-2.5 h-2.5 mr-1 inline" /> : <CheckCircle2 className="w-2.5 h-2.5 mr-1 inline" />}
                  {statusText}
                </Badge>
              </div>
              <h3 className="text-base sm:text-lg font-bold tracking-tight text-foreground flex items-baseline gap-1.5 mt-0.5">
                <span className={`${percentColor} text-xl sm:text-2xl font-black`}>{percent}%</span>
                <span className="text-xs sm:text-sm font-medium text-muted-foreground">5-hour limit used out of 100%</span>
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-1.5 bg-background/80 border border-border/60 rounded-lg px-2.5 py-1 text-xs text-muted-foreground">
            <Clock className="w-3.5 h-3.5 text-sky-400" />
            <span>Resets in <strong className="text-foreground">{resetStr}</strong></span>
          </div>
        </div>

        {/* Multi-colored Progress Bar */}
        <div className="space-y-1.5">
          <div className="relative w-full h-3.5 bg-black/60 rounded-full border border-border/80 p-0.5 overflow-hidden shadow-inner">
            <div
              className={`h-full rounded-full bg-gradient-to-r ${barGradient} transition-all duration-500 shadow-sm`}
              style={{ width: `${percent}%` }}
            />
          </div>

          {/* Scale Marks */}
          <div className="flex items-center justify-between text-[10px] text-muted-foreground font-mono px-0.5">
            <span>0%</span>
            <span className="text-teal-400/80">50%</span>
            <span className="text-amber-400 font-semibold">80% Warning</span>
            <span className="text-rose-400/80">100%</span>
          </div>
        </div>

        {/* Headroom / Capacity summary */}
        <div className="flex flex-wrap items-center justify-between text-xs text-muted-foreground pt-1 border-t border-border/40">
          <span>
            Headroom: <strong className="text-emerald-400">{remainingPercent}% capacity remaining</strong>
          </span>
          <span className="font-mono text-[11px]">
            {fiveHourLimit.source === 'agy-live'
              ? `Live AGY quota${fiveHourLimit.resetAt ? ` · resets ${fiveHourLimit.resetAt}` : ''}`
              : `${fiveHourLimit.usedRequests} / ${fiveHourLimit.totalLimit} session calls`}
          </span>
        </div>

        {/* Weekly Limit Bar (when live AGY quota available) */}
        {weeklyLimit && (
          <div className="space-y-1.5 pt-2 border-t border-border/40">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-muted-foreground uppercase tracking-wider text-[10px]">
                Weekly Limit
              </span>
              <span className="font-mono text-[11px] text-foreground">
                <strong>{weeklyLimit.usedPercent}%</strong> used ·{' '}
                <span className="text-emerald-400">{weeklyLimit.remainingPercent}% remaining</span>
                {weeklyLimit.resetAt ? ` · resets ${weeklyLimit.resetAt}` : ''}
              </span>
            </div>
            <div className="w-full h-2 bg-black/50 rounded-full border border-border/70 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  weeklyLimit.usedPercent >= 90
                    ? 'bg-rose-500'
                    : weeklyLimit.usedPercent >= 75
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, weeklyLimit.usedPercent))}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* AI Engine & Session Telemetry */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        <div className="rounded-xl border border-violet-500/25 bg-violet-500/5 p-3 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-violet-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-violet-400" />
              AI Engine & Architecture
            </span>
            <Badge variant="outline" className="text-[10px] py-0 px-1.5 bg-violet-500/10 text-violet-300 border-violet-500/30 font-mono">
              {aiEngine.tier.toUpperCase()}
            </Badge>
          </div>
          <div className="font-mono text-[11px] text-foreground bg-background/60 rounded-md p-1.5 border border-border/50 truncate">
            {aiEngine.modelName}
          </div>
          <p className="text-[11px] text-muted-foreground flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
            <span className="truncate">{aiEngine.quotaStatus}</span>
          </p>
        </div>

        <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-3 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-sky-300 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-sky-400" />
              Runtime Session
            </span>
            <span className="font-mono text-sky-400 font-semibold">{session.uptimeStr}</span>
          </div>
          <div className="flex items-center justify-between text-[11px] bg-background/60 rounded-md p-1.5 border border-border/50">
            <span className="text-muted-foreground">Total Requests Handled:</span>
            <span className="font-bold text-foreground font-mono">{session.totalRequests}</span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Uptime Duration:</span>
            <span className="font-mono">{Math.floor(session.uptimeSec / 60)} minutes</span>
          </div>
        </div>
      </div>

      {/* Colorful Execution Breakdown Grid */}
      <div className="space-y-2">
        <span className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-primary" />
          Execution Breakdown
        </span>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {/* AGY Tasks */}
          <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-2.5 text-center">
            <div className="flex items-center justify-center gap-1 text-violet-400 mb-1">
              <Sparkles className="w-3.5 h-3.5" />
              <span className="text-[10px] font-semibold uppercase tracking-wider">AGY Tasks</span>
            </div>
            <div className="text-lg font-bold font-mono text-violet-200">{breakdown.agyTasks}</div>
          </div>

          {/* Terminal / Shell */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-center">
            <div className="flex items-center justify-center gap-1 text-emerald-400 mb-1">
              <Terminal className="w-3.5 h-3.5" />
              <span className="text-[10px] font-semibold uppercase tracking-wider">Terminal</span>
            </div>
            <div className="text-lg font-bold font-mono text-emerald-200">{breakdown.shellCommands}</div>
          </div>

          {/* Screenshots / Camera */}
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-2.5 text-center">
            <div className="flex items-center justify-center gap-1 text-sky-400 mb-1">
              <Camera className="w-3.5 h-3.5" />
              <span className="text-[10px] font-semibold uppercase tracking-wider">Captures</span>
            </div>
            <div className="text-lg font-bold font-mono text-sky-200">{breakdown.screenshots}</div>
          </div>

          {/* Gemini Calls */}
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-center">
            <div className="flex items-center justify-center gap-1 text-amber-400 mb-1">
              <Zap className="w-3.5 h-3.5" />
              <span className="text-[10px] font-semibold uppercase tracking-wider">Gemini API</span>
            </div>
            <div className="text-lg font-bold font-mono text-amber-200">{breakdown.geminiCalls}</div>
          </div>

          {/* Telegram Messages */}
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-2.5 text-center col-span-2 sm:col-span-1">
            <div className="flex items-center justify-center gap-1 text-indigo-400 mb-1">
              <Send className="w-3.5 h-3.5" />
              <span className="text-[10px] font-semibold uppercase tracking-wider">Telegram</span>
            </div>
            <div className="text-lg font-bold font-mono text-indigo-200">{breakdown.telegramMessages}</div>
          </div>
        </div>
      </div>

      {/* Mac Hardware & System Telemetry */}
      <div className="rounded-xl border border-border/60 bg-secondary/40 p-3 space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-muted-foreground flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-primary" />
            Mac Hardware & Process Memory
          </span>
          <span className="font-mono text-muted-foreground text-[11px]">
            Node RSS: <strong className="text-foreground">{system.nodeRssMb} MB</strong> | Heap: <strong className="text-foreground">{system.nodeHeapMb} MB</strong>
          </span>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">Mac RAM Utilization</span>
            <span className="font-mono font-medium">
              <strong className="text-primary">{system.ramUsedPercent}%</strong> ({system.ramFreeGb} GB free / {system.ramTotalGb} GB total)
            </span>
          </div>
          <div className="w-full h-2 bg-black/40 rounded-full border border-border/60 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-primary/70 to-primary rounded-full transition-all duration-300"
              style={{ width: `${system.ramUsedPercent}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
