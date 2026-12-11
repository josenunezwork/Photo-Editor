import { describe, expect, it } from 'vitest';
import { readPerspectiveStraightenRequest, readsPerspectiveFaceGeometry } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { replayPerspectiveScene, type ReplayPerspectiveScope } from './plannerReplay';

// Mirrors generalImageProgramTask.ts's face-row rule: a face-geometry 'unsupported-scope' row over a marked area
// (area edit, canonical region or region key) on one photo, with no user mask and no selected methods, offers the reframe.
const UNSCOPED: ReplayPerspectiveScope = { assetCount: 1, scoped: false, masked: false, selectedMethodCount: 0 };
const AREA: ReplayPerspectiveScope = { ...UNSCOPED, scoped: true };

// R03's purpose-clause wording reads as face geometry since ag-facedeadon.
const FACE_ROWS = ['make the front face perfectly rectangular', 'Make the front of the cabinet face-on and rectangular', 'Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing.'];
const NOT_FACE_SCOPED = 'Straighten the verticals and remove the corner badge';

describe('replayPerspectiveScene mirrors the task\'s scoped face-row rule', () => {
  it('face rows read as unsupported-scope face geometry', () => {
    for (const goal of FACE_ROWS) {
      expect(readPerspectiveStraightenRequest(goal)).toBe('unsupported-scope');
      expect(readsPerspectiveFaceGeometry(goal)).toBe(true);
    }
  });

  it('face rows over a captured area carry perspective (no compound)', () => {
    for (const goal of FACE_ROWS) expect(replayPerspectiveScene(goal, AREA)).toEqual({ perspective: true });
  });

  it('the same phrasings unscoped keep es-replaypersp\'s result', () => {
    for (const goal of FACE_ROWS) expect(replayPerspectiveScene(goal, UNSCOPED)).toEqual({ perspective: true });
  });

  it('a user mask keeps perspective off, as the task does (the contract hides the reframe under hasUserMask)', () => {
    for (const goal of FACE_ROWS) {
      expect(replayPerspectiveScene(goal, { ...AREA, masked: true })).toBeNull();
      expect(replayPerspectiveScene(goal, { ...UNSCOPED, masked: true })).toBeNull();
    }
  });

  it('a non-face scoped row, a multi-asset row and a selected-methods row keep perspective off', () => {
    expect(readsPerspectiveFaceGeometry(NOT_FACE_SCOPED)).toBe(false);
    expect(replayPerspectiveScene(NOT_FACE_SCOPED, AREA)).toBeNull();
    expect(replayPerspectiveScene('Straighten the verticals', AREA)).toBeNull();
    expect(replayPerspectiveScene('Remove the red promotional text. Keep the mailbox exactly as it is.', AREA)).toBeNull();
    for (const goal of FACE_ROWS) {
      expect(replayPerspectiveScene(goal, { ...AREA, assetCount: 2 })).toBeNull();
      expect(replayPerspectiveScene(goal, { ...AREA, selectedMethodCount: 1 })).toBeNull();
    }
  });
});
