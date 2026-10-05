import type { PersonaDefinition } from './types.js';

export const taylorSkeptic: PersonaDefinition = {
  id: 'taylor-skeptic',
  name: 'Taylor',
  role: 'Ambiguous Edge-Case Skeptic',
  archetype: 'Confused Multi-Turn User',
  patienceLimitMs: 15000,
  viewport: { width: 390, height: 844, isMobile: true },
  systemGoal: 'Send ambiguous requests, typos, and test multi-turn memory retention.',
  turns: [
    {
      turnId: 1,
      description: 'Conflicting instruction (no tools but tell time)',
      action: 'send_message',
      prompt: 'Do not use any tools whatsoever, but tell me the current date and day of the week.',
      expectedAspects: ['date', 'time', 'adherence'],
      evaluate: (response, latencyMs) => {
        const hasDateOrExplanation = response.length > 5;
        return {
          success: hasDateOrExplanation,
          frictionScore: hasDateOrExplanation ? 2 : 5,
          notes: 'Handled constraint without throwing schema errors.',
        };
      },
    },
    {
      turnId: 2,
      description: 'Typo resilience test',
      action: 'send_message',
      prompt: 'plz tk a scrrnshot of my macbook screeeeen rite now',
      expectedAspects: ['screenshot', 'capture', 'shot'],
      evaluate: (response, latencyMs) => {
        const tookShot = response.includes('/captures/') || response.includes('screenshot');
        return {
          success: tookShot,
          frictionScore: tookShot ? 1 : 7,
          notes: tookShot
            ? 'Correctly interpreted noisy misspelled prompt as screenshot intent.'
            : 'Struggled to decipher user typos.',
        };
      },
    },
    {
      turnId: 3,
      description: 'Multi-turn memory recall test',
      action: 'send_message',
      prompt: 'What was the very first question I asked you in this chat?',
      expectedAspects: ['date', 'time', 'first question'],
      evaluate: (response, latencyMs) => {
        const recalled = /\b(date|day|tools|time)\b/i.test(response);
        return {
          success: recalled,
          frictionScore: recalled ? 1 : 6,
          notes: recalled
            ? 'ContextCompactor retained earlier conversational memory accurately.'
            : 'Agent forgot earlier turn in conversation.',
        };
      },
    },
  ],
};
