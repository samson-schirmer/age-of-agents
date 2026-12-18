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
  summarizeCapabilities,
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

  it('summarizes panel badges, assignable agents and unsupported-action fallback', () => {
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

    const demoSummary = summarizeCapabilities([demo]);
    expect(demoSummary.categories).toEqual(['demo-only']);
    expect(demoSummary.assignable).toEqual([demo]);
    expect(demoSummary).toMatchObject({
      hasSimulated: true,
      hasObserved: false,
      hasManaged: false,
      showUnsupported: false,
    });

    const observedSummary = summarizeCapabilities([observedView]);
    expect(observedSummary.categories).toEqual(['observed']);
    expect(observedSummary.assignable).toEqual([]);
    expect(observedSummary).toMatchObject({ hasObserved: true, showUnsupported: true });

    const managedSummary = summarizeCapabilities([managed]);
    expect(managedSummary.assignable).toEqual([managed]);
    expect(managedSummary).toMatchObject({ hasManaged: true, showUnsupported: true });

    const unsupported = describeAgentCapability('missing', {}, {});
    expect(summarizeCapabilities([unsupported])).toMatchObject({
      categories: ['unsupported'],
      assignable: [],
      showUnsupported: false,
    });
  });
});
