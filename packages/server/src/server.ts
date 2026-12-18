import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import { WebSocketServer, WebSocket } from 'ws';
import {
  COMMAND_ERROR_MESSAGE_TYPE,
  COMMAND_EVENT_MESSAGE_TYPE,
  DEMO_PROVIDER_ID,
  WS_PATH,
  asWorldId,
  isCommandId,
  observationProviderId,
  validateClientCommandMessage,
  validateResyncRequest,
  type CommandEventV1,
  type CommandId,
  type GameEvent,
  type HeroSnapshot,
  type PendingQuestion,
  type RunId,
  type TaskSnapshot,
  type WorldId,
  validateQuestionAnswer,
} from '@agent-citadel/shared';
import { World } from './world.js';
import { registerMappingRoutes } from './mapping-routes.js';
import { registerModelRoutes } from './model-routes.js';
import { OpenCodePoller } from './sources/opencode-poller.js';
import { DockerPoller } from './sources/docker-poller.js';
import { CliDockerClient } from './sources/docker-client.js';
import { ArsenalPoller } from './arsenal/arsenal-poller.js';
import type { SourceWatcher } from './watcher.js';
import { PendingRegistry } from './pending-registry.js';
import { registerPermissionPolicyRoutes } from './permission-policy-routes.js';
import { LiveSessionRegistry } from './sdk/sessions.js';
import { registerSessionRoutes } from './session-routes.js';
import { registerFsRoutes } from './fs-routes.js';
import { loadOrCreateToken } from './security/token.js';
import { registerSecurityGuard, verifyWsClient } from './security/guard.js';
import { SimRunner, createFaultDelivery } from './simulator/runner.js';
import { WorldProjector } from './simulator/project.js';
import type { SimConfig } from './simulator/types.js';
import { CommandGateway } from './commands/gateway.js';
import { DemoProviderAdapter, type ProviderScheduler } from './commands/demo-provider.js';
import type { CommandPersistence } from './commands/persistence.js';

export interface StartServerOptions {
  /** HTTP port. Pass 0 so the system picks a free one (useful in tests). */
  port: number;
  host?: string;
  /** Demo mode: synthetic data instead of watching ~/.claude/projects. */
  demo: boolean;
  /** Katalog ze zbudowanym klientem (dist/web). Gdy podany — serwer serwuje SPA. */
  webRoot?: string;
  /** Override permission-policy file path (tests). Defaults to ~/.age-of-agents. */
  policyPath?: string;
  /** Override session-token file path (tests). Defaults to ~/.age-of-agents/session-token. */
  tokenPath?: string;
  /** Demo simulator overrides; defaults are seed 1, 20 agents, standard scenario. */
  sim?: Partial<SimConfig>;
  /** Command-core overrides for tests and future callers; defaults are bounded and in-memory. */
  command?: {
    worldId?: WorldId;
    maxQueueSize?: number;
    maxConcurrency?: number;
    /** Simulated run duration for the demo provider adapter (default 250 ms). */
    runMs?: number | ((task: TaskSnapshot, runId: RunId) => number);
    outcome?: (task: TaskSnapshot, runId: RunId) => 'success' | 'failure';
    scheduler?: ProviderScheduler;
    persistence?: CommandPersistence;
    deltaHistoryLimit?: number;
  };
}

export interface RunningServer {
  url: string;
  port: number;
  token: string;
  close: () => Promise<void>;
}

export async function startServer(opts: StartServerOptions): Promise<RunningServer> {
  const host = opts.host ?? '127.0.0.1';
  const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
  if (!LOOPBACK.has(host) && process.env.AOA_ALLOW_REMOTE !== '1') {
    throw new Error(
      `Refusing to bind to non-loopback host "${host}": the server has no transport ` +
      `encryption and is meant for local use. Set AOA_ALLOW_REMOTE=1 to override.`,
    );
  }
  const app = Fastify({ logger: { level: 'info' } });
  if (!LOOPBACK.has(host)) app.log.warn(`Binding to non-loopback host ${host} (AOA_ALLOW_REMOTE=1)`);
  const token = await loadOrCreateToken(opts.tokenPath);
  let resolvedPort = opts.port;
  registerSecurityGuard(app, { getPort: () => resolvedPort, token });
  const world = new World();
  const pendingRegistry = new PendingRegistry(world);
  world.onEvent((event) => {
    if (event.type === 'hero-removed') pendingRegistry.cancelForSession(event.sessionId);
  });
  let watchers: SourceWatcher[] = [];
  let opencodePoller: OpenCodePoller | undefined;
  let dockerPoller: DockerPoller | undefined;
  let arsenalPoller: ArsenalPoller | undefined;
  let liveSessions: LiveSessionRegistry | undefined;
  let runner: SimRunner | undefined;
  let projector: WorldProjector | undefined;

  const worldId = opts.command?.worldId ?? asWorldId(`world-${randomBytes(6).toString('hex')}`);
  const demoAdapter = opts.demo
    ? new DemoProviderAdapter({
        ...(opts.command?.runMs !== undefined ? { runMs: opts.command.runMs } : {}),
        ...(opts.command?.outcome !== undefined ? { outcome: opts.command.outcome } : {}),
        ...(opts.command?.scheduler !== undefined ? { scheduler: opts.command.scheduler } : {}),
      })
    : undefined;
  const commandGateway = new CommandGateway({
    worldId,
    ...(opts.command?.maxQueueSize !== undefined ? { maxQueueSize: opts.command.maxQueueSize } : {}),
    ...(opts.command?.maxConcurrency !== undefined ? { maxConcurrency: opts.command.maxConcurrency } : {}),
    ...(opts.command?.persistence !== undefined ? { persistence: opts.command.persistence } : {}),
    ...(opts.command?.deltaHistoryLimit !== undefined ? { deltaHistoryLimit: opts.command.deltaHistoryLimit } : {}),
    adapters: demoAdapter ? [demoAdapter] : [],
  });
  const registerHeroAgent = (hero: HeroSnapshot): void => {
    if (opts.demo) {
      commandGateway.registerAgent({
        providerId: DEMO_PROVIDER_ID,
        execution: 'simulated',
        observedSessionId: hero.sessionId,
        displayName: hero.title,
      });
    } else {
      const kind = hero.agent ?? 'claude';
      commandGateway.registerAgent({
        providerId: observationProviderId(kind),
        execution: 'observed',
        observedSessionId: hero.sessionId,
        displayName: hero.title,
      });
    }
  };
  for (const hero of world.snapshot().heroes) registerHeroAgent(hero);
  const offAgentRegistration = world.onEvent((event) => {
    if (event.type === 'hero-spawned' || event.type === 'hero-updated') registerHeroAgent(event.hero);
  });
  const commandSubscribers = new Set<WebSocket>();
  let activeCommandRequester: WebSocket | undefined;
  const sendCommandEvent = (socket: WebSocket, event: CommandEventV1): void => {
    if (socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify({ type: COMMAND_EVENT_MESSAGE_TYPE, event }));
    } catch (err) {
      app.log.warn({ err }, 'command WS send failed — skipping this client');
    }
  };
  const sendCommandError = (socket: WebSocket, errors: string[], commandId?: CommandId): void => {
    if (socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify({ type: COMMAND_ERROR_MESSAGE_TYPE, errors, ...(commandId ? { commandId } : {}) }));
    } catch (err) {
      app.log.warn({ err }, 'command error WS send failed — skipping this client');
    }
  };
  const commandIdOf = (value: unknown): CommandId | undefined => {
    if (typeof value !== 'object' || value === null) return undefined;
    const commandId = (value as { commandId?: unknown }).commandId;
    return isCommandId(commandId) ? commandId : undefined;
  };

  app.get('/command/status', async () => ({
    ...commandGateway.state(),
    execution: opts.demo ? 'simulated' : 'observed',
    telemetry: commandGateway.telemetryCounts(),
  }));

  app.get('/health', async () => ({
    ok: true,
    demo: opts.demo,
    ...(runner ? { simulation: runner.status() } : {}),
  }));

  if (opts.demo) {
    projector = new WorldProjector(world, Date.now());
    const simRunner = new SimRunner(world, projector, {
      seed: 1,
      agents: 20,
      scenario: 'standard',
      ...opts.sim,
    });
    runner = simRunner;
    app.get('/sim/status', async () => simRunner.status());
    // No-op routes so installed hooks do not emit 404s in demo mode.
    app.post('/hooks', async () => ({ ok: true }));
    app.get('/hooks/status', async () => ({ installed: false, demo: true }));
    app.get('/building-stats', async () => ({ updatedAt: new Date().toISOString(), buildings: {} }));
    // Tool->building map: demo does not persist (PUT only validates, GET = default).
    registerMappingRoutes(app, { persist: false });
    registerModelRoutes(app, { persist: false });
    app.post('/hooks/decide', async () => ({}));
    registerPermissionPolicyRoutes(app, { persist: false });
    const { FakeSdkRunner } = await import('./sdk/fake-runner.js');
    liveSessions = new LiveSessionRegistry(new FakeSdkRunner(), (sessionId) => world.emitCustom({ type: 'sdk-session-started', sessionId }));
    registerSessionRoutes(app, { sessions: liveSessions });
    registerFsRoutes(app);
  } else {
    const { SourceWatcher } = await import('./watcher.js');
    const { activeSources } = await import('./sources/index.js');
    const { translateHook, hooksStatus, installHooks, uninstallHooks, DECIDE_TIMEOUT_SEC } = await import('./hooks.js');
    const { getBuildingStats, invalidateBuildingStatsCache } = await import('./building-stats.js');
    const sources = activeSources(process.env.AOA_SOURCES);
    watchers = sources.map((source) => new SourceWatcher(world, source));
    // HTTP hooks are the Claude channel; route them to the Claude watcher.
    const claudeWatcher = watchers.find((w) => w.id === 'claude');
    
    // OpenCode uses SQLite instead of JSONL: start poller.
    const opencodeEnabled = sources.some((source) => source.id === 'opencode');
    opencodePoller = opencodeEnabled ? new OpenCodePoller(world) : undefined;
    // Containerized Claude sessions are controlled by the Claude source filter.
    const dockerEnabled = sources.some((source) => source.id === 'claude');
    dockerPoller = dockerEnabled ? new DockerPoller(world, new CliDockerClient()) : undefined;

    app.get('/building-stats', async () => getBuildingStats());
    // Tool->building map: local server = source of truth (file on user's disk);
    // saving invalidates stats cache so numbers keep up with the new map.
    registerMappingRoutes(app, { persist: true, onSaved: invalidateBuildingStatsCache });
    registerModelRoutes(app, { persist: true });
    const { decideHook } = await import('./hook-decide.js');
    const { loadPermissionPolicy, addPolicyRule } = await import('./permission-policy.js');
    registerPermissionPolicyRoutes(app, { persist: true, policyPath: opts.policyPath });
    const { RealSdkRunner } = await import('./sdk/real-runner.js');
    liveSessions = new LiveSessionRegistry(new RealSdkRunner(pendingRegistry, (DECIDE_TIMEOUT_SEC - 10) * 1000), (sessionId) => world.emitCustom({ type: 'sdk-session-started', sessionId }));
    registerSessionRoutes(app, { sessions: liveSessions });
    registerFsRoutes(app);

    app.post('/hooks/decide', async (request) => {
      const body = (request.body ?? {}) as never;
      // Animate the tool like the regular /hooks channel does.
      const translated = translateHook(body);
      if (translated && claudeWatcher) {
        claudeWatcher.applyExternalFacts(translated.sessionId, translated.projectDir, translated.facts, translated.cwd);
      }
      const policy = await loadPermissionPolicy(opts.policyPath);
      return decideHook(body, {
        policy,
        registry: pendingRegistry,
        timeoutMs: (DECIDE_TIMEOUT_SEC - 10) * 1000,
        onAlwaysRule: async (rule) => { await addPolicyRule(rule, opts.policyPath); },
      });
    });
    app.post('/hooks', async (request, reply) => {
      const translated = translateHook((request.body ?? {}) as never);
      if (translated) {
        if (!claudeWatcher) return reply.code(409).send({ ok: false, error: 'claude source disabled' });
        claudeWatcher.applyExternalFacts(translated.sessionId, translated.projectDir, translated.facts, translated.cwd);
      }
      return { ok: true };
    });
    app.get('/hooks/status', async () => hooksStatus());
    app.post('/hooks/install', async () => {
      await installHooks();
      return { ok: true, installed: true };
    });
    app.post('/hooks/uninstall', async () => {
      await uninstallHooks();
      return { ok: true, installed: false };
    });

    app.addHook('onReady', async () => {
      for (const w of watchers) w.start();
      await opencodePoller?.start();
      // Fire-and-forget: Docker unavailability must not delay server readiness.
      void dockerPoller?.start();
      // `arsenal-updated` event to client (Arsenal panel).
      arsenalPoller = new ArsenalPoller(world);
      arsenalPoller.start();
      app.log.info(`Source watchers active: ${watchers.map((w) => w.id).join(', ')}`);
    });
  }

  // Issued only to allowlisted origins (the guard rejects foreign Origins first).
  app.get('/session-token', async () => ({ token }));

  // Serwowanie zbudowanego klienta — tylko w dystrybucji; w dev robi to Vite.
  if (opts.webRoot) {
    const fastifyStatic = (await import('@fastify/static')).default;
    await app.register(fastifyStatic, { root: opts.webRoot, wildcard: false });
    // SPA fallback: unknown GET route -> index.html (API routes are registered,
    // so they will not land here).
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET') return reply.sendFile('index.html');
      reply.code(404).send({ error: 'not found' });
    });
  }

  await app.listen({ port: opts.port, host });

  const address = app.server.address();
  const actualPort = typeof address === 'object' && address ? address.port : opts.port;
  resolvedPort = actualPort;

  const offCommandBroadcast = commandGateway.onEvent((event) => {
    for (const socket of commandSubscribers) {
      if (socket === activeCommandRequester) continue;
      sendCommandEvent(socket, event);
    }
  });

  const wss = new WebSocketServer({
    server: app.server,
    path: WS_PATH,
    verifyClient: (info) =>
      verifyWsClient({ origin: info.origin, reqUrl: info.req.url }, resolvedPort, token),
  });

  const send = (socket: WebSocket, event: GameEvent): void => {
    if (socket.readyState !== WebSocket.OPEN) return;
    // Client may disappear during broadcast; its failure must not interrupt
    // delivery to the others.
    try {
      socket.send(JSON.stringify(event));
    } catch (err) {
      app.log.warn({ err }, 'WS send failed — skipping this client');
    }
  };

  const snapshotEvent = (): GameEvent => ({
    type: 'snapshot',
    ...world.snapshot(),
    ...(runner ? runner.snapshotMeta() : {}),
  });
  const openQuestions = (): PendingQuestion[] => [
    ...pendingRegistry.open(),
    ...(projector?.openQuestions() ?? []),
  ];
  wss.on('connection', (socket) => {
    send(socket, snapshotEvent());
    for (const q of openQuestions()) send(socket, { type: 'pending-question', question: q });
    socket.on('close', () => {
      commandSubscribers.delete(socket);
    });
    socket.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data)) as { type?: string; payload?: unknown; command?: unknown; sinceRevision?: unknown };
        if (msg.type === 'command-subscribe' || msg.type === 'command-resync') {
          const request = validateResyncRequest(msg);
          if (!request.ok) {
            sendCommandError(socket, request.errors);
          } else {
            commandSubscribers.add(socket);
            // A restarted server is a new world; a revision from the previous
            // world must not be matched against the fresh delta history.
            const sameWorld =
              request.value.worldId === undefined ||
              request.value.worldId === commandGateway.state().worldId;
            const sinceRevision = sameWorld ? request.value.sinceRevision : undefined;
            const reason = request.value.kind === 'subscribe' && sinceRevision === undefined ? 'connect' : 'request';
            sendCommandEvent(socket, commandGateway.resync(sinceRevision, reason));
          }
        } else if (msg.type === 'command') {
          const check = validateClientCommandMessage(msg);
          if (!check.ok) {
            sendCommandError(socket, check.errors, commandIdOf(msg.command));
          } else {
            // Sending a command opts the socket into command broadcasts so later
            // completion events reach it without a separate subscribe message.
            commandSubscribers.add(socket);
            activeCommandRequester = socket;
            let result: ReturnType<CommandGateway['handleCommand']>;
            try {
              result = commandGateway.handleCommand(check.value, { authorized: true, actorId: 'local-owner' });
            } finally {
              activeCommandRequester = undefined;
            }
            if (!result.ok) sendCommandError(socket, result.errors ?? ['invalid command'], check.value.commandId);
            for (const event of result.events) sendCommandEvent(socket, event);
          }
        } else if (msg.type === 'resync') {
          send(socket, snapshotEvent());
          for (const q of openQuestions()) send(socket, { type: 'pending-question', question: q });
        } else if (msg.type === 'answer') {
          const res = validateQuestionAnswer(msg.payload);
          if (!res.ok) return;
          if (pendingRegistry.resolve(res.answer)) return;
          const decision = res.answer.decision;
          const allow =
            decision.type === 'allow' ||
            decision.type === 'approve-plan' ||
            decision.type === 'select' ||
            decision.type === 'text';
          projector?.resolveApproval(res.answer.id, allow ? 'allow' : 'deny');
        }
      } catch {
        /* ignore malformed client messages */
      }
    });
  });
  const broadcast = (event: GameEvent): void => {
    for (const socket of wss.clients) send(socket, event);
  };
  const channel = runner
    ? createFaultDelivery(runner.config.faults, broadcast)
    : { send: broadcast, dispose: () => {} };
  const offEvent = world.onEvent((event) => channel.send(event));
  const disconnectTimers = runner
    ? runner.config.faults.disconnectAtMs.map((ms) =>
        setTimeout(() => {
          for (const socket of wss.clients) socket.close();
        }, ms),
      )
    : [];

  if (runner) runner.start();

  const url = `http://${host === '0.0.0.0' ? 'localhost' : host}:${actualPort}`;
  return {
    url,
    port: actualPort,
    token,
    close: async () => {
      offEvent();
      offCommandBroadcast();
      offAgentRegistration();
      commandSubscribers.clear();
      commandGateway.dispose();
      for (const timer of disconnectTimers) clearTimeout(timer);
      channel.dispose();
      runner?.stop();
      await liveSessions?.stopAll();
      await opencodePoller?.stop();
      dockerPoller?.stop();
      await Promise.all(watchers.map((w) => w.stop()));
      arsenalPoller?.stop();
      await new Promise<void>((resolve, reject) =>
        wss.close((err) => (err ? reject(err) : resolve())),
      );
      await app.close();
    },
  };
}
