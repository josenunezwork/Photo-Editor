import { describe, expect, it } from 'vitest';

import { buildRegionSuggestionRequestBindingV1, localSpatialReviewSourceDigest, regionSuggestionRequestBindingIsCurrentV1 } from './regionSuggestionProvenance';
import type { LocalSpatialReviewMaterialization } from './localSpatialReview';

const materialization = { documentRefId: 'document-1', file: {} as File, source: { kind: 'handle' as const, witness: { sha256: 'b'.repeat(64) } } } as unknown as LocalSpatialReviewMaterialization;
const project = { id: 'project-1', updatedAt: 0 };
const target = { id: 'document-1' };

describe('region suggestion provenance', () => {
  it('derives handle content identity from its immutable witness', () => {
    expect(localSpatialReviewSourceDigest(materialization)).toBe('b'.repeat(64));
  });

  it('fails closed when project time or target changes', () => {
    const binding = buildRegionSuggestionRequestBindingV1({ requestId: 'request-1', project, target, materialization, sourceWidth: 12, sourceHeight: 10 });
    expect(binding).not.toBeNull();
    expect(regionSuggestionRequestBindingIsCurrentV1(binding!, { project: { ...project, updatedAt: 1 } as never, target, materialization, sourceWidth: 12, sourceHeight: 10 })).toBe(false);
    expect(regionSuggestionRequestBindingIsCurrentV1(binding!, { project, target: { id: 'document-2' } as never, materialization, sourceWidth: 12, sourceHeight: 10 })).toBe(false);
  });

  it.each([NaN, Infinity, -Infinity, 8_640_000_000_000_001, -8_640_000_000_000_001])(
    'rejects an invalid project timestamp before Date normalization: %s',
    (updatedAt) => {
      expect(buildRegionSuggestionRequestBindingV1({
        requestId: 'request-1', project: { ...project, updatedAt } as never, target, materialization, sourceWidth: 12, sourceHeight: 10,
      })).toBeNull();
    },
  );
});
