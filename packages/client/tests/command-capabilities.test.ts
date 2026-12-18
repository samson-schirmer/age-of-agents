import { describe, expect, it } from 'vitest';
import {
  createDemoProviderDescriptor,
  createObservationProviderDescriptor,
  type AgentIdentity,
  type ProviderDescriptor,
} from '@agent-citadel/shared';
import {
  categoryForExecution,
  commandActionState,
  describeAgentCapability,
  findAgentForSession,
  planAssignment,
  summarizeSelection,
} from '../src/command/capabilities';

const AGENT: AgentIdentity = {
  agentId: 'agent-demo-0001' as AgentIdentity['agentId'],
  providerId: 'demo-simulator',
  execution: 'simulated',
  observedSessionId: 'sim-agent-0001' as AgentIdentity['observedSessionId'],
  displayName: 'Hero one',
};

const REAL_PROVIDER: ProviderDescriptor = {
  providerId: 'real-provider',
  label: 'Managed provider',
  execution: 'real',
  capabilities: {
    observe: true,
    launch: true,
    assignTask: true,
    cancelTask: false,
    retryTask: true,
    streamEvents: true,
    approvals: true,
    usage: 'measured',
  },
  limitations: ['Simulated test descriptor only.'],
};

describe('contextual capability model', () => {
  it('labels simulated demo agents as demo-only with supported actions', () => {
    const providers = { 'demo-simulator': createDemoProviderDescriptor() };
    const view = describeAgentCapability('sim-agent-0001', { [AGENT.agentId]: AGENT }, providers);
    expect(view.category).toBe('demo-only');
    expect(view.actionState).toEqual({
      'assign-task': 'demo-only',
      'cancel-task': 'demo-only',
      'retry-task': 'demo-only',
    });
    expect(view.providerLabel).toBe('Demo simulator');
  });

  it('labels observation-only agents as observed and marks active commands unsupported', () => {
    const observed: AgentIdentity = {
      agentId: 'agent-obs-0001' as AgentIdentity['agentId'],
      providerId: 'observation/claude',
      execution: 'observed',
      observedSessionId: 'sess-1' as AgentIdentity['observedSessionId'],
    };
    const providers = { 'observation/claude': createObservationProviderDescriptor('claude') };
    const view = describeAgentCapability('sess-1', { [observed.agentId]: observed }, providers);
    expect(view.category).toBe('observed');
    expect(view.actionState).toEqual({
      'assign-task': 'unsupported',
      'cancel-task': 'unsupported',
      'retry-task': 'unsupported',
    });
    expect(view.limitations[0]).toMatch(/Observation only/);
  });

  it('labels real providers as managed and flags individual unsupported actions', () => {
    const real: AgentIdentity = {
      agentId: 'agent-managed-0001' as AgentIdentity['agentId'],
      providerId: 'real-provider',
      execution: 'real',
      observedSessionId: 'sess-real' as AgentIdentity['observedSessionId'],
    };
    const view = describeAgentCapability('sess-real', { [real.agentId]: real }, { 'real-provider': REAL_PROVIDER });
    expect(view.category).toBe('managed');
    expect(view.actionState).toEqual({
      'assign-task': 'managed',
      'cancel-task': 'unsupported',
      'retry-task': 'managed',
    });
    expect(commandActionState('real-provider', { 'real-provider': REAL_PROVIDER }, 'cancel-task')).toBe('unsupported');
    expect(commandActionState('real-provider', { 'real-provider': REAL_PROVIDER }, 'retry-task')).toBe('managed');
  });

  it('labels unknown sessions/providers as unsupported', () => {
    const view = describeAgentCapability('missing', {}, {});
    expect(view.category).toBe('unsupported');
    expect(view.actionState['assign-task']).toBe('unsupported');
    expect(findAgentForSession('missing', {})).toBeUndefined();
    expect(commandActionState(undefined, {}, 'assign-task')).toBe('unsupported');
    expect(categoryForExecution(undefined)).toBe('unsupported');
  });

  it('plans assignable targets and skipped units for the panel and dispatcher', () => {
    const demoProviders = { 'demo-simulator': createDemoProviderDescriptor() };
    const demo = describeAgentCapability('sim-agent-0001', { [AGENT.agentId]: AGENT }, demoProviders);

    const observed: AgentIdentity = {
      agentId: 'agent-obs-0001' as AgentIdentity['agentId'],
      providerId: 'observation/claude',
      execution: 'observed',
      observedSessionId: 'sess-1' as AgentIdentity['observedSessionId'],
    };
    const observedView = describeAgentCapability(
      'sess-1',
      { [observed.agentId]: observed },
      { 'observation/claude': createObservationProviderDescriptor('claude') },
    );

    const real: AgentIdentity = {
      agentId: 'agent-managed-0001' as AgentIdentity['agentId'],
      providerId: 'real-provider',
      execution: 'real',
      observedSessionId: 'sess-real' as AgentIdentity['observedSessionId'],
    };
    const managed = describeAgentCapability(
      'sess-real',
      { [real.agentId]: real },
      { 'real-provider': REAL_PROVIDER },
    );
    const unsupported = describeAgentCapability('missing', {}, {});

    expect(planAssignment([demo])).toEqual({ targets: [demo], skipped: [] });
    expect(planAssignment([observedView])).toEqual({
      targets: [],
      skipped: [{ sessionId: 'sess-1', reason: 'observed' }],
    });
    expect(planAssignment([managed])).toEqual({ targets: [managed], skipped: [] });
    expect(planAssignment([unsupported])).toEqual({
      targets: [],
      skipped: [{ sessionId: 'missing', reason: 'unsupported' }],
    });
    expect(planAssignment([demo, observedView, managed, unsupported])).toEqual({
      targets: [demo, managed],
      skipped: [
        { sessionId: 'sess-1', reason: 'observed' },
        { sessionId: 'missing', reason: 'unsupported' },
      ],
    });

    expect(summarizeSelection([managed])).toEqual({
      categories: ['managed', 'unsupported'],
      plan: { targets: [managed], skipped: [] },
    });
    expect(summarizeSelection([observedView]).categories).toEqual(['observed', 'unsupported']);
    expect(summarizeSelection([demo]).categories).toEqual(['demo-only']);
    expect(summarizeSelection([unsupported])).toEqual({
      categories: ['unsupported'],
      plan: { targets: [], skipped: [{ sessionId: 'missing', reason: 'unsupported' }] },
    });
  });
});
