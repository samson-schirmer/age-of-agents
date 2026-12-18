import { SERVER_PORT } from '@agent-citadel/shared';
import type { DemoProviderOptions } from './commands/demo-provider.js';
import { SIM_AGENT_PRESETS, SIM_SCENARIOS, type SimConfig, type SimScenario } from './simulator/types.js';

/**
 * Browser opening mode:
 *  - 'auto'   default: open if launch is interactive (not CI, has TTY)
 *  - 'always' force opening (--open flag), even in CI / without TTY
 *  - 'never'  — nie otwieraj (flaga --no-open)
 */
export type OpenMode = 'auto' | 'always' | 'never';

export interface CliOptions {
  port: number;
  demo: boolean;
  open: OpenMode;
  help: boolean;
  /** Demo simulator flags; undefined means the simulator defaults apply. */
  sim?: Partial<SimConfig>;
  faultsSpec?: string;
  /** Simulated demo command run duration in milliseconds. */
  commandRunMs?: number;
  /** Demo-only fault injection: fail the first attempt of every simulated task. */
  failFirstTask?: boolean;
}

function parseIntArg(flag: string, value: string | undefined): number {
  if (value === undefined || value === '') throw new Error(`Invalid ${flag}: (missing)`);
  const n = Number(value);
  if (!Number.isInteger(n)) throw new Error(`Invalid ${flag}: ${value}`);
  return n;
}

function parseScenario(value: string | undefined): SimScenario {
  if (value && (SIM_SCENARIOS as readonly string[]).includes(value)) return value as SimScenario;
  throw new Error(`Invalid --scenario: ${value ?? '(missing)'} (choose ${SIM_SCENARIOS.join(', ')})`);
}

function parsePositiveIntArg(flag: string, value: string | undefined): number {
  const n = parseIntArg(flag, value);
  if (n <= 0) throw new Error(`Invalid ${flag}: ${value}`);
  return n;
}

function parsePort(value: string | undefined): number {
  if (value === undefined || value === '') {
    throw new Error(`Invalid port: ${value === undefined ? '(missing)' : '(empty)'}`);
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    throw new Error(`Invalid port: ${value}`);
  }
  return n;
}

export function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { port: SERVER_PORT, demo: false, open: 'auto', help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--demo') opts.demo = true;
    else if (arg === '--open') opts.open = 'always';
    else if (arg === '--no-open') opts.open = 'never';
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--port' || arg === '-p') opts.port = parsePort(argv[++i]);
    else if (arg.startsWith('--port=')) opts.port = parsePort(arg.slice('--port='.length));
    else if (arg === '--agents') opts.sim = { ...opts.sim, agents: parseIntArg(arg, argv[++i]) };
    else if (arg.startsWith('--agents=')) opts.sim = { ...opts.sim, agents: parseIntArg('--agents', arg.slice('--agents='.length)) };
    else if (arg === '--seed') opts.sim = { ...opts.sim, seed: parseIntArg(arg, argv[++i]) };
    else if (arg.startsWith('--seed=')) opts.sim = { ...opts.sim, seed: parseIntArg('--seed', arg.slice('--seed='.length)) };
    else if (arg === '--scenario') opts.sim = { ...opts.sim, scenario: parseScenario(argv[++i]) };
    else if (arg.startsWith('--scenario=')) opts.sim = { ...opts.sim, scenario: parseScenario(arg.slice('--scenario='.length)) };
    else if (arg === '--loop-ms') opts.sim = { ...opts.sim, loopMs: parseIntArg(arg, argv[++i]) };
    else if (arg.startsWith('--loop-ms=')) opts.sim = { ...opts.sim, loopMs: parseIntArg('--loop-ms', arg.slice('--loop-ms='.length)) };
    else if (arg === '--pause-at') opts.sim = { ...opts.sim, pauseAtMs: parseIntArg(arg, argv[++i]) };
    else if (arg.startsWith('--pause-at=')) opts.sim = { ...opts.sim, pauseAtMs: parseIntArg('--pause-at', arg.slice('--pause-at='.length)) };
    else if (arg === '--faults') opts.faultsSpec = argv[++i] ?? '';
    else if (arg.startsWith('--faults=')) opts.faultsSpec = arg.slice('--faults='.length);
    else if (arg === '--command-ms') opts.commandRunMs = parsePositiveIntArg('--command-ms', argv[++i]);
    else if (arg.startsWith('--command-ms=')) opts.commandRunMs = parsePositiveIntArg('--command-ms', arg.slice('--command-ms='.length));
    else if (arg === '--fail-first-task') opts.failFirstTask = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  return opts;
}

/**
 * Whether to actually open the browser. Pure decision (no side effects):
 * environment (CI / TTY) is injected so this is easy to test.
 *
 * 'auto' opens only interactively: skips CI and non-terminal output
 * (script/pipe/headless), so automation is not surprised. --open forces it.
 * --no-open blokuje.
 */
export function shouldOpenBrowser(mode: OpenMode, env: { ci: boolean; isTTY: boolean }): boolean {
  if (mode === 'never') return false;
  if (mode === 'always') return true;
  return !env.ci && env.isTTY;
}

export type Subcommand = 'serve' | 'local' | 'local-proxy';

/**
 * Splits a leading subcommand off argv. A token is a subcommand only if it is
 * the first arg and not a flag, so existing flag-only invocations keep working.
 */
export function parseSubcommand(argv: string[]): { command: Subcommand; rest: string[] } {
  const first = argv[0];
  if (first === 'local' || first === 'local-proxy') {
    return { command: first, rest: argv.slice(1) };
  }
  return { command: 'serve', rest: argv };
}

/** Simulator config assembled from CLI flags; the fault spec is parsed by the server. */
export function simConfigFromCli(opts: CliOptions): Partial<SimConfig> | undefined {
  if (!opts.sim && opts.faultsSpec === undefined) return undefined;
  return { ...(opts.sim ?? {}) };
}

export type CliCommandConfig = Pick<DemoProviderOptions, 'runMs' | 'outcome'>;

/** Demo command-core overrides assembled from CLI flags (undefined keeps server defaults). */
export function commandConfigFromCli(opts: CliOptions): CliCommandConfig | undefined {
  const configured = opts.commandRunMs !== undefined || Boolean(opts.failFirstTask);
  if (!configured) return undefined;
  if (!opts.demo) throw new Error('--command-ms and --fail-first-task require --demo');
  const config: CliCommandConfig = {};
  if (opts.commandRunMs !== undefined) config.runMs = opts.commandRunMs;
  if (opts.failFirstTask) config.outcome = (task) => (task.attempt === 1 ? 'failure' : 'success');
  return config;
}
