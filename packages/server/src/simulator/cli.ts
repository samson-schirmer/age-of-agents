import { readFileSync, writeFileSync } from 'node:fs';
import { generateTrace } from './engine.js';
import { mergeDeliveryCoverage, missingCases, traceFromScript, validateTrace } from './trace.js';
import { applyDeliveryFaults } from './faults.js';
import {
  normalizeFaults,
  parseFaultSpec,
  type ScriptedScenario,
  type SimScenario,
  type SimTrace,
} from './types.js';

/**
 * Deterministic simulator CLI: print/replay a trace digest, record a trace to
 * disk, replay a recorded trace or script, and report the 15-case coverage
 * matrix with delivery faults applied.
 */
function main(): void {
  const args = process.argv.slice(2);
  const value = (flag: string): string | undefined => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      'Usage: tsx packages/server/src/simulator/cli.ts [--agents n] [--seed n] [--scenario s]\n' +
        '       [--faults spec] [--script file] [--trace file] [--out file] [--json]',
    );
    return;
  }
  const scriptPath = value('--script');
  const tracePath = value('--trace');
  const outPath = value('--out');
  const faultsSpec = value('--faults');
  // Validate --faults once through the shared normalizer; malformed specs fail
  // here just as they do in the server path, and the same values feed engine
  // trace generation and the delivery plan below.
  const faults = normalizeFaults(parseFaultSpec(faultsSpec));

  let trace: SimTrace;
  if (tracePath) {
    const parsed: unknown = JSON.parse(readFileSync(tracePath, 'utf8'));
    const validation = validateTrace(parsed);
    if (!validation.ok) throw new Error(`Invalid trace: ${validation.errors.join('; ')}`);
    trace = parsed as SimTrace;
  } else if (scriptPath) {
    const script = JSON.parse(readFileSync(scriptPath, 'utf8')) as ScriptedScenario;
    trace = traceFromScript(script);
  } else {
    trace = generateTrace({
      seed: Number(value('--seed') ?? 7),
      agents: Number(value('--agents') ?? 5),
      scenario: (value('--scenario') ?? 'standard') as SimScenario,
      ...(value('--loop-ms') !== undefined ? { loopMs: Number(value('--loop-ms')) } : {}),
      faults,
    });
  }
  const coverage = mergeDeliveryCoverage(
    trace.summary.cases,
    applyDeliveryFaults(trace, faults).counts,
  );
  const report = {
    digest: trace.digest,
    scenario: trace.scenario,
    seed: trace.seed,
    agents: trace.agents,
    iteration: trace.iteration,
    events: trace.events.length,
    summary: trace.summary,
    faults: faultsSpec ?? null,
    coverage,
    missingCases: missingCases(coverage),
  };
  if (outPath) writeFileSync(outPath, `${JSON.stringify(trace, null, 2)}\n`);
  if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`digest ${report.digest}`);
    console.log(
      `scenario ${report.scenario} seed ${report.seed} agents ${report.agents} iteration ${report.iteration} events ${report.events}`,
    );
    console.log(`missing cases: ${report.missingCases.length === 0 ? 'none' : report.missingCases.join(', ')}`);
    if (outPath) console.log(`trace written to ${outPath}`);
  }
}

main();
