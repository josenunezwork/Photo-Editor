import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { PERSPECTIVE_STRAIGHTEN_COPY, readPerspectiveStraightenRequest } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { perspectiveRoomFixture } from '@/test/perspectiveRoomFixture';
import { planLocalGeometry } from './generalImageLocalGeometry';

// R03 from the engine request set: the reader cannot split the trailing clause, so it returns 'unsupported-scope'.
const r03 = 'Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing';
const allowance = 400_000;

function task(goal: string, maxModelCostMicros = allowance) {
  const room = perspectiveRoomFixture();
  const source = { id: 'source', role: 'source' as const, name: 'Room', ...encodeGeneralImagePixels(room.width, room.height, room.data)! };
  return {
    source,
    input: { goal, assets: [source], sourceKey: null, binding: null, nativeSourceSize: { width: room.width, height: room.height },
      sharePreviews: false, maxModelCostMicros, maxImageCostMicros: 0 },
  };
}

const plan = async (goal: string, maxModelCostMicros = allowance, extra: { areaEdit?: boolean } = {}, correction = false) => {
  const { source, input } = task(goal, maxModelCostMicros);
  return planLocalGeometry({ ...input, ...extra }, source, new AbortController().signal, { correction });
};

describe('perspective requests the reader cannot split', () => {
  it.each([
    r03,
    'Straighten the verticals and remove the corner badge',
    'Straighten the verticals and brighten the photo while preserving the label.',
    'Straighten the verticals and crop to 201 × 151 pixels, then crop to 151 × 201 pixels.',
  ])('go to the planner with a model allowance: %s', async goal => {
    expect(readPerspectiveStraightenRequest(goal)).toBe('unsupported-scope');
    expect(await plan(goal)).toBeNull();
  });

  it('keep the combination refusal without a model allowance', async () => {
    expect(await plan(r03, 0)).toEqual({ kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.unsupportedCombination });
  });

  it('keep the combination refusal on a follow-up correction', async () => {
    expect(await plan(r03, allowance, {}, true)).toEqual({ kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.unsupportedCombination });
  });

  it('keep the selection refusal when an area is active', async () => {
    // R03 reads as face geometry (ag-facedeadon), so with an area it goes to the planner; see faceArea.test.ts.
    expect(await plan('Straighten the verticals and remove the corner badge', allowance, { areaEdit: true })).toEqual({ kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.scope });
  });
});

describe('perspective requests the reader can split keep their route', () => {
  it.each([
    ['Straighten the verticals.', 'crop'],
    ['Fix the perspective.', 'crop'],
    ['Correct the perspective.', 'crop'],
    ['Straighten the verticals without cropping. Allow transparent padding.', 'full-view'],
  ])('plans “%s” locally (%s) with or without an allowance', async (goal, verdict) => {
    expect(readPerspectiveStraightenRequest(goal)).toBe(verdict);
    for (const cost of [0, allowance]) expect(await plan(goal, cost)).toMatchObject({ kind: 'frame' });
  });

  it('still asks about the canvas for a full-view choice', async () => {
    const goal = 'Straighten the verticals but do not crop.';
    expect(readPerspectiveStraightenRequest(goal)).toBe('full-view-choice');
    expect(await plan(goal)).toEqual({ kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.fullViewChoice });
  });

  it.each(['Straighten the verticals and brighten the photo.', 'Straighten the verticals, then crop to 1200 × 900.'])(
    'hands the supported compound “%s” to the planner only with an allowance', async goal => {
      expect(typeof readPerspectiveStraightenRequest(goal)).toBe('object');
      expect(await plan(goal)).toBeNull();
      expect(await plan(goal, 0)).toEqual({ kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.plannerRequired });
    });
});
