import { describe, expect, it } from 'vitest';
import { AGENT_CAPABILITY_CATALOG_V1 } from './agentCapabilityCatalog';
import {
  AGENT_CAPABILITY_REGISTRY_V2,
  agentCapabilityRegistryParityV2,
  projectAgentCapabilityRegistryForProviderV2,
  searchAgentCapabilityRegistryV2,
} from './agentCapabilityRegistry';

describe('Agent capability registry V2', () => {
  it('projects every current catalog entry exactly once and keeps its discovery data frozen', () => {
    const parity = agentCapabilityRegistryParityV2();
    expect(parity).toEqual({ missingCurrentIds: [], duplicateIds: [], invalidFutureIds: [], invalidReadyIds: [], localOnlyProviderIds: [], futureProviderIds: [] });
    for (const item of AGENT_CAPABILITY_CATALOG_V1) expect(AGENT_CAPABILITY_REGISTRY_V2.filter((record) => record.id === item.id)).toHaveLength(1);
    expect(Object.isFrozen(AGENT_CAPABILITY_REGISTRY_V2)).toBe(true);
    expect(Object.isFrozen(AGENT_CAPABILITY_REGISTRY_V2[0]!)).toBe(true);
  });

  it('distinguishes mounted local review from a still-unaccepted segmentation candidate', () => {
    const future = AGENT_CAPABILITY_REGISTRY_V2.filter((record) => record.id.startsWith('next.'));
    expect(future.map((record) => record.id)).toEqual(expect.arrayContaining([
      'next.local-segmentation-masks', 'next.parameter-candidate-sheets', 'next.bounded-export-grant', 'next.place-linked-document', 'next.procedure-skill-library', 'next.durable-agent-runs', 'next.planner-outcome-memory', 'next.conversation-workspace', 'next.session-trust-dial', 'next.capability-discovery-gallery',
    ]));
    const segmentation = future.find((record) => record.id === 'next.local-segmentation-masks')!;
    expect(segmentation).toMatchObject({ status: 'rollout', providerExposure: 'none', preflightKey: null, executorKey: null, reviewPolicy: 'not-available' });
    for (const id of ['next.parameter-candidate-sheets', 'next.planner-outcome-memory', 'next.conversation-workspace', 'next.capability-discovery-gallery']) {
      expect(future.find((record) => record.id === id)).toMatchObject({ status: 'ready', providerExposure: 'none' });
    }
    for (const id of ['next.bounded-export-grant', 'next.place-linked-document', 'next.procedure-skill-library', 'next.durable-agent-runs', 'next.session-trust-dial']) {
      const record = future.find((record) => record.id === id)!;
      expect(record.status).toBe('rollout');
      expect(record.preflightKey).not.toBeNull();
      expect(record.executorKey).not.toBeNull();
    }
    expect(future.every((record) => record.availabilityReason.length > 20)).toBe(true);
  });

  it('supports bounded human discovery without treating search results as authority', () => {
    expect(searchAgentCapabilityRegistryV2({ query: 'segmentation masks' }).map((record) => record.id)).toEqual(['next.local-segmentation-masks']);
    expect(searchAgentCapabilityRegistryV2({ surface: 'jobs', status: 'rollout' }).map((record) => record.id)).toContain('next.durable-agent-runs');
    expect(searchAgentCapabilityRegistryV2({ limit: 1 })).toHaveLength(1);
    expect(AGENT_CAPABILITY_REGISTRY_V2.every((record) => !Object.prototype.hasOwnProperty.call(record, 'authority') && !Object.prototype.hasOwnProperty.call(record, 'grant'))).toBe(true);
  });

  it('redacts local implementation-routing identifiers from the provider projection', () => {
    const provider = projectAgentCapabilityRegistryForProviderV2();
    expect(provider.length).toBeGreaterThan(0);
    expect(provider.some((record) => record.id === 'next.conversation-workspace')).toBe(false);
    expect(provider.some((record) => record.id.startsWith('next.'))).toBe(false);
    expect(provider.every((record) => !Object.prototype.hasOwnProperty.call(record, 'executorKey') && !Object.prototype.hasOwnProperty.call(record, 'preflightKey'))).toBe(true);
    expect(JSON.stringify(provider)).not.toMatch(/"(?:executorKey|preflightKey)"|catalog\./u);
    const localOnlyIds = AGENT_CAPABILITY_CATALOG_V1.filter((item) => item.availability !== 'agent-run').map((item) => item.id);
    expect(provider.map((record) => record.id)).not.toEqual(expect.arrayContaining(localOnlyIds));
  });

  it('requires a real local route and preflight for every ready row without making it provider-callable', () => {
    const catalogById = new Map(AGENT_CAPABILITY_CATALOG_V1.map((item) => [item.id, item]));
    for (const record of AGENT_CAPABILITY_REGISTRY_V2.filter((record) => record.status === 'ready')) {
      expect(catalogById.get(record.id)?.availability === 'agent-run' || record.id.startsWith('next.')).toBe(true);
      expect(record.preflightKey).not.toBeNull();
      expect(record.executorKey).not.toBeNull();
    }
    expect(AGENT_CAPABILITY_REGISTRY_V2.filter((record) => record.id.startsWith('next.')).every((record) => record.providerExposure === 'none')).toBe(true);
  });
});
