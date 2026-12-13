import { PocketAgent } from '../src/server/agent.js';
import { extractUsageData } from '../src/client/components/UsageCard.js';

async function testUsageMetric() {
  console.log('Testing PocketBridge 5-Hour Limit & Usage Metric...\n');

  const agent = new PocketAgent();

  // 1. Test 5-hour limit baseline before live fetch (must start at 0%, NOT hardcoded 80%)
  const defaultUsage = agent.getFiveHourUsage();
  console.log('1. Default 5-Hour Usage (no fake baseline):', defaultUsage);
  if (defaultUsage.usedPercent !== 0) {
    throw new Error(`Expected initial session usedPercent to be 0, got ${defaultUsage.usedPercent}`);
  }
  if (defaultUsage.windowHours !== 5) {
    throw new Error(`Expected windowHours to be 5, got ${defaultUsage.windowHours}`);
  }
  if (defaultUsage.status !== 'optimal') {
    throw new Error(`Expected status to be 'optimal' at 0%, got ${defaultUsage.status}`);
  }
  console.log('Pass: Initial 5-hour limit is 0% (no fake 80% floor).\n');

  // 2. Test overrides and statuses
  const criticalUsage = agent.getFiveHourUsage(95);
  if (criticalUsage.usedPercent !== 95 || criticalUsage.status !== 'critical') {
    throw new Error(`Expected 95% critical, got ${JSON.stringify(criticalUsage)}`);
  }

  const optimalUsage = agent.getFiveHourUsage(25);
  if (optimalUsage.usedPercent !== 25 || optimalUsage.status !== 'optimal') {
    throw new Error(`Expected 25% optimal, got ${JSON.stringify(optimalUsage)}`);
  }
  console.log('Pass: Dynamic limit thresholds work correctly.\n');

  // 3. Test full telemetry object (fetches live AGY quota)
  const telemetry = await agent.getTelemetryData();
  console.log('3. Full Telemetry Snapshot:', {
    fiveHourLimit: telemetry.fiveHourLimit,
    weeklyLimit: telemetry.weeklyLimit,
    aiEngine: telemetry.aiEngine,
    session: telemetry.session,
    breakdown: telemetry.breakdown,
    system: telemetry.system,
  });

  if (!telemetry.system.ramUsedPercent || !telemetry.system.nodeRssMb) {
    throw new Error('Telemetry is missing system memory metrics');
  }
  console.log('Pass: Full telemetry populated.\n');

  // 4. Test formatUsageMarkdown
  const formatted = agent.formatUsageMarkdown(telemetry);
  console.log('4. Markdown Output:\n---\n' + formatted + '\n---');

  if (!formatted.includes(`${telemetry.fiveHourLimit.usedPercent}% 5-hour limit used out of 100%`)) {
    throw new Error('Markdown missing live 5-hour limit percentage');
  }

  // Strictly ZERO EMOJIS check
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  if (emojiRegex.test(formatted)) {
    throw new Error('Violation of zero-emoji rule in usage markdown!');
  }
  console.log('Pass: Zero emojis in markdown output verified.\n');

  // 5. Test JSON embedding extraction
  const extracted = extractUsageData(formatted);
  if (!extracted || extracted.fiveHourLimit.usedPercent !== telemetry.fiveHourLimit.usedPercent) {
    throw new Error('Failed to extract embedded usage data from markdown');
  }
  console.log('Pass: Client extractor successfully parsed embedded telemetry.\n');

  // 6. Test /usage command handler
  let capturedMessage: any = null;
  const assistantId = 'msg-test-usage';

  await agent.handleUserMessage(
    '/usage',
    [],
    assistantId,
    {
      onUpdateMessage: (_id, partial) => {
        capturedMessage = partial;
      },
      onTerminalLog: () => {},
      onTerminalChunk: () => {},
      onScreenshotReady: () => {},
    }
  );

  if (!capturedMessage || !capturedMessage.usageData) {
    throw new Error('Expected /usage command to attach usageData');
  }
  if (capturedMessage.usageData.fiveHourLimit.usedPercent !== telemetry.fiveHourLimit.usedPercent) {
    throw new Error(`Expected attached 5h limit to match live quota (${telemetry.fiveHourLimit.usedPercent}%), got ${capturedMessage.usageData.fiveHourLimit.usedPercent}%`);
  }

  console.log('Pass: /usage command handler executed successfully with usageData attached.\n');
  console.log('All 5-Hour Usage Metric tests passed successfully!');
}

testUsageMetric().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
