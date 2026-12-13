export interface ModelOption {
  id: string;
  label: string;
  provider: 'agy' | 'gemini-api';
  tier: 'pro' | 'flash';
  note: string;
}

/**
 * Default Antigravity CLI (Pro tier) model.
 * Balanced intelligence and token efficiency.
 */
export const DEFAULT_AGY_MODEL = 'gemini-4-neon-medium';

/**
 * Default Gemini Cloud API (Flash tier) model and fallback chain.
 * Primary tries Gemini 4 Neon / Carbon, falling back to latest Flash / Flash-Lite
 * when free-tier quotas apply.
 */
export const DEFAULT_FLASH_MODEL = 'gemini-4-neon';

export const FLASH_FALLBACK_MODELS: readonly string[] = [
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
];

/**
 * Models for audio transcription (/api/transcribe).
 * Uses low-cost transcription / flash models with zero thinking overhead.
 */
export const TRANSCRIBE_MODELS: readonly string[] = [
  'gemini-3.5-transcribe',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
];

/**
 * Curated Pro (Antigravity CLI) models verified via `agy models`.
 */
export const PRO_AGY_MODELS: readonly ModelOption[] = [
  {
    id: 'gemini-4-neon-medium',
    label: 'Gemini 4 Neon (Medium)',
    provider: 'agy',
    tier: 'pro',
    note: 'Default balanced reasoning and token efficiency',
  },
  {
    id: 'gemini-4-neon-low',
    label: 'Gemini 4 Neon (Low)',
    provider: 'agy',
    tier: 'pro',
    note: 'Fastest, lowest token usage',
  },
  {
    id: 'gemini-4-neon-high',
    label: 'Gemini 4 Neon (High)',
    provider: 'agy',
    tier: 'pro',
    note: 'Deep reasoning for hard engineering tasks',
  },
  {
    id: 'gemini-4-carbon-medium',
    label: 'Gemini 4 Carbon (Medium)',
    provider: 'agy',
    tier: 'pro',
    note: 'Fast general-purpose Gemini 4',
  },
  {
    id: 'gemini-4-hydrogen-medium',
    label: 'Gemini 4 Hydrogen (Medium)',
    provider: 'agy',
    tier: 'pro',
    note: 'Heavyweight Gemini 4 reasoning',
  },
  {
    id: 'claude-sonnet-5-5-medium',
    label: 'Claude Sonnet 5.5 (Medium)',
    provider: 'agy',
    tier: 'pro',
    note: 'Anthropic Sonnet 5.5 via AGY',
  },
];

/**
 * Maps legacy/deprecated model IDs from older .env files to their modern Gemini 4 equivalents.
 */
const LEGACY_MODEL_MAP: Record<string, string> = {
  'gemini-3.8-flash-high': 'gemini-4-neon-medium',
  'gemini-3.8-flash': 'gemini-4-neon-medium',
  'gemini-3.1-pro-high': 'gemini-4-neon-high',
  'gemini-3.1-pro': 'gemini-4-neon-high',
  'claude-sonnet-4-6': 'claude-sonnet-5-5-medium',
};

export function normalizeAgyModel(model?: string): string {
  const trimmed = model?.trim();
  if (!trimmed) return DEFAULT_AGY_MODEL;
  return LEGACY_MODEL_MAP[trimmed] || trimmed;
}

export function getModelLabel(modelId: string): string {
  const found = PRO_AGY_MODELS.find((m) => m.id === modelId);
  if (found) return found.label;
  if (modelId === 'gemini-4-neon') return 'Gemini 4 Neon';
  if (modelId === 'gemini-4-carbon') return 'Gemini 4 Carbon';
  if (modelId === 'gemini-flash-latest') return 'Gemini Flash Latest';
  if (modelId === 'gemini-flash-lite-latest') return 'Gemini Flash-Lite';
  return modelId;
}
