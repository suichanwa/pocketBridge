import React from 'react';
import { Button } from '@/components/ui/button.js';
import { Camera, GitBranch, Cpu, Video, Activity } from 'lucide-react';

interface QuickActionsProps {
  onAction: (action: 'screenshot' | 'camera' | 'git_status' | 'system_info' | 'usage') => void;
  disabled?: boolean;
  fiveHourLimitPercent?: number;
}

export const QuickActions: React.FC<QuickActionsProps> = ({ onAction, disabled, fiveHourLimitPercent = 80 }) => {
  const isCritical = fiveHourLimitPercent >= 90;
  const isWarning = fiveHourLimitPercent >= 75 && !isCritical;
  const isModerate = fiveHourLimitPercent >= 50 && fiveHourLimitPercent < 75;

  let btnClasses = 'border-emerald-500/30 hover:border-emerald-500/60 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300';
  let iconColor = 'text-emerald-400';
  let strongColor = 'text-emerald-200';

  if (isCritical) {
    btnClasses = 'border-rose-500/40 hover:border-rose-500/60 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 animate-pulse';
    iconColor = 'text-rose-400';
    strongColor = 'text-rose-200';
  } else if (isWarning) {
    btnClasses = 'border-amber-500/30 hover:border-amber-500/60 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300';
    iconColor = 'text-amber-400';
    strongColor = 'text-amber-200';
  } else if (isModerate) {
    btnClasses = 'border-sky-500/30 hover:border-sky-500/60 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300';
    iconColor = 'text-sky-400';
    strongColor = 'text-sky-200';
  }

  return (
    <div className="flex items-center gap-1.5 overflow-x-auto py-1 scrollbar-none no-scrollbar">
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => onAction('usage')}
        className={`h-7 text-xs px-2.5 rounded-full shrink-0 border gap-1.5 transition-colors ${btnClasses}`}
        title="View 5-hour limit and telemetry"
      >
        <Activity className={`w-3.5 h-3.5 ${iconColor}`} />
        <span>5h Limit: <strong className={strongColor}>{fiveHourLimitPercent}%</strong></span>
      </Button>

      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => onAction('screenshot')}
        className="h-7 text-xs px-2.5 rounded-full shrink-0 border border-border/40 hover:border-primary/50 gap-1.5 bg-secondary/60 hover:bg-secondary"
      >
        <Camera className="w-3.5 h-3.5 text-sky-400" />
        <span>Snap Screen</span>
      </Button>

      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => onAction('camera')}
        className="h-7 text-xs px-2.5 rounded-full shrink-0 border border-border/40 hover:border-primary/50 gap-1.5 bg-secondary/60 hover:bg-secondary"
      >
        <Video className="w-3.5 h-3.5 text-violet-400" />
        <span>Webcam</span>
      </Button>

      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => onAction('git_status')}
        className="h-7 text-xs px-2.5 rounded-full shrink-0 border border-border/40 hover:border-primary/50 gap-1.5 bg-secondary/60 hover:bg-secondary"
      >
        <GitBranch className="w-3.5 h-3.5 text-emerald-400" />
        <span>Git Status</span>
      </Button>

      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => onAction('system_info')}
        className="h-7 text-xs px-2.5 rounded-full shrink-0 border border-border/40 hover:border-primary/50 gap-1.5 bg-secondary/60 hover:bg-secondary"
      >
        <Cpu className="w-3.5 h-3.5 text-amber-400" />
        <span>System Info</span>
      </Button>
    </div>
  );
};
