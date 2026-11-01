import { describe, expect, it } from 'vitest';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { addGeneralImageTaskRegions, createGeneralImageTaskRegionState, generalImageTaskRegionRefinementDepth, recordGeneralImageTaskRegionRefinement, releaseGeneralImageTaskRegions, reserveGeneralImageTaskRegionOperation } from './generalImageRegionState';

function region(id: string, parentIds: readonly string[] = []): GeneralImageRegionResource {
  return {
    id, taskId: 'task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64),
    width: 1, height: 1, provenance: 'model', modelId: 'sam2.1-hiera-small', checkpointSha256: 'c'.repeat(64), version: 1,
    bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 1, scoreKind: 'predicted-iou', parentIds, overlayPreviewId: null,
    alpha8Base64: btoa(String.fromCharCode(255)),
  };
}

describe('general image task region state', () => {
  it('carries the refinement allowance across descendant region handles', () => {
    let state = addGeneralImageTaskRegions(createGeneralImageTaskRegionState(), [region('a')]);
    state = recordGeneralImageTaskRegionRefinement(state, 'a');
    state = addGeneralImageTaskRegions(state, [region('b', ['a'])]);
    state = recordGeneralImageTaskRegionRefinement(state, 'b');
    state = addGeneralImageTaskRegions(state, [region('c', ['b'])]);

    expect(generalImageTaskRegionRefinementDepth(state, 'a')).toBe(2);
    expect(generalImageTaskRegionRefinementDepth(state, 'b')).toBe(2);
    expect(generalImageTaskRegionRefinementDepth(state, 'c')).toBe(2);
  });

  it('charges sibling refinements to the same root even when a dispatch fails', () => {
    let state = addGeneralImageTaskRegions(createGeneralImageTaskRegionState(), [region('a')]);
    state = recordGeneralImageTaskRegionRefinement(state, 'a');
    state = addGeneralImageTaskRegions(state, [region('b', ['a'])]);
    state = recordGeneralImageTaskRegionRefinement(state, 'a');
    expect(generalImageTaskRegionRefinementDepth(state, 'b')).toBe(2);
  });
  it('keeps task dispatch spend across intent release, resetting only on a fresh task', () => {
    let state = reserveGeneralImageTaskRegionOperation(createGeneralImageTaskRegionState());
    state = releaseGeneralImageTaskRegions(state);
    expect(state.operations).toBe(1);
    expect(state.resources.size).toBe(0);
    expect(releaseGeneralImageTaskRegions().operations).toBe(0);
  });

  it('refuses a cyclic lineage rather than resetting its allowance', () => {
    const state = addGeneralImageTaskRegions(createGeneralImageTaskRegionState(), [region('a', ['b']), region('b', ['a'])]);

    expect(generalImageTaskRegionRefinementDepth(state, 'a')).toBe(Number.MAX_SAFE_INTEGER);
  });
});
