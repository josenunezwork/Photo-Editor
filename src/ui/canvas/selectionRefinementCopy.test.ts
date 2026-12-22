import { describe, expect, it } from 'vitest';
import { refinementApplyOutcomeText, SELECTION_REFINEMENT_COPY as COPY } from './selectionRefinementCopy';
import { refinementApplyBlockedReason } from './selectionRefinementControlsCopy';

describe('refinementApplyBlockedReason', () => {
  it('blocks every radius-driven adjustment at 0 px with one plain reason', () => {
    for (const kind of ['feather', 'grow', 'shrink', 'smooth', 'border'] as const) {
      expect(refinementApplyBlockedReason(kind, 0)).toBe(COPY.zeroRadius);
    }
    expect(COPY.zeroRadius).toBe('Enter a radius above 0 px.');
  });
  it('allows any radius above 0', () => {
    for (const kind of ['feather', 'grow', 'shrink', 'smooth', 'border', 'edge'] as const) {
      expect(refinementApplyBlockedReason(kind, 1)).toBeNull();
    }
  });
  it('blocks Refine Edge at 0 px: it would return the selection unchanged', () => {
    expect(refinementApplyBlockedReason('edge', 0)).toBe('Nothing to refine: raise Radius or change a setting.');
  });
});

describe('refinementApplyOutcomeText', () => {
  it('says what was applied in one short line, and what to do when it was not', () => {
    expect(refinementApplyOutcomeText('feather', 12, 'published')).toBe('Feather 12 px applied.');
    expect(refinementApplyOutcomeText('grow', 8, 'unchanged')).toBe('Grow 8 px: Nothing changed. Review the selection, then try again.');
  });
});
