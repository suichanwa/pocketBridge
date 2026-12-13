export interface ToolCallRecord {
  id: string;
  name: string;
  args: Record<string, any>;
  result?: any;
  status: 'pending' | 'running' | 'success' | 'failed';
  error?: string;
  startedAt?: number;
  completedAt?: number;
}

export interface UsageTelemetryData {
  fiveHourLimit: {
    usedPercent: number;
    maxCapacity: number;
    usedRequests: number;
    totalLimit: number;
    windowHours: number;
    resetsInMinutes: number;
    resetAt?: string;
    source?: 'agy-live' | 'session-estimate';
    status: 'optimal' | 'moderate' | 'warning' | 'critical';
  };
  weeklyLimit?: {
    usedPercent: number;
    remainingPercent: number;
    resetAt?: string;
    status: 'optimal' | 'moderate' | 'warning' | 'critical';
  };
  aiEngine: {
    tier: 'flash' | 'pro';
    modelName: string;
    isLocalCli: boolean;
    quotaStatus: string;
  };
  session: {
    uptimeStr: string;
    uptimeSec: number;
    totalRequests: number;
  };
  breakdown: {
    agyTasks: number;
    geminiCalls: number;
    screenshots: number;
    shellCommands: number;
    telegramMessages: number;
  };
  tokens?: {
    promptTokens: number;
    outputTokens: number;
    thoughtTokens: number;
    cachedTokens: number;
    totalTokens: number;
  };
  system: {
    ramUsedPercent: number;
    ramFreeGb: string;
    ramTotalGb: string;
    nodeRssMb: string;
    nodeHeapMb: string;
  };
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  status?: 'thinking' | 'streaming' | 'done' | 'error';
  toolCalls?: ToolCallRecord[];
  screenshotUrl?: string;
  mediaUrls?: string[];
  usageData?: UsageTelemetryData;
}

export interface TerminalLog {
  id: string;
  command: string;
  output: string;
  exitCode?: number | null;
  timestamp: number;
  status: 'running' | 'completed' | 'failed';
}

export interface SystemStatus {
  hostname: string;
  localIp: string;
  tailscaleIp?: string;
  bonjourHost: string;
  port: number;
  uptime: number;
  platform: string;
  cpuModel: string;
  memory: {
    totalGb: string;
    freeGb: string;
    usedPercent: number;
  };
  battery?: {
    percent: number;
    isCharging: boolean;
  };
  hasGeminiKey: boolean;
  hasTelegramConfig: boolean;
  pinRequired: boolean;
  modelTier: 'flash' | 'pro';
  activeModel?: string;
  telegramNotifyOnComplete?: boolean;
  tunnelUrl?: string;
  fiveHourLimitPercent?: number;
}

export interface ConfigSettings {
  geminiApiKey?: string;
  modelTier?: 'flash' | 'pro';
  activeModel?: string;
  accessPin?: string;
  telegramApiId?: string;
  telegramApiHash?: string;
  telegramNotifyOnComplete?: boolean;
}

export interface FileItem {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  mtime: number;
  extension?: string;
}

export interface FileTextPreview {
  name: string;
  path: string;
  size: number;
  mtime: number;
  extension?: string;
  isBinary: boolean;
  content: string;
  truncated: boolean;
  linesCount: number;
}

export interface ChatSessionMeta {
  id: string;
  title: string;
  preview?: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  isExternalAgy?: boolean;
  agyConversationId?: string;
}

export interface ChatSession extends ChatSessionMeta {
  messages: ChatMessage[];
  terminalLogs: TerminalLog[];
}

export type ClientMessage =
  | { type: 'chat_send'; text: string; images?: string[]; pin?: string }
  | { type: 'chat_clear'; pin?: string }
  | { type: 'run_quick_action'; action: 'screenshot' | 'camera' | 'git_status' | 'system_info' | 'kill_apps' | 'usage'; pin?: string }
  | { type: 'save_settings'; settings: ConfigSettings; pin?: string }
  | { type: 'verify_pin'; pin: string }
  | { type: 'get_status' }
  | { type: 'get_sessions'; pin?: string }
  | { type: 'switch_session'; sessionId: string; pin?: string }
  | { type: 'new_session'; title?: string; pin?: string }
  | { type: 'delete_session'; sessionId: string; pin?: string }
  | { type: 'resume_agy_session'; conversationId: string; pin?: string }
  | { type: 'ping' };

export type ServerMessage =
  | { type: 'init_state'; messages: ChatMessage[]; terminalLogs: TerminalLog[]; status: SystemStatus; sessions?: ChatSessionMeta[]; agySessions?: ChatSessionMeta[]; activeSessionId?: string }
  | { type: 'chat_message'; message: ChatMessage }
  | { type: 'chat_update'; messageId: string; partial: Partial<ChatMessage> }
  | { type: 'chat_cleared' }
  | { type: 'terminal_log'; log: TerminalLog }
  | { type: 'terminal_log_update'; logId: string; chunk: string; exitCode?: number; status?: 'completed' | 'failed' }
  | { type: 'system_status'; status: SystemStatus }
  | { type: 'auth_result'; success: boolean; message?: string }
  | { type: 'screenshot_ready'; url: string; timestamp: number }
  | { type: 'sessions_list'; sessions: ChatSessionMeta[]; agySessions: ChatSessionMeta[]; activeSessionId: string }
  | { type: 'session_loaded'; session: ChatSession; sessions?: ChatSessionMeta[]; agySessions?: ChatSessionMeta[] }
  | { type: 'error'; message: string }
  | { type: 'pong' };
