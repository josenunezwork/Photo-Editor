import { describe, expect, it } from 'vitest';

import {
  outcomeExemplarMatchesProposalMemoryV1,
  OUTCOME_TOOL_MAP,
  proposalOutcomeMemoryPresentationV1,
  proposalOutcomeMemoryQueryV1,
} from './outcomeProjection';

describe('proposal outcome-memory projection', () => {
  it('maps only mutation proposals and includes raster transform', () => {
    expect(OUTCOME_TOOL_MAP['gimpshop.transform_raster_layer']).toMatchObject({
      capabilityId: 'raster-layer-flip', action: 'raster-flip',
    });
    expect(proposalOutcomeMemoryQueryV1({ kind: 'read-result', result: { kind: 'status' } } as never)).toBeNull();
  });

  it('matches only the exact interactive capability and action and presents no record data', () => {
    const query = proposalOutcomeMemoryQueryV1({
      kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'layer-1', opacityBps: 5000 },
    } as never);
    if (!query) throw new Error('expected query');
    const exemplar = {
      lineage: { kind: 'interactive-agent-run-v1', capabilityId: 'layer-properties' },
      actionProjection: { action: 'layer-properties' }, exemplarDigest: 'secret', createdAt: 1,
    };
    expect(outcomeExemplarMatchesProposalMemoryV1(exemplar as never, query)).toBe(true);
    expect(outcomeExemplarMatchesProposalMemoryV1({ ...exemplar, lineage: { kind: 'procedure-skill-v1' } } as never, query)).toBe(false);
    expect(proposalOutcomeMemoryPresentationV1(query, [exemplar] as never)).toEqual({
      heading: 'Kept before on this device',
      body: 'You previously chose to keep this kind of reviewed local change. This example does not approve, alter, or run the current proposal.',
    });
    expect(proposalOutcomeMemoryPresentationV1(query, [])).toBeNull();
    expect(proposalOutcomeMemoryPresentationV1(query, [
      { ...exemplar, actionProjection: { action: 'canvas-resize' } },
      exemplar,
    ] as never)).toBeNull();
  });
});
