import WebSocket from 'ws';
import path from 'node:path';
import fs from 'node:fs/promises';
import { allPersonas, type PersonaDefinition, type PersonaRunResult } from '../test/synthetic-personas/index.js';
import type { ClientMessage, ServerMessage } from '../src/shared/types.js';

const SERVER_URL = process.env.TEST_SERVER_URL || 'ws://127.0.0.1:3000/ws';
const REPORT_DIR = path.resolve(process.cwd(), 'test-output/personas');

interface ActiveTurnTracker {
  resolve: (value: { content: string; toolsUsed: string[]; latencyMs: number }) => void;
  reject: (err: Error) => void;
  startTime: number;
  accumulated: string;
  toolsUsed: string[];
}

class SyntheticSessionRunner {
  private ws: WebSocket | null = null;
  private currentTurn: ActiveTurnTracker | null = null;
  private currentMessageId: string | null = null;

  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(SERVER_URL);

      this.ws.on('open', () => {
        resolve();
      });

      this.ws.on('error', (err) => {
        reject(err);
      });

      this.ws.on('message', (data: Buffer) => {
        try {
          const msg: ServerMessage = JSON.parse(data.toString('utf-8'));
          this.handleServerMessage(msg);
        } catch {
          // ignore malformed ws message
        }
      });
    });
  }

  private handleServerMessage(msg: ServerMessage) {
    if (!this.currentTurn) return;

    if (msg.type === 'chat_message' && msg.message.role === 'assistant') {
      this.currentMessageId = msg.message.id;
      if (msg.message.content) {
        this.currentTurn.accumulated = msg.message.content;
      }
      if (msg.message.status === 'done') {
        const elapsed = Date.now() - this.currentTurn.startTime;
        this.currentTurn.resolve({
          content: msg.message.content || this.currentTurn.accumulated,
          toolsUsed: this.currentTurn.toolsUsed,
          latencyMs: elapsed,
        });
        this.currentTurn = null;
      }
    } else if (msg.type === 'chat_update') {
      if (msg.partial.content) {
        this.currentTurn.accumulated = msg.partial.content;
      }
      if (msg.partial.status === 'done') {
        const elapsed = Date.now() - this.currentTurn.startTime;
        this.currentTurn.resolve({
          content: msg.partial.content || this.currentTurn.accumulated,
          toolsUsed: this.currentTurn.toolsUsed,
          latencyMs: elapsed,
        });
        this.currentTurn = null;
      }
    } else if (msg.type === 'terminal_log') {
      const toolName = msg.log?.command || 'tool';
      if (!this.currentTurn.toolsUsed.includes(toolName)) {
        this.currentTurn.toolsUsed.push(toolName);
      }
    } else if (msg.type === 'error') {
      const elapsed = Date.now() - this.currentTurn.startTime;
      this.currentTurn.resolve({
        content: `Error: ${msg.message}`,
        toolsUsed: [],
        latencyMs: elapsed,
      });
      this.currentTurn = null;
    }
  }

  async sendNewSession(title: string): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket not connected');
    }
    const msg: ClientMessage = { type: 'new_session', title };
    this.ws.send(JSON.stringify(msg));
    await new Promise((r) => setTimeout(r, 600));
  }

  async executeTurn(
    prompt: string,
    timeoutMs = 30000
  ): Promise<{ content: string; toolsUsed: string[]; latencyMs: number }> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket not connected');
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.currentTurn) {
          const elapsed = Date.now() - this.currentTurn.startTime;
          this.currentTurn.resolve({
            content: this.currentTurn.accumulated || 'Timeout: No final response received within patience limit.',
            toolsUsed: this.currentTurn.toolsUsed,
            latencyMs: elapsed,
          });
          this.currentTurn = null;
        }
      }, timeoutMs);

      this.currentTurn = {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
        startTime: Date.now(),
        accumulated: '',
        toolsUsed: [],
      };

      const sendPayload: ClientMessage = {
        type: 'chat_send',
        text: prompt,
      };
      this.ws!.send(JSON.stringify(sendPayload));
    });
  }

  disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

async function runSyntheticPersonas() {
  console.log('[SYNTHETIC TESTER] Initializing Multi-Persona Autonomous Red-Teaming...');
  console.log(`[SYNTHETIC TESTER] Connecting to PocketBridge at ${SERVER_URL}...`);

  await fs.mkdir(REPORT_DIR, { recursive: true });

  const runner = new SyntheticSessionRunner();
  try {
    await runner.connect();
    console.log('[SYNTHETIC TESTER] Connected to PocketBridge WebSocket successfully.\n');
  } catch (err: any) {
    console.error(`[SYNTHETIC TESTER] Failed to connect to ${SERVER_URL}: ${err?.message}`);
    console.error('Make sure PocketBridge is running (launchctl kickstart or npm start).');
    process.exit(1);
  }

  const results: PersonaRunResult[] = [];

  for (const persona of allPersonas) {
    console.log(`================================================================`);
    console.log(`[PERSONA] Launching: ${persona.name} (${persona.role})`);
    console.log(`[ARCHETYPE] ${persona.archetype}`);
    console.log(`[GOAL] ${persona.systemGoal}`);
    console.log(`================================================================`);

    await runner.sendNewSession(`Synthetic Test: ${persona.name}`);

    const turnDetails: PersonaRunResult['turnDetails'] = [];
    const findings: string[] = [];
    let totalLatency = 0;
    let totalFriction = 0;
    let successfulTurns = 0;

    for (const turn of persona.turns) {
      console.log(`\n[Turn ${turn.turnId}] ${turn.description}`);
      console.log(`  Prompt: "${turn.prompt}"`);

      const res = await runner.executeTurn(turn.prompt || '', persona.patienceLimitMs);
      totalLatency += res.latencyMs;

      console.log(`  Latency: ${res.latencyMs}ms | Tools: [${res.toolsUsed.join(', ') || 'none'}]`);
      const previewText = res.content.replace(/\n+/g, ' ').slice(0, 100);
      console.log(`  Response: "${previewText}${res.content.length > 100 ? '...' : ''}"`);

      let evaluation = { success: res.content.length > 0, frictionScore: 1, notes: 'Completed' };
      if (turn.evaluate) {
        evaluation = turn.evaluate(res.content, res.latencyMs);
      }

      totalFriction += evaluation.frictionScore;
      if (evaluation.success) {
        successfulTurns++;
      }

      if (evaluation.frictionScore >= 4) {
        findings.push(`Turn ${turn.turnId} (${evaluation.frictionScore}/10 friction): ${evaluation.notes}`);
      }

      console.log(`  Evaluation: Friction Score ${evaluation.frictionScore}/10 -> ${evaluation.notes}`);

      turnDetails.push({
        turnId: turn.turnId,
        prompt: turn.prompt || '',
        response: res.content,
        latencyMs: res.latencyMs,
        frictionScore: evaluation.frictionScore,
        notes: evaluation.notes,
      });

      // Brief pause between human-like turns
      await new Promise((r) => setTimeout(r, 1000));
    }

    const avgLatency = Math.round(totalLatency / persona.turns.length);
    const avgFriction = Number((totalFriction / persona.turns.length).toFixed(1));

    results.push({
      personaId: persona.id,
      personaName: persona.name,
      archetype: persona.archetype,
      totalTurns: persona.turns.length,
      successfulTurns,
      averageLatencyMs: avgLatency,
      averageFrictionScore: avgFriction,
      findings,
      turnDetails,
    });

    console.log(`\n[SUMMARY ${persona.name}] Avg Latency: ${avgLatency}ms | Avg Friction: ${avgFriction}/10`);
    console.log(`----------------------------------------------------------------\n`);
  }

  runner.disconnect();

  // Generate Scorecard Report
  console.log(`\n================================================================`);
  console.log(`           SYNTHETIC USER PERSONA SCORECARD REPORT               `);
  console.log(`================================================================`);
  console.log(
    `Persona`.padEnd(12) +
      `Archetype`.padEnd(32) +
      `Pass Rate`.padEnd(12) +
      `Avg Latency`.padEnd(14) +
      `Friction (1-10)`
  );
  console.log(`--------------------------------------------------------------------------------`);

  for (const r of results) {
    const passRate = `${r.successfulTurns}/${r.totalTurns}`;
    const latency = `${r.averageLatencyMs}ms`;
    const friction = `${r.averageFrictionScore}/10`;
    console.log(
      r.personaName.padEnd(12) +
        r.archetype.padEnd(32) +
        passRate.padEnd(12) +
        latency.padEnd(14) +
        friction
    );
  }

  console.log(`--------------------------------------------------------------------------------`);

  const allFindings = results.flatMap((r) => r.findings);
  if (allFindings.length > 0) {
    console.log(`\nIdentified UX Friction Items & Bottlenecks:`);
    allFindings.forEach((f, idx) => console.log(`  ${idx + 1}. ${f}`));
  } else {
    console.log(`\nAll personas completed their interaction flows with optimal low friction!`);
  }

  // Save report to disk
  const reportPath = path.join(REPORT_DIR, 'summary-report.json');
  await fs.writeFile(reportPath, JSON.stringify(results, null, 2), 'utf-8');
  console.log(`\nSaved detailed report to ${reportPath}\n`);
}

runSyntheticPersonas().catch((err) => {
  console.error('[FATAL] Persona test runner failed:', err);
  process.exit(1);
});
