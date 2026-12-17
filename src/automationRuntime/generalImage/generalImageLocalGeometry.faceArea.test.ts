import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { PERSPECTIVE_STRAIGHTEN_COPY, readPerspectiveStraightenRequest, readsPerspectiveFaceGeometry } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import type { GeneralImageTaskInput } from '@/lib/automation/generalImage/types';
import { perspectiveRoomFixture } from '@/test/perspectiveRoomFixture';
import { planLocalGeometry } from './generalImageLocalGeometry';

// Face-geometry rows (ag-perspreader's reader): with a marked area the area names the face; the planner decides.
const FACE_ROWS = [
  'make the front face perfectly rectangular',
  'Make the front of the cabinet face-on and rectangular',
  'Get the side panel square-on',
  'Turn the top face dead-on, please',
  'Make the door straight-on',
  'Can you make the front panel perfectly rectangular for the listing?',
  'Remove the corner logo and make the front face rectangular',
  'Straighten the verticals and make the front face rectangular',
  // A perspective fix whose purpose clause names a face shape (ag-facedeadon).
  'Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing',
];
// Other 'unsupported-scope' rows and ordinary area edits keep today's route.
const OTHER_ROWS = [
  'Straighten the verticals and remove the corner badge',
  'Straighten the verticals and brighten the photo while preserving the label.',
  'make this red', 'remove this', 'brighten this area', 'blur the background here', 'straighten the verticals',
];

const room = perspectiveRoomFixture();
const source = { id: 'source', role: 'source' as const, name: 'Room', ...encodeGeneralImagePixels(room.width, room.height, room.data)! };
const mask = { ...source, id: 'mask', role: 'mask' as const };
const reference = { ...source, id: 'reference', role: 'reference' as const };
const AREAS: Record<string, Partial<GeneralImageTaskInput>> = {
  area: { areaEdit: true },
  mask: { assets: [source, mask] },
  canonical: { canonicalRegionKey: 'region' },
};

const plan = (goal: string, extra: Partial<GeneralImageTaskInput>, maxModelCostMicros = 400_000, correction = false) => planLocalGeometry({
  goal, assets: [source], sourceKey: null, binding: null, nativeSourceSize: { width: room.width, height: room.height },
  sharePreviews: false, maxModelCostMicros, maxImageCostMicros: 0, ...extra,
}, source, new AbortController().signal, { correction });

describe('a face-geometry perspective request with a marked area', () => {
  it.each(FACE_ROWS)('reads as face geometry: %s', goal => {
    expect(readPerspectiveStraightenRequest(goal)).toBe('unsupported-scope');
    expect(readsPerspectiveFaceGeometry(goal)).toBe(true);
  });

  for (const [name, extra] of Object.entries(AREAS)) {
    it.each(FACE_ROWS)(`goes to the planner with a model allowance (${name}): %s`, async goal => {
      expect(await plan(goal, extra)).toBeNull();
    });
    it.each(FACE_ROWS)(`keeps the combination refusal without an allowance (${name}): %s`, async goal => {
      expect(await plan(goal, extra, 0)).toEqual({ kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.unsupportedCombination });
    });
    it.each(FACE_ROWS)(`keeps the selection refusal on a follow-up correction (${name}): %s`, async goal => {
      expect(await plan(goal, extra, 400_000, true)).toEqual({ kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.scope });
    });
  }

  it('keeps the selection refusal with a second picture or selected methods', async () => {
    const refused = { kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.scope };
    for (const goal of FACE_ROWS) {
      expect(await plan(goal, { areaEdit: true, assets: [source, reference] })).toEqual(refused);
      expect(await plan(goal, { areaEdit: true, selectedMethods: [{ methodId: 'm' }] as never })).toEqual(refused);
    }
  });

  it('changes only face-geometry area rows (counter)', async () => {
    let fired = 0;
    for (const goal of [...FACE_ROWS, ...OTHER_ROWS]) {
      for (const extra of Object.values(AREAS)) if (await plan(goal, extra) === null && readPerspectiveStraightenRequest(goal) === 'unsupported-scope') fired++;
    }
    expect(fired).toBe(FACE_ROWS.length * Object.keys(AREAS).length);
    expect(await plan(OTHER_ROWS[0]!, { areaEdit: true })).toEqual({ kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.scope });
  });
});
