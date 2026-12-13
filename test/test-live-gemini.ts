import assert from 'node:assert/strict';
import dotenv from 'dotenv';
dotenv.config();
import { GoogleGenAI } from '@google/genai';
import { ContextCompactor } from '../src/server/context/compactor.js';
import { createDefaultToolRegistry } from '../src/server/tools/registry.js';
import { FLASH_FALLBACK_MODELS } from '../src/shared/models.js';

async function testLiveGemini() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.log('[SKIP] No GEMINI_API_KEY found in .env - skipping remote test.');
    return;
  }
  console.log('[TEST] Found GEMINI_API_KEY. Initializing Gemini API and ToolRegistry...');
  const ai = new GoogleGenAI({ apiKey });
  const registry = createDefaultToolRegistry();

  const prompt = 'Please check the current git status using execute_command.';
  const conversationContents = [
    { role: 'user', parts: [{ text: prompt }] }
  ];

  const projected = ContextCompactor.project(conversationContents, {
    workspaceDir: process.cwd(),
  });
  const declarations = registry.getDeclarationsForPrompt(prompt);
  console.log(`[TEST] Intent-filtered tools (${declarations.length}/${registry.getDeclarations().length}):`, declarations.map((d) => d.name).join(', '));

  for (const model of FLASH_FALLBACK_MODELS) {
    console.log(`[TEST] Trying Gemini API (${model})...`);
    try {
      const res = await ai.models.generateContent({
        model,
        contents: projected,
        config: {
          tools: [{ functionDeclarations: declarations as any }],
          thinkingConfig: { thinkingBudget: 0 },
        },
      });

      const call = res.candidates?.[0]?.content?.parts?.find((p) => p.functionCall);
      if (call?.functionCall) {
        console.log(`[TEST] Gemini (${model}) returned functionCall: ${call.functionCall.name}`, call.functionCall.args);
        assert(call.functionCall.name === 'execute_command', 'Should request execute_command');
      } else {
        console.log(`[TEST] Gemini (${model}) returned text response:`, res.text?.slice(0, 100));
      }
      console.log('[TEST] Usage metadata:', JSON.stringify(res.usageMetadata));
      console.log(`[PASS] Live Gemini API call (${model}) completed successfully!`);
      return;
    } catch (err: any) {
      console.warn(`[WARN] ${model} returned: ${err?.status || err?.message}`);
      if (err?.status === 429 || err?.status === 404 || err?.status === 503) {
        continue;
      }
      throw err;
    }
  }
}

testLiveGemini().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
