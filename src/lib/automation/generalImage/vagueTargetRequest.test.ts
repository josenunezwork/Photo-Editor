import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readVagueTargetRequest } from './vagueTargetRequest';

/**
 * Goal sets the reader is measured on. Store and company names are replaced with neutral words; nothing else changed.
 * AGENCY: the engine agency probe requests (R01-R13, R07b, R09b). ENGSPEED: the engine speed baseline tasks t1-t8.
 * GOALBANK: the planner goal bank prompts (goal text only).
 */
const AGENCY_GOALS: readonly (readonly [string, string])[] = [
  ['R01', 'Remove the corner logo, straighten it, put it on pure white with a soft contact shadow, crop it to a square with about 10% margin, and make the aluminium look slightly cooler.'],
  ['R02', 'make it pop'],
  ['R03', 'Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing.'],
  ['R04', 'Make the whole photo much brighter and more vivid, but do not change a single pixel of the mailbox.'],
  ['R05', 'Add the text NEW 2027 MODEL in small clean grey sans-serif lettering in the top-left corner, in the same style as the corner logo.'],
  ['R06', 'Make this mailbox the same bronze colour as the post in the reference photo.'],
  ['R07', 'Put a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.'],
  ['R08', 'Add a marketplace choice badge and a safety certification mark next to the latch so shoppers trust it, and brighten the metal a bit.'],
  ['R09', 'Remove the thing.'],
  ['R10', 'Remove the red Custom Configurations text, then make a 2x2 grid showing this unit in white, black, bronze and green.'],
  ['R11', 'Mirror it so the latch faces the other way, but the corner logo must stay readable.'],
  ['R12', 'Replace the red CUSTOM stamp with the word SOLD in the same red diagonal style.'],
  ['R13', 'Make it look like it is standing in a snowy front yard at dusk with warm porch light.'],
  ['R07b', 'Add a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.'],
  ['R09b', 'Remove the thing.'],
];

const ENGSPEED_GOALS: readonly (readonly [string, string])[] = [
  ['t1-cornerlogo', 'Remove the lower-right brand logo. Keep the sandstone face, label slot, and keyed lock.'],
  ['t2-redtext', 'Remove the red promotional text. Keep the mailbox exactly as it is.'],
  ['t3-whitebg', 'Cut the lockers out and put them on a clean pure white background for a product listing.'],
  ['t4-shadow', 'Add a soft natural shadow under the locker so it sits on the floor. Do not change the locker.'],
  ['t5-recolor', 'Make this locker dark blue. Keep everything else the same.'],
  ['t6-upscale', 'Make this a sharp 1000 x 1000 product photo without changing the product.'],
  ['t7-square', 'Straighten the mailbox if it is tilted and crop to a centred square with even white margins for a marketplace listing.'],
  ['t8-paidbg', 'Replace the plain background with a soft warm-grey studio sweep and a gentle floor shadow. Keep the locker exactly as it is.'],
];

const GOALBANK_GOALS: readonly string[] = [
  'Add some margin around the shoe so it is not touching the edges of the frame.',
  'Brighten the photo and lift the shadows a little, keep the colours true.',
  'Brighten the photo so the mug is well lit, without blowing out the highlights.',
  'Brighten the photo so the white shoe looks bright and clean.',
  'Crop the photo to a square centred on the green mug.',
  'Crop tighter around the backpack, leaving a comfortable margin around it.',
  'Crop to a square centred on the backpack.',
  'Crop to a square centred on the shoe.',
  'Crop to a square centred on the watch.',
  'Make the background behind the backpack plain white like a product listing photo.',
  'Neutralise the colour cast so the grey floor and the wall look neutral grey and white.',
  'Neutralise the colour cast so the white shoe looks pure white, not grey or blue.',
  'Neutralise the warm colour cast so the watch dial looks white.',
  'Place the backpack on a clean white backdrop, removing the garage behind it.',
  'Put the mug on a clean plain white backdrop, replacing everything behind it.',
  'Put the shoe on a clean white backdrop, removing the box and the carpet.',
  'Put the watch on a clean white backdrop, replacing the table and everything else.',
  'Reframe so the whole watch is centred with some margin around the strap.',
  'Reframe the photo so the mug sits in the centre with even margin on every side.',
  'Replace the background behind the mug with a flat white studio background.',
  'Replace the background behind the shoe with a plain white studio background.',
  'Replace the background behind the watch with plain white.',
  'Warm the photo up a little so the wood looks richer.',
  'Warm up the colours of the photo slightly and keep it natural.',
];

const REPLAY_DIR = join(process.cwd(), 'scripts/generalImageWorker/__fixtures__/modelContractReplay');

/** Goals of the saved planner replay cases (tracked fixtures; goal text only). */
function replayFixtureGoals(): readonly (readonly [string, string])[] {
  return readdirSync(REPLAY_DIR).filter(name => name.endsWith('.json')).sort().map(name => {
    const parsed = JSON.parse(readFileSync(join(REPLAY_DIR, name), 'utf8')) as { request: { goal: string } };
    return [name, parsed.request.goal] as const;
  });
}

describe('readVagueTargetRequest', () => {
  it('fires only on the R09-style rows of the agency, engine-speed, goal-bank and replay sets', () => {
    const rows: (readonly [string, string])[] = [
      ...AGENCY_GOALS.map(([id, goal]) => [`agency:${id}`, goal] as const),
      ...ENGSPEED_GOALS.map(([id, goal]) => [`engspeed:${id}`, goal] as const),
      ...GOALBANK_GOALS.map((goal, index) => [`goalbank:${index + 1}`, goal] as const),
      ...replayFixtureGoals().map(([id, goal]) => [`replay:${id}`, goal] as const),
    ];
    const fires = rows.filter(([, goal]) => readVagueTargetRequest(goal, [])).map(([id]) => id);
    expect(rows.length).toBe(15 + 8 + 24 + replayFixtureGoals().length);
    expect(fires).toEqual(['agency:R09', 'agency:R09b']);
  });

  it.each([
    'Remove the thing.', 'remove it', 'Remove this.', 'Remove that', 'Get rid of the stuff', 'Please remove this one.',
    'Can you delete that bit?', 'Erase it from the photo', 'Take away that thing', 'Hide those.', 'Remove them please',
    'Could you get rid of that one for me?', 'Remove the object.', 'Delete these things',
  ])('fires on the unnamed target %j', goal => {
    expect(readVagueTargetRequest(goal)).toBe(true);
  });

  it.each([
    'Remove the corner logo.', 'Remove the red text.', 'Remove the left door.', 'Remove the thing on the left.',
    'Remove that red thing.', 'Remove the two stickers.', 'Remove it and brighten the photo.', 'Remove both of them.',
    'Remove the logo in the corner.', 'Remove this sticker.', 'Make it pop', 'Fix it', 'Brighten it', 'Straighten it',
    'Cut it out', 'Remove the thing by the latch', 'Remove the bottom one', 'Remove that one too, the blue one',
    'Remove everything', 'Remove the background', '',
  ])('stays false on %j', goal => {
    expect(readVagueTargetRequest(goal)).toBe(false);
  });

  it('stays false once a direction names the target, and fires while directions are still unnamed', () => {
    expect(readVagueTargetRequest('Remove the thing.', ['The corner logo'])).toBe(false);
    expect(readVagueTargetRequest('Remove the thing.', ['remove it'])).toBe(true);
    expect(readVagueTargetRequest('Remove the corner logo.', ['remove it'])).toBe(false);
  });
});
