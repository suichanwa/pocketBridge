import type { PersonaDefinition } from './types.js';

export const morganPowerDev: PersonaDefinition = {
  id: 'morgan-powerdev',
  name: 'Morgan',
  role: 'Productivity Power Dev',
  archetype: 'Remote Software Engineer',
  patienceLimitMs: 20000,
  viewport: { width: 390, height: 844, isMobile: true },
  systemGoal: 'Inspect code repositories and search docs while away from desk.',
  turns: [
    {
      turnId: 1,
      description: 'Check git status and active working tree state',
      action: 'send_message',
      prompt: 'Check git status in this project and tell me what branch we are on and if the working tree is clean.',
      expectedAspects: ['git', 'branch', 'main', 'status'],
      evaluate: (response, latencyMs) => {
        const hasGitInfo = /\b(branch|main|clean|modified|commit)\b/i.test(response);
        return {
          success: hasGitInfo,
          frictionScore: hasGitInfo ? 1 : 7,
          notes: hasGitInfo
            ? 'Accurately reported repository status and branch.'
            : 'Failed to inspect git repository cleanly.',
        };
      },
    },
    {
      turnId: 2,
      description: 'Perform web search for documentation',
      action: 'send_message',
      prompt: 'Search the web for fastify websocket options and give me a brief 2-bullet summary.',
      expectedAspects: ['fastify', 'websocket', 'summary'],
      evaluate: (response, latencyMs) => {
        const hasSearch = response.toLowerCase().includes('websocket') || response.toLowerCase().includes('fastify');
        return {
          success: hasSearch,
          frictionScore: hasSearch ? 1 : 6,
          notes: hasSearch
            ? 'Retrieved web search results and summarized concisely.'
            : 'Web search tool execution failed or produced empty summary.',
        };
      },
    },
    {
      turnId: 3,
      description: 'Inspect package.json and summarize dependencies',
      action: 'send_message',
      prompt: 'Read package.json and list the top 3 production dependencies and Node version.',
      expectedAspects: ['package.json', 'dependencies', 'node'],
      evaluate: (response, latencyMs) => {
        const hasDependencies = /\b(fastify|dependencies|typescript|react)\b/i.test(response);
        return {
          success: hasDependencies,
          frictionScore: hasDependencies ? 1 : 6,
          notes: hasDependencies
            ? 'Inspected project files and summarized dependencies.'
            : 'Failed to read package.json file.',
        };
      },
    },
  ],
};
