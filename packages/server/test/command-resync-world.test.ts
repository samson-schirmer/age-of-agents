import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { WS_PATH, asWorldId } from '@agent-citadel/shared';
import { startServer, type RunningServer } from '../src/server.js';

beforeAll(() => {
  process.env.AOA_SOURCES = 'codex';
});

let server: RunningServer | undefined;
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await server?.close();
  server = undefined;
});

describe('command resync world boundary', () => {
  it('returns a full snapshot when a resync request names another world', async () => {
    const tokenPath = join(mkdtempSync(join(tmpdir(), 'aoa-resync-world-')), 'session-token');
    server = await startServer({ port: 0, demo: false, tokenPath });
    const live = new WebSocket(
      `${server.url.replace('http', 'ws')}${WS_PATH}?token=${encodeURIComponent(server.token)}`,
    );
    sockets.push(live);
    const events: { kind?: string; revision?: number }[] = [];
    live.on('message', (data) => {
      const message = JSON.parse(String(data)) as { type?: string; event?: { kind?: string; revision?: number } };
      if (message.type === 'command-event' && message.event) events.push(message.event);
    });
    await new Promise<void>((resolve, reject) => {
      live.once('open', () => resolve());
      live.once('error', reject);
    });
    const waitFor = async (predicate: () => boolean): Promise<void> => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('Timed out waiting for command resync event');
    };
    live.send(JSON.stringify({ type: 'command-subscribe' }));
    await waitFor(() => events.some((event) => event.kind === 'resync-snapshot'));
    const first = events.find((event) => event.kind === 'resync-snapshot')!;
    const mark = events.length;
    live.send(
      JSON.stringify({
        type: 'command-subscribe',
        sinceRevision: first.revision,
        worldId: asWorldId('world-other'),
      }),
    );
    await waitFor(() => events.slice(mark).some((event) => event.kind?.startsWith('resync-')));
    const responses = events.slice(mark);
    expect(responses[0].kind).toBe('resync-snapshot');
    expect(responses[0].revision).toBe(first.revision);
    expect((responses[0] as { reason?: string }).reason).toBe('history-gap');
    expect(responses.some((event) => event.kind === 'resync-delta')).toBe(false);
  });
});
