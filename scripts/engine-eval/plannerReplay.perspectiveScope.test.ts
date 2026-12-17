import { describe, expect, it } from 'vitest';
import { readPerspectiveStraightenRequest } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { replayPerspectiveScene, type ReplayPerspectiveScope } from './plannerReplay';

// What rebuildFirstTurn passes for every banked capture: one source photo, no area, mask or selected methods.
const BANKED: ReplayPerspectiveScope = { assetCount: 1, scoped: false, masked: false, selectedMethodCount: 0 };

const R03 = 'Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing.';
const FACE_ROWS = ['make the front face perfectly rectangular', 'Make the front of the cabinet face-on and rectangular'];
const CROP_ROW = 'Straighten the verticals';
const COMPOUND_ROW = 'Straighten the verticals and brighten the photo';

describe('replayPerspectiveScene mirrors the task\'s unscoped perspective rule', () => {
  it('readings are what each row claims', () => {
    for (const goal of [R03, ...FACE_ROWS]) expect(readPerspectiveStraightenRequest(goal)).toBe('unsupported-scope');
    expect(readPerspectiveStraightenRequest(CROP_ROW)).toBe('crop');
    expect(readPerspectiveStraightenRequest(COMPOUND_ROW)).toEqual({ kind: 'tone', position: 'post' });
  });

  it('marks the scene for R03 and the face-geometry rows (unsupported-scope)', () => {
    for (const goal of [R03, ...FACE_ROWS]) expect(replayPerspectiveScene(goal, BANKED)).toEqual({ perspective: true });
  });

  it('leaves crop and compound rows as before', () => {
    expect(replayPerspectiveScene(CROP_ROW, BANKED)).toEqual({ perspective: true });
    expect(replayPerspectiveScene(COMPOUND_ROW, BANKED)).toEqual({ perspective: true, perspectiveCompound: { kind: 'tone', position: 'post' } });
  });

  it('keeps perspective off for a non-perspective, full-view, scoped, masked, multi-asset or method-selected row', () => {
    expect(replayPerspectiveScene('Remove the red promotional text. Keep the mailbox exactly as it is.', BANKED)).toBeNull();
    expect(replayPerspectiveScene('Straighten the verticals without cropping', BANKED)).toBeNull();
    for (const scope of [{ ...BANKED, scoped: true }, { ...BANKED, masked: true }, { ...BANKED, assetCount: 2 }, { ...BANKED, selectedMethodCount: 1 }]) {
      // R03 reads as face geometry since ag-facedeadon, so over an area it carries perspective (perspectiveFaceArea.test.ts).
      expect(replayPerspectiveScene(R03, scope)).toEqual(scope.scoped ? { perspective: true } : null);
      expect(replayPerspectiveScene(CROP_ROW, scope)).toBeNull();
    }
  });
});
