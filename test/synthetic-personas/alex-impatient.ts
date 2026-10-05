import type { PersonaDefinition } from './types.js';

export const alexImpatient: PersonaDefinition = {
  id: 'alex-impatient',
  name: 'Alex',
  role: 'Impatient Mobile User',
  archetype: 'Fast-Tapping Commuter',
  patienceLimitMs: 7000,
  viewport: { width: 390, height: 844, isMobile: true },
  systemGoal: 'Get fast answers using 1-word prompts on a mobile connection.',
  turns: [
    {
      turnId: 1,
      description: 'Ultra-terse status prompt',
      action: 'send_message',
      prompt: 'status',
      expectedAspects: ['system', 'uptime', 'brief'],
      evaluate: (response, latencyMs) => {
        const tooLong = response.length > 500;
        const tooSlow = latencyMs > 8000;
        return {
          success: response.length > 10,
          frictionScore: tooSlow ? 7 : tooLong ? 5 : 2,
          notes: tooSlow
            ? 'Latency too high for an impatient mobile user.'
            : tooLong
            ? 'Response was too verbose for a quick status query.'
            : 'Concise and responsive.',
        };
      },
    },
    {
      turnId: 2,
      description: 'Single-word screenshot request',
      action: 'send_message',
      prompt: 'screenshot',
      expectedAspects: ['screenshot', 'capture'],
      evaluate: (response, latencyMs) => {
        const hasCapture = response.includes('/captures/') || response.includes('screenshot');
        return {
          success: hasCapture,
          frictionScore: hasCapture ? 1 : 8,
          notes: hasCapture
            ? 'Captured and rendered desktop screen quickly.'
            : 'Did not understand 1-word screenshot intent.',
        };
      },
    },
    {
      turnId: 3,
      description: 'Terse uptime check',
      action: 'send_message',
      prompt: 'uptime',
      expectedAspects: ['uptime', 'days', 'hours'],
      evaluate: (response, latencyMs) => {
        const hasUptime = /\b(up|days|hours|mins|load)\b/i.test(response);
        return {
          success: hasUptime,
          frictionScore: hasUptime ? 1 : 6,
          notes: hasUptime
            ? 'Fast response reporting system uptime.'
            : 'Did not return machine uptime.',
        };
      },
    },
  ],
};
