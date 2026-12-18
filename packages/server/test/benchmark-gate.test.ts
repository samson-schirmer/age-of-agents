import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const GATE = join(ROOT, 'eval/perf-gate.mjs');
const GATES = join(ROOT, 'eval/perf-gates.json');

function level(overrides: Record<string, unknown> = {}) {
  return {
    fps: { avgFps: 12, p95FrameMs: 90, p99FrameMs: 120, frames: 80 },
    memory: { jsHeapUsedMb: 30, serverRssMb: 120, peakServerRssMb: 340, browserRssMb: 400 },
    eventLag: {
      renderLag: { p50Ms: 20, p95Ms: 60, p99Ms: 90, maxMs: 120, samples: 100 },
      applyLag: { p50Ms: 5, p95Ms: 12, p99Ms: 20, maxMs: 30, samples: 100 },
      backlogEnd: 0,
    },
    ...overrides,
  };
}

function baseline() {
  return { schema: 1, levels: { '20': level(), '100': level(), '500': level() } };
}

function runGate(current: unknown, base: unknown = baseline()): { status: number | null; stdout: string } {
  const dir = mkdtempSync(join(tmpdir(), 'aoa-gate-'));
  try {
    const baselinePath = join(dir, 'baseline.json');
    const currentPath = join(dir, 'current.json');
    writeFileSync(baselinePath, JSON.stringify(base));
    writeFileSync(currentPath, JSON.stringify(current));
    const result = spawnSync(process.execPath, [GATE, '--current', currentPath, '--baseline', baselinePath, '--gates', GATES], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    if (result.error) throw result.error;
    return { status: result.status, stdout: result.stdout };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('performance regression gate', () => {
  it('passes a run that matches the recorded baseline', () => {
    const out = runGate(baseline());
    expect(out.status).toBe(0);
    expect(out.stdout).toContain('REGRESSION GATE: PASS');
  });

  it('fails on a crafted FPS regression against the baseline', () => {
    const regressed = baseline();
    const twenty = regressed.levels['20'];
    twenty.fps.avgFps = 8; // baseline 12 * 0.75 = 9 minimum
    const out = runGate(regressed);
    expect(out.status).toBe(1);
    expect(out.stdout).toContain('VIOLATION 20: fps.avgFps 8 below baseline 12');
  });

  it('compares peak server RSS so end-of-run GC compaction does not fail a matching run', () => {
    const base = baseline();
    base.levels['500'].memory = { jsHeapUsedMb: 30, serverRssMb: 134, peakServerRssMb: 353, browserRssMb: 400 };
    const current = baseline();
    current.levels['500'].memory = { jsHeapUsedMb: 30, serverRssMb: 355, peakServerRssMb: 355, browserRssMb: 400 };
    const out = runGate(current, base);
    expect(out.status).toBe(0);
    expect(out.stdout).toContain('REGRESSION GATE: PASS');
  });

  it('fails on a peak server RSS regression even when end RSS is low', () => {
    const base = baseline();
    base.levels['500'].memory = { jsHeapUsedMb: 30, serverRssMb: 134, peakServerRssMb: 353, browserRssMb: 400 };
    const regressed = baseline();
    regressed.levels['500'].memory = { jsHeapUsedMb: 30, serverRssMb: 134, peakServerRssMb: 500, browserRssMb: 400 };
    const out = runGate(regressed, base);
    expect(out.status).toBe(1);
    expect(out.stdout).toContain('memory.peakServerRssMb 500 exceeds baseline 353');
  });

  it('fails on memory, frame-time, lag-ratio and backlog regressions', () => {
    const regressed = baseline();
    const hundred = regressed.levels['100'];
    hundred.fps.p95FrameMs = 130;
    hundred.memory.browserRssMb = 700;
    hundred.eventLag.renderLag.p95Ms = 130;
    hundred.eventLag.backlogEnd = 9;
    const out = runGate(regressed);
    expect(out.status).toBe(1);
    expect(out.stdout).toContain('fps.p95FrameMs');
    expect(out.stdout).toContain('browserRssMb');
    expect(out.stdout).toContain('renderP95Ms');
    expect(out.stdout).toContain('event backlog 9 exceeds limit 5');
  });

  it('reports an absolute missed target separately from regression status', () => {
    const current = baseline();
    // Both baseline and current are above the 150 ms target; ratio stays acceptable.
    current.levels['20'].eventLag.renderLag.p95Ms = 160;
    const dir = mkdtempSync(join(tmpdir(), 'aoa-gate-'));
    try {
      const base = baseline();
      base.levels['20'].eventLag.renderLag.p95Ms = 160;
      const baselinePath = join(dir, 'baseline.json');
      const currentPath = join(dir, 'current.json');
      writeFileSync(baselinePath, JSON.stringify(base));
      writeFileSync(currentPath, JSON.stringify(current));
      const result = spawnSync(
        process.execPath,
        [GATE, '--current', currentPath, '--baseline', baselinePath, '--gates', GATES],
        { cwd: ROOT, encoding: 'utf8' },
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('REGRESSION GATE: PASS');
      expect(result.stdout).toContain('TARGET MISSED [20 agents] event lag p95 <= 150 ms');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when a baseline level is missing from the current run', () => {
    const current = { schema: 1, levels: { '20': level() } };
    const out = runGate(current);
    expect(out.status).toBe(1);
    expect(out.stdout).toContain('missing from current benchmark');
  });
});
