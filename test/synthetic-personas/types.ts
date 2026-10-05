export interface PersonaEvaluation {
  success: boolean;
  frictionScore: number; // 1 (flawless) to 10 (critical blocker)
  notes: string;
}

export interface PersonaTurn {
  turnId: number;
  description: string;
  action: 'send_message' | 'rapid_burst' | 'open_drawer' | 'close_drawer';
  prompt?: string;
  burstPrompts?: string[];
  expectedAspects?: string[];
  evaluate?: (response: string, latencyMs: number) => PersonaEvaluation;
}

export interface PersonaDefinition {
  id: string;
  name: string;
  role: string;
  archetype: string;
  patienceLimitMs: number;
  viewport: { width: number; height: number; isMobile: boolean };
  systemGoal: string;
  turns: PersonaTurn[];
}

export interface PersonaRunResult {
  personaId: string;
  personaName: string;
  archetype: string;
  totalTurns: number;
  successfulTurns: number;
  averageLatencyMs: number;
  averageFrictionScore: number;
  findings: string[];
  turnDetails: Array<{
    turnId: number;
    prompt: string;
    response: string;
    latencyMs: number;
    frictionScore: number;
    notes: string;
  }>;
}
