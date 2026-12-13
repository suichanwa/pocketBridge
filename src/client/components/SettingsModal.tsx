import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog.js';
import { Button } from '@/components/ui/button.js';
import { Input } from '@/components/ui/input.js';
import { Badge } from '@/components/ui/badge.js';
import {
  Key,
  Lock,
  Send,
  Check,
  ExternalLink,
  Copy,
  Sparkles,
  ShieldCheck,
  Smartphone,
  Brain,
  Zap,
  Bell,
  BellRing,
  BellOff,
} from 'lucide-react';
import type { SystemStatus, ConfigSettings } from '../../shared/types.js';
import { DEFAULT_AGY_MODEL, PRO_AGY_MODELS, getModelLabel } from '../../shared/models.js';

interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  status: SystemStatus | null;
  onSaveSettings: (settings: ConfigSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onOpenChange,
  status,
  onSaveSettings,
}) => {
  const [geminiKey, setGeminiKey] = useState('');
  const [modelTier, setModelTier] = useState<'flash' | 'pro'>(status?.modelTier || 'pro');
  const [activeModel, setActiveModel] = useState<string>(status?.activeModel || DEFAULT_AGY_MODEL);
  const [accessPin, setAccessPin] = useState(localStorage.getItem('pb_pin') || '');
  const [tgId, setTgId] = useState('');
  const [tgHash, setTgHash] = useState('');
  const [telegramNotify, setTelegramNotify] = useState(Boolean(status?.telegramNotifyOnComplete));
  const [notifPermission, setNotifPermission] = useState<string>(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedTailscale, setCopiedTailscale] = useState(false);
  const [isSaved, setIsSaved] = useState(false);

  useEffect(() => {
    if (open) {
      setIsSaved(false);
      if (status?.modelTier) {
        setModelTier(status.modelTier);
      }
      if (status?.activeModel && status.modelTier === 'pro') {
        setActiveModel(status.activeModel);
      }
      if (status?.telegramNotifyOnComplete !== undefined) {
        setTelegramNotify(status.telegramNotifyOnComplete);
      }
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setNotifPermission(Notification.permission);
      }
    }
  }, [open, status?.modelTier, status?.activeModel, status?.telegramNotifyOnComplete]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (accessPin) {
      localStorage.setItem('pb_pin', accessPin);
    } else {
      localStorage.removeItem('pb_pin');
    }

    onSaveSettings({
      geminiApiKey: geminiKey || undefined,
      modelTier,
      activeModel: modelTier === 'pro' ? activeModel : undefined,
      accessPin: accessPin || undefined,
      telegramApiId: tgId || undefined,
      telegramApiHash: tgHash || undefined,
      telegramNotifyOnComplete: telegramNotify,
    });

    setIsSaved(true);
    setTimeout(() => {
      onOpenChange(false);
    }, 1000);
  };

  const requestBrowserNotification = async () => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        const perm = await Notification.requestPermission();
        setNotifPermission(perm);
      } catch (err) {
        console.error('Failed to request notification permission:', err);
      }
    }
  };

  const copyConnectionUrl = () => {
    const url = `http://${status?.localIp || 'localhost'}:${status?.port || 3000}`;
    navigator.clipboard.writeText(url);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto bg-card border-border/80">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
            <span>PocketBridge Settings</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Configure your AI brain, network access, and Telegram integration.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4 py-2">
          {/* Mobile Connection Info Banner */}
          <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-primary flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-primary" />
                Phone Access URL
              </span>
              <button
                type="button"
                onClick={copyConnectionUrl}
                className="text-[11px] flex items-center gap-1 text-primary hover:underline"
              >
                {copiedUrl ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                {copiedUrl ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="font-mono text-xs text-foreground bg-background/80 rounded-md p-2 border border-border/50 break-all select-all">
              http://{status?.localIp || '192.168.1.8'}:{status?.port || 3000}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Or use <code className="text-sky-400">http://{status?.bonjourHost || 'mac.local'}:{status?.port || 3000}</code> on your phone&apos;s Safari/Chrome.
            </p>
          </div>

          {/* Tailscale 24/7 Remote URL Banner */}
          {status?.tailscaleIp && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-400 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  Tailscale 24/7 Remote URL
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(`http://${status.tailscaleIp}:${status.port}`);
                    setCopiedTailscale(true);
                    setTimeout(() => setCopiedTailscale(false), 2000);
                  }}
                  className="text-[11px] flex items-center gap-1 text-emerald-400 hover:underline"
                >
                  {copiedTailscale ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedTailscale ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="font-mono text-xs text-foreground bg-background/80 rounded-md p-2 border border-border/50 break-all select-all">
                http://{status.tailscaleIp}:{status.port}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Encrypted remote access from anywhere in the world on cellular data or remote Wi-Fi.
              </p>
            </div>
          )}

          {/* Gemini API Key */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold flex items-center gap-1.5 text-foreground">
                <Key className="w-3.5 h-3.5 text-primary" />
                Gemini API Key
              </label>
              <a
                href="https://aistudio.google.com/"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-primary flex items-center gap-0.5 hover:underline"
              >
                Get Free Key <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
            <Input
              type="password"
              placeholder={status?.hasGeminiKey ? '•••••••••••••••• (configured)' : 'AIzaSy...'}
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              className="h-9 text-xs font-mono bg-secondary/50 border-border/70"
            />
            <p className="text-[11px] text-muted-foreground">
              Powers autonomous tool calling, code debugging, and web search synthesis.
            </p>
          </div>

          {/* AI Model Tier Selector */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold flex items-center justify-between text-foreground">
              <span className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-primary" />
                AI Model Tier
              </span>
              <Badge variant="outline" className="text-[10px] py-0 px-1.5 font-normal">
                {modelTier === 'pro' ? `${getModelLabel(activeModel)} (AGY)` : 'Gemini 4 Flash API'}
              </Badge>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setModelTier('pro')}
                className={`p-2.5 rounded-xl border text-left text-xs transition-all ${
                  modelTier === 'pro'
                    ? 'border-violet-500 bg-violet-500/10 text-foreground ring-1 ring-violet-500'
                    : 'border-border/60 bg-secondary/40 text-muted-foreground hover:bg-secondary/60'
                }`}
              >
                <span className="font-semibold flex items-center gap-1.5 text-violet-400">
                  <Brain className="w-3.5 h-3.5" />
                  Pro (Default)
                </span>
                <span className="text-[10px] text-muted-foreground block mt-0.5 leading-snug">
                  {getModelLabel(activeModel)} via Antigravity CLI
                </span>
              </button>

              <button
                type="button"
                onClick={() => setModelTier('flash')}
                className={`p-2.5 rounded-xl border text-left text-xs transition-all ${
                  modelTier === 'flash'
                    ? 'border-primary bg-primary/10 text-foreground ring-1 ring-primary'
                    : 'border-border/60 bg-secondary/40 text-muted-foreground hover:bg-secondary/60'
                }`}
              >
                <span className="font-semibold flex items-center gap-1.5 text-primary">
                  <Zap className="w-3.5 h-3.5" />
                  Flash
                </span>
                <span className="text-[10px] text-muted-foreground block mt-0.5 leading-snug">
                  Gemini 4 API with intent tool filtering & fallback
                </span>
              </button>
            </div>
            {modelTier === 'pro' && (
              <div className="pt-1">
                <select
                  value={activeModel}
                  onChange={(e) => setActiveModel(e.target.value)}
                  className="w-full h-9 rounded-md border border-border/70 bg-secondary/50 px-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-violet-500"
                  aria-label="Pro AGY Model"
                >
                  {PRO_AGY_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} — {m.note}
                    </option>
                  ))}
                  {!PRO_AGY_MODELS.some((m) => m.id === activeModel) && (
                    <option value={activeModel}>{activeModel} (Custom)</option>
                  )}
                </select>
              </div>
            )}
          </div>

          {/* Access PIN */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold flex items-center gap-1.5 text-foreground">
              <Lock className="w-3.5 h-3.5 text-amber-400" />
              Local Access PIN (Optional)
            </label>
            <Input
              type="text"
              placeholder="e.g. 1234 (leave blank for open Wi-Fi)"
              value={accessPin}
              onChange={(e) => setAccessPin(e.target.value)}
              className="h-9 text-xs font-mono bg-secondary/50 border-border/70"
            />
            <p className="text-[11px] text-muted-foreground">
              Protects against other devices on the same Wi-Fi sending commands.
            </p>
          </div>

          {/* Telegram Credentials (Optional) */}
          <div className="space-y-2 pt-2 border-t border-border/40">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold flex items-center gap-1.5 text-foreground">
                <Send className="w-3.5 h-3.5 text-violet-400" />
                Telegram Messaging (Optional)
              </label>
              <a
                href="https://my.telegram.org"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-muted-foreground hover:text-foreground flex items-center gap-0.5"
              >
                my.telegram.org <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="text"
                placeholder="API ID"
                value={tgId}
                onChange={(e) => setTgId(e.target.value)}
                className="h-8 text-xs font-mono bg-secondary/50 border-border/70"
              />
              <Input
                type="password"
                placeholder="API Hash"
                value={tgHash}
                onChange={(e) => setTgHash(e.target.value)}
                className="h-8 text-xs font-mono bg-secondary/50 border-border/70"
              />
            </div>
          </div>

          {/* Task Completion Alerts */}
          <div className="space-y-2 pt-2 border-t border-border/40">
            <label className="text-xs font-semibold flex items-center gap-1.5 text-foreground">
              <Bell className="w-3.5 h-3.5 text-sky-400" />
              Task Completion Alerts
            </label>

            {/* Browser Push Notification */}
            <div className="flex items-center justify-between p-2 rounded-xl bg-secondary/30 border border-border/50 text-xs">
              <div>
                <span className="font-medium text-foreground block">Browser Web Push</span>
                <span className="text-[10px] text-muted-foreground block">
                  Alert when phone is locked or browser is in background
                </span>
              </div>
              {notifPermission === 'granted' ? (
                <Badge variant="outline" className="text-[10px] py-0.5 px-2 border-emerald-500/40 text-emerald-400 flex items-center gap-1">
                  <BellRing className="w-3 h-3" />
                  Active
                </Badge>
              ) : notifPermission === 'denied' ? (
                <Badge variant="outline" className="text-[10px] py-0.5 px-2 border-destructive/40 text-destructive flex items-center gap-1">
                  <BellOff className="w-3 h-3" />
                  Blocked
                </Badge>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={requestBrowserNotification}
                  className="h-7 w-7 border-border/70 text-foreground hover:bg-primary/10"
                  title="Enable browser notifications"
                >
                  <Bell className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>

            {/* Telegram Completion Alert */}
            <div className="flex items-center justify-between p-2 rounded-xl bg-secondary/30 border border-border/50 text-xs">
              <div>
                <span className="font-medium text-foreground block">Telegram Saved Messages Alert</span>
                <span className="text-[10px] text-muted-foreground block">
                  Send completion status to your Telegram when builds finish
                </span>
              </div>
              <input
                type="checkbox"
                checked={telegramNotify}
                onChange={(e) => setTelegramNotify(e.target.checked)}
                className="w-4 h-4 rounded border-border accent-primary cursor-pointer shrink-0"
                title="Toggle Telegram completion notifications"
              />
            </div>
          </div>

          <DialogFooter className="pt-2">
            <Button
              type="submit"
              disabled={isSaved}
              className="w-full h-9 text-xs font-medium gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {isSaved ? <Check className="w-4 h-4 text-emerald-400" /> : null}
              {isSaved ? 'Settings Saved!' : 'Save & Apply'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
