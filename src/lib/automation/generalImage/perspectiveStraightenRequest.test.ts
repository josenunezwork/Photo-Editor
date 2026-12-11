import { describe, expect, it } from 'vitest';
import { planLocalGeometry } from '@/automationRuntime/generalImage/generalImageLocalGeometry';
import { PERSPECTIVE_STRAIGHTEN_COPY, readPerspectiveStraightenRequest } from './perspectiveStraightenRequest';

const crop = { kind: 'output-crop', width: 1200, height: 900 };

describe('perspective straighten and crop wording', () => {
  it('reads the saved E14 request as a single output crop', () => {
    expect(readPerspectiveStraightenRequest(
      'Straighten the leaning verticals around the blue lockers and crop to 1200 × 900 for the catalogue. Keep the two people and a good run of lockers in frame, and take out the excess hallway at the edges.',
    )).toEqual(crop);
  });

  it.each(['catalogue', 'catalog', 'listing', 'website', 'shop', 'store', 'product page'])(
    'accepts a sizing purpose for the %s',
    purpose => expect(readPerspectiveStraightenRequest(`Straighten the verticals and crop to 1200 × 900 px for the ${purpose}.`)).toEqual(crop),
  );

  it.each(['in frame', 'in view', 'visible'])('accepts a crop constraint to keep the shelves %s', constraint => {
    expect(readPerspectiveStraightenRequest(`Straighten the verticals and crop to 1200 × 900 and keep the shelves ${constraint}.`)).toEqual(crop);
  });

  it.each([
    'trim the excess floor at the sides',
    'cut the extra background on the edges',
    'remove the empty hallway around the sides',
  ])('accepts “%s” only with an output crop', trim => {
    const withStraighten = 'Straighten the verticals';
    expect(readPerspectiveStraightenRequest(`${withStraighten} and crop to 1200 × 900 and ${trim}.`)).toEqual(crop);
    expect(readPerspectiveStraightenRequest(`${withStraighten} and ${trim}.`)).toBe('unsupported-scope');
  });

  it.each([
    'Straighten the verticals and remove the corner badge',
    'Straighten the verticals and crop to 1200 × 900 without changing the people',
    'Straighten the verticals and crop to 1200 × 900 for the listing and remove the corner badge',
    'Straighten the verticals and crop to 1200 × 900, keep the people in frame and change their clothes',
    'Straighten the verticals and crop to 1200 × 900 and keep the people and blur the lockers in frame',
    'Straighten the verticals and crop to 1200 × 900 and keep the people while blurring the lockers in frame',
    'Straighten the verticals and crop to 1200 × 900 and trim the extra floor at the sides, then crop to 900 × 1200',
    'Straighten the verticals and crop to 1200 × 900 and brighten the photo',
  ])('continues to refuse “%s”', text => {
    expect(readPerspectiveStraightenRequest(text)).toBe('unsupported-scope');
  });

  it('explains the supported combinations before capture when no area is active', async () => {
    const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 10, height: 10, rgbaBase64: '' };
    const input = { goal: 'Straighten the verticals and remove the corner badge', assets: [source], sourceKey: null,
      binding: null, sharePreviews: false, maxModelCostMicros: 0, maxImageCostMicros: 0 };
    const signal = new AbortController().signal;
    const result = await planLocalGeometry(input, source, signal);
    expect(result).toMatchObject({ kind: 'perspective-refused', summary: expect.stringMatching(/one crop size.*whole-photo tone change/i) });
    expect(result).not.toMatchObject({ summary: expect.stringMatching(/selection/i) });
    expect(await planLocalGeometry({ ...input, areaEdit: true }, source, signal)).toEqual({
      kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.scope,
    });
    // With a model allowance the planner reads the request instead of a 0 s refusal; a selection still refuses.
    expect(await planLocalGeometry({ ...input, maxModelCostMicros: 400_000 }, source, signal)).toBeNull();
    expect(await planLocalGeometry({ ...input, maxModelCostMicros: 400_000, areaEdit: true }, source, signal)).toEqual({
      kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.scope,
    });
  });
});
