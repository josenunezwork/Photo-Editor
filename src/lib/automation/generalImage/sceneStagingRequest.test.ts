import { describe, expect, it } from 'vitest';
import { readSceneStagingRequest, SCENE_STAGING_COPY } from './sceneStagingRequest';

/** Agency probe R13 and ten more staging phrasings (ag-stagingone); plannerGenerativeAdmission.test.ts holds the same list. */
const STAGING_ASKS = [
  'Make it look like it is standing in a snowy front yard at dusk with warm porch light.',
  'Make it look like it was placed in a back yard.',
  'Make this look like it\'s sitting on a kitchen counter.',
  'Make the mailbox look like it is standing on a lawn at night.',
  'Show it standing in a front yard covered in snow.',
  'Have it sitting on a picnic table in a park.',
  'Make it look like it is outdoors.',
  'Make it look like it was in a forest at dusk.',
  'Put it in a snowy field at sunset.',
  'Place the product in an outdoor scene with warm light.',
  'Make it look like it is standing in a snow scene.',
] as const;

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

  // ag-stagingone (2026-12-11): staging stays refused on both routes until un-shelved; agency probe R13 missed the reader.
  it.each(STAGING_ASKS)('reads %j as staging', goal => expect(readSceneStagingRequest(goal)).toBe(true));

  it.each([
    'put it on a white background',
    'make it look like it sits on a white sweep',
    'add a soft shadow so it sits on the floor',
    'replace the background with a warm-grey studio sweep',
    'add a small red Santa hat on the roof',
    'Add the text NEW 2027 MODEL',
    'Remove the person standing in the yard',
    'Make it look like dusk',
    'Put the logo back on the sign in the park',
    'Drop the shadows on the lawn by 20%',
    'Make the grass on the lawn look like it was just mowed',
    'Have a cat sitting next to the lockers.',
    'Move it outside the frame.',
  ])('does not read ordinary edit %j as staging', goal => expect(readSceneStagingRequest(goal)).toBe(false));

  it('says plainly that it is not supported', () => expect(SCENE_STAGING_COPY.unsupported).toMatch(/isn’t supported/u));
});
