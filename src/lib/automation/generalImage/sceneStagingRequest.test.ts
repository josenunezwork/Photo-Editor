import { describe, expect, it } from 'vitest';
import { readSceneStagingRequest, SCENE_STAGING_COPY } from './sceneStagingRequest';

describe('scene staging request boundary', () => {
  it.each([
    'Place the product in a kitchen scene',
    'put this on a kitchen counter',
    'Place it in a living room scene',
    'Please stage the item in a modern bedroom',
    'Make a lifestyle shot of this',
    'Put the product on a rustic wooden table in a sunny garden',
  ])('refuses %j', goal => expect(readSceneStagingRequest(goal)).toBe(true));

  it.each([
    'Make the background white.',
    'Blur the background.',
    'Replace the background with pure white.',
    'Remove the background.',
    'Put the product on a white background.',
    'Set the background to a soft grey gradient.',
    'Remove the logo in the corner.',
    'Center the product. Resize to 240 × 200 px with 20 px margins.',
    'Brighten the room in this photo.',
  ])('does not refuse %j', goal => expect(readSceneStagingRequest(goal)).toBe(false));

  it('says plainly that it is not supported', () => expect(SCENE_STAGING_COPY.unsupported).toMatch(/isn’t supported/u));
});
