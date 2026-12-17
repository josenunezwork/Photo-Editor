import { describe, expect, it } from 'vitest';
import { readSceneStagingRequest } from './sceneStagingRequest';

// u-stagingfalse (2026-12-12): a locative clause that only says where the product already is ("where it is sitting on
// the counter", "it looks like it is on the counter") is not a staging ask; planLocalGeometry used to refuse these at 0 s.
const ORDINARY_EDITS = [
  'Remove the glare on the glass where it is sitting on the counter',
  'Brighten the mailbox, it is sitting in a dark room',
  'Remove the price sticker from this standing in the kitchen',
  'Fix the shadow under it where it is standing on the lawn',
  'Remove the person standing in the yard next to it',
  'Remove the logo, it looks like it is sitting on the counter',
  'Clean up the dust on this sitting on the tabletop',
  'Make the colours warmer while it is sitting on the patio',
  'Make the person sitting in the room brighter',
  'It looks like it was placed in a back yard; remove the hose',
] as const;

// Every staging phrasing sceneStagingRequest.test.ts accepts, plus a few more asks for the scene itself.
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
  'Place the product in a kitchen scene',
  'put this on a kitchen counter',
  'Place it in a living room scene',
  'Please stage the item in a modern bedroom',
  'Make a lifestyle shot of this',
  'Put the product on a rustic wooden table in a sunny garden',
  'Show the mailbox standing on a lawn.',
  'Make the red mailbox look like it is standing in a yard.',
  'I want it to look like it is sitting on a kitchen counter.',
] as const;

describe('scene staging reader: locative clauses are not staging asks', () => {
  it.each(ORDINARY_EDITS)('does not read %j as staging', goal => expect(readSceneStagingRequest(goal)).toBe(false));
  it.each(STAGING_ASKS)('still reads %j as staging', goal => expect(readSceneStagingRequest(goal)).toBe(true));
});
