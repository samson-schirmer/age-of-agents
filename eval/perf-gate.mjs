#!/usr/bin/env node
// Regression gate for benchmark results. Pure comparison plus a small CLI so
// tests can exercise both the pass and the crafted-regression paths.

/**
 * @param {object} current benchmark result (contains .levels keyed by agent count)
 * @param {object} baseline recorded baseline (same shape)
 * @param {object} gates thresholds loaded from eval/perf-gates.json
 * @returns {{ok: boolean, violations: string[], targets: object[], notes: string[]}}
 */
export function evaluateGates(current, baseline, gates) {
  const violations = [];
  const targets = [];
  const notes = [];
  const tol = gates.tolerances;
  for (const [level, base] of Object.entries(baseline.levels ?? {})) {
    const cur = current.levels?.[level];
    if (!cur) {
      violations.push(`${level}: missing from current benchmark`);
      continue;
    }
    const ratioCheck = (name, curValue, baseValue, maxRatio) => {
      if (!Number.isFinite(curValue) || !Number.isFinite(baseValue)) {
        violations.push(`${level}: ${name} is not a finite number`);
        return;
      }
      if (baseValue > 0 && curValue > baseValue * maxRatio) {
        violations.push(
          `${level}: ${name} ${curValue} exceeds baseline ${baseValue} * ${maxRatio}`,
        );
      }
    };
    if (Number.isFinite(base.fps.avgFps) && cur.fps.avgFps < base.fps.avgFps * tol.minFpsRatio) {
      violations.push(
        `${level}: fps.avgFps ${cur.fps.avgFps} below baseline ${base.fps.avgFps} * ${tol.minFpsRatio}`,
      );
    }
    ratioCheck('fps.p95FrameMs', cur.fps.p95FrameMs, base.fps.p95FrameMs, tol.maxP95FrameRatio);
    ratioCheck('memory.jsHeapUsedMb', cur.memory.jsHeapUsedMb, base.memory.jsHeapUsedMb, tol.maxJsHeapRatio);
    // End-of-run server RSS depends on when V8 compacts (the same 500-agent run
    // lands near 134 MB after compaction or 355 MB before it); peak RSS is the
    // stable high-water mark, with end RSS kept as a fallback for older results.
    ratioCheck(
      'memory.peakServerRssMb',
      cur.memory.peakServerRssMb ?? cur.memory.serverRssMb,
      base.memory.peakServerRssMb ?? base.memory.serverRssMb,
      tol.maxServerRssRatio,
    );
    ratioCheck(
      'memory.browserRssMb',
      cur.memory.browserRssMb,
      base.memory.browserRssMb,
      tol.maxBrowserRssRatio,
    );
    ratioCheck(
      'eventLag.renderP95Ms',
      cur.eventLag.renderLag.p95Ms,
      baseline.levels[level].eventLag.renderLag.p95Ms,
      tol.maxEventLagP95Ratio,
    );
    if (cur.eventLag.renderLag.p95Ms > tol.maxEventLagP95Ms) {
      // A missed absolute target is reported separately; the recorded baseline
      // already reflects headless Chrome, so gating uses the ratio above.
      notes.push(
        `${level}: event lag p95 ${cur.eventLag.renderLag.p95Ms} ms misses the ${tol.maxEventLagP95Ms} ms target`,
      );
    }
    // Backlog floor catches new lag at small populations; above that it is
    // ratio-checked so a recorded baseline that already shows backlog can pass.
    const backlogLimit = Math.max(tol.maxBacklog, base.eventLag.backlogEnd * tol.maxBacklogRatio);
    if (cur.eventLag.backlogEnd > backlogLimit) {
      violations.push(
        `${level}: event backlog ${cur.eventLag.backlogEnd} exceeds limit ${Math.round(backlogLimit * 10) / 10}`,
      );
    }
    const targetFps = level === '20' ? 60 : null;
    if (targetFps !== null) {
      targets.push({
        level,
        target: `>= ${targetFps} FPS`,
        value: cur.fps.avgFps,
        passed: cur.fps.avgFps >= targetFps,
      });
      targets.push({
        level,
        target: 'p95 frame time <= 16.7 ms',
        value: cur.fps.p95FrameMs,
        passed: cur.fps.p95FrameMs <= 16.7,
      });
    }
    targets.push({
      level,
      target: 'event lag p95 <= 150 ms',
      value: cur.eventLag.renderLag.p95Ms,
      passed: cur.eventLag.renderLag.p95Ms <= 150,
    });
  }
  return { ok: violations.length === 0, violations, targets, notes };
}

export function formatGateReport(result) {
  const lines = [];
  lines.push(result.ok ? 'REGRESSION GATE: PASS' : 'REGRESSION GATE: FAIL');
  for (const v of result.violations) lines.push(`  VIOLATION ${v}`);
  for (const t of result.targets) {
    lines.push(`  TARGET ${t.passed ? 'met' : 'MISSED'} [${t.level} agents] ${t.target} (measured ${t.value})`);
  }
  for (const n of result.notes) lines.push(`  NOTE ${n}`);
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const readArg = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const gatesPath = readArg('--gates') ?? `${root}eval/perf-gates.json`;
  const gates = JSON.parse(readFileSync(gatesPath, 'utf8'));
  const baselinePath = readArg('--baseline') ?? `${root}${gates.baseline}`;
  const currentPath = readArg('--current');
  if (!currentPath) {
    console.error('Usage: node eval/perf-gate.mjs --current <results.json> [--baseline <file>] [--gates <file>]');
    process.exitCode = 2;
    return;
  }
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const current = JSON.parse(readFileSync(currentPath, 'utf8'));
  const result = evaluateGates(current, baseline, gates);
  console.log(formatGateReport(result));
  process.exitCode = result.ok ? 0 : 1;
}

const { pathToFileURL } = await import('node:url');
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 2;
  });
}
