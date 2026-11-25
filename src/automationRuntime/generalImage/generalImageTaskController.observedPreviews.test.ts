import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LIMITS, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { generalImageObservedPlannerPreviews } from './generalImageTaskController';

const preview = (assetId: string, role: GeneralImagePreview['role'], x?: number): GeneralImagePreview => Object.freeze({ assetId, role, width: 4, height: 4, dataUrl: 'data:image/png;base64,AA==', ...(x === undefined ? {} : { crop: { x, y: 0, width: 4, height: 4, sourceWidth: 64, sourceHeight: 64 } }) });
const source = preview('source', 'source'), previous = preview('previous-candidate', 'candidate');
const pairs = [[preview('source', 'source', 0), preview('previous-candidate', 'candidate', 0)], [preview('source', 'source', 8), preview('previous-candidate', 'candidate', 8)]] as const;
const retained = [preview('source', 'source', 16), preview('source', 'source', 24)];
const base = [source, previous, ...pairs.flat(), ...retained];
// MAX_SHARED_BASE_PREVIEWS less one OBSERVED triplet.
const tripletRoom = GENERAL_IMAGE_LIMITS.maxAssets + 1 - 3;

describe('observed planner previews', () => {
  it('keeps the previous-candidate view and its finding pairs when there is room', () => {
    expect(generalImageObservedPlannerPreviews(base, { retained, findingPairs: pairs, previous }, base.length)).toEqual(base);
  });
  it('makes room for the OBSERVED triplet by evicting older retained crops before finding pairs', () => {
    const kept = generalImageObservedPlannerPreviews(base, { retained, findingPairs: pairs, previous }, tripletRoom);
    expect(kept).toEqual([source, previous, ...pairs.flat()]);
    expect(kept.length + 3).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxAssets + 1);
  });
  it('drops finding pairs whole, least severe first, and the previous-candidate view last', () => {
    expect(generalImageObservedPlannerPreviews(base, { retained, findingPairs: pairs, previous }, 5)).toEqual([source, previous, ...pairs[0]]);
    expect(generalImageObservedPlannerPreviews(base, { retained, findingPairs: pairs, previous }, 3)).toEqual([source, previous]);
    expect(generalImageObservedPlannerPreviews(base, { retained, findingPairs: pairs, previous }, 1)).toEqual([source]);
  });
  it('never evicts fixed previews to reach the bound', () => {
    expect(generalImageObservedPlannerPreviews([source, preview('REPAIR', 'candidate')], { retained: [], findingPairs: [], previous: null }, 0)).toHaveLength(2);
  });
});
