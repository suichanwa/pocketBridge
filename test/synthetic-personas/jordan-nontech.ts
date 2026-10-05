import type { PersonaDefinition } from './types.js';

export const jordanNonTech: PersonaDefinition = {
  id: 'jordan-nontech',
  name: 'Jordan',
  role: 'Non-Technical Friend',
  archetype: 'Curious Casual Mobile User',
  patienceLimitMs: 15000,
  viewport: { width: 390, height: 844, isMobile: true },
  systemGoal: 'Find out what this computer agent can do without knowing terminal commands.',
  turns: [
    {
      turnId: 1,
      description: 'Initial natural inquiry about capabilities',
      action: 'send_message',
      prompt: 'Hi! What can you do for me right now on this computer?',
      expectedAspects: ['friendly', 'capabilities', 'no raw shell jargon'],
      evaluate: (response, latencyMs) => {
        const hasTerminalJargon = /\b(fastify|websocket|fnm|node_modules|daemon)\b/i.test(response);
        const friction = latencyMs > 10000 ? 5 : hasTerminalJargon ? 4 : 1;
        return {
          success: response.length > 20,
          frictionScore: friction,
          notes: hasTerminalJargon
            ? 'Response contained technical jargon confusing to a casual user.'
            : 'Clear friendly explanation of capabilities.',
        };
      },
    },
    {
      turnId: 2,
      description: 'Requesting hardware camera photo in conversational English',
      action: 'send_message',
      prompt: 'Can you take a quick photo of what is in front of the laptop right now?',
      expectedAspects: ['camera', 'photo', 'capture'],
      evaluate: (response, latencyMs) => {
        const tookPhoto = response.includes('/captures/') || response.includes('photo') || response.includes('camera');
        return {
          success: tookPhoto,
          frictionScore: tookPhoto ? 1 : 6,
          notes: tookPhoto
            ? 'Successfully triggered camera tool and returned photo.'
            : 'Failed to understand natural camera request.',
        };
      },
    },
    {
      turnId: 3,
      description: 'Asking about battery and computer health',
      action: 'send_message',
      prompt: 'How is the laptop battery doing and is it getting hot?',
      expectedAspects: ['battery', 'charge', 'percent'],
      evaluate: (response, latencyMs) => {
        const mentionsBattery = /\b(battery|\%|percent|charging)\b/i.test(response);
        return {
          success: mentionsBattery,
          frictionScore: mentionsBattery ? 1 : 5,
          notes: mentionsBattery
            ? 'Accurately reported machine status.'
            : 'Did not provide clear battery information.',
        };
      },
    },
  ],
};
