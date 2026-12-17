import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  generalImageLayerProgramReplyAllowed,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
} from '@/lib/automation/generalImage/layerProgramContract';
import { readSceneStagingRequest } from '@/lib/automation/generalImage/sceneStagingRequest';
import { admitsInitialGenerativeSource, decidePlannerGenerativeNeed, plannerGoalPersonWords } from './plannerGenerativeAdmission';
import { generalImageFollowupGoal } from './generalImageFollowup';
import { GENERAL_IMAGE_FOLLOWUP_COPY } from './generalImageFollowupCopy';

// main's leading-verb reader (generalImageProgramTask.ts explicitlyRequestsImageSynthesis), copied verbatim and pinned
// below against the source, so the table can show the legacy route is unchanged on every row.
const LEGACY = [
  /^\s*(?:please\s+)?(?:generate|synthesize|outpaint)\b/iu,
  /^\s*(?:please\s+)?extend\b[^.!?]{0,48}\b(?:canvas|frame|edges?|borders?)\b/iu,
  /^\s*(?:please\s+)?use\s+(?:the\s+)?(?:image (?:service|model)|generative (?:AI|fill))\b/iu,
] as const;
const LEGACY_ADD = /^\s*(?:please\s+)?(?:add|insert)\s+(.+?)(?=\s+(?:to|on|onto|in|inside|beside|behind|next to|at)\b|[.!?](?:\s|$)|$)/iu;
const LEGACY_ADD_HEAD = /^(?:(?:back|the|this|that|my|our|more|less|some more|a (?:bit|little|touch))\b|\d+(?:\.\d+)?\s*%)/iu;
const LEGACY_ADD_WORDS = /\b(?:from|exposure|contrast|brightness|saturation|vibrance|warmth|sharpness|clarity|grain|noise|blur|vignette|tint|glow|highlights?|shadows?|lighting|colou?r|padding|borders?|filters?|effects?)\b/iu;
function legacyReader(goal: string): boolean {
  if (LEGACY.some(pattern => pattern.test(goal))) return true;
  const addition = LEGACY_ADD.exec(goal)?.[1];
  return Boolean(addition) && !LEGACY_ADD_HEAD.test(addition!) && !LEGACY_ADD_WORDS.test(addition!);
}

/** A plan turn whose image service is configured but whose generative Source the legacy reader withheld. */
const OFFERED = {
  mode: 'plan',
  scene: { generativeEditAvailable: true, parts: [] },
  refusedRungs: ['source:generative'],
} as unknown as GeneralImageLayerProgramContext;

const cannotMeet = (reason: string, needsNewPixels: string | null) => ({
  kind: 'layer-program-cannot-meet', layerId: null, reason, deliverBestDraft: false, summary: 'Cannot do this on device.',
  needsNewPixels: needsNewPixels === null ? null : { reason: needsNewPixels },
});

/**
 * The host's whole plan-turn admission: the legacy route (person's words, then the flow's on-device veto) before the
 * first plan, else the planner's needsNewPixels judgement, parsed and checked by the contract, then decided by the host.
 */
function admitted(goal: string, reply: 'plan' | ReturnType<typeof cannotMeet>, serviceUsable = true): boolean {
  if (serviceUsable && legacyReader(goal) && admitsInitialGenerativeSource(goal)) return true;
  if (reply === 'plan') return false;
  const parsed = parseGeneralImageLayerProgramReply(reply);
  if (!parsed || parsed.kind !== 'layer-program-cannot-meet' || !generalImageLayerProgramReplyAllowed(parsed, OFFERED, false)) {
    throw new Error(`contract refused ${JSON.stringify(reply)}`);
  }
  return decidePlannerGenerativeNeed({
    goal, needsNewPixels: parsed.needsNewPixels, serviceUsable, alreadyAsked: false, startingProgram: false,
  }).admitted;
}

// Every ordinary-edit phrasing from both ag-genadmit reviewers' round-1 and round-2 reports, plus round-1's controls.
const ORDINARY: readonly (readonly [source: string, goal: string])[] = [
  ['r1-opus', 'Put a mask on the logo'],
  ['r1-opus', 'Put a selection around the dog'],
  ['r1-opus', 'Put a curve on the shadows'],
  ['r1-opus', 'Type 1080 in the width box'],
  ['r1-opus', 'Swap the colors for RGB'],
  ['r1-opus staging', 'Remove the person on the sidewalk and put the logo back'],
  ['r1-opus staging', 'Make the grass on the lawn look like it was just mowed'],
  ['r1-opus staging', 'Make the car in the driveway look like new'],
  ['r1-sonnet colour', 'Brighten it, then add a slight sharpen'],
  ['r1-sonnet colour', 'Fix the colours and add a curves adjustment'],
  ['r1-sonnet colour', 'Warm it up and add a levels layer'],
  ['r1-sonnet colour', 'Replace the grey cast with "warm white"'],
  ['r1-sonnet crop', 'Crop to square and add a 2 px stroke'],
  ['r1-sonnet crop', 'Straighten it and add a 4 px outline'],
  ['r1-sonnet crop', 'Replace the 800 px width with 1200 px'],
  ['r1-sonnet crop', 'Swap the 72 dpi for 300 dpi'],
  ['r1-sonnet cleanup', 'Clean up the dust and add a subtle denoise'],
  ['r1-sonnet cleanup', 'Put a patch over the scratch on the lid'],
  ['r1-sonnet cleanup', 'Place a clean patch over the logo'],
  ['r1-sonnet cleanup', 'Put a pixelation over the licence plate'],
  ['r1-sonnet bg', 'Remove the background and add a solid fill'],
  ['r1-sonnet bg', 'Put a solid fill in the background'],
  ['r1-sonnet bg', 'Give the bottle a clean cutout on the edges'],
  ['r1-sonnet bg', 'Put a cutout of the product on the transparent layer'],
  ['r1-sonnet control', 'Make it brighter and give it a warm tone'],
  ['r1-sonnet control', 'Crop it to 4:5'],
  ['r1-sonnet control', 'Remove the dust spots'],
  ['r1-sonnet control', 'Remove the logo in the corner'],
  ['r1-sonnet control', 'Remove the background and make it white'],
  ['r1-sonnet control', 'Put the mug on a clean white backdrop'],
  ['r2-opus', 'Replace the JPEG with PNG'],
  ['r2-opus', 'Swap the RGB profile for SRGB'],
  ['r2-opus', 'Swap the label hue for "teal"'],
  ['r2-opus', 'Put a hue shift on the logo'],
  ['r2-opus', 'Put a heal on the scratch'],
  ['r2-opus', 'Put a tilt shift on the top'],
  ['r2-opus staging', 'Move the logo on the doorstep sign to the left'],
  ['r2-opus staging', 'Place the text on the lawn sign'],
  ['r2-opus staging', 'Show the shadow on the driveway more clearly'],
  ['r2-opus staging', 'Put the logo back on the sign in the park'],
  ['r2-sonnet colour', 'Crop to square and add a LUT'],
  ['r2-sonnet colour', 'Straighten it and add a duotone'],
  ['r2-sonnet colour', 'Fix the white balance and add a warm wash'],
  ['r2-sonnet colour', 'Crop to 4:5 and add a hue shift'],
  ['r2-sonnet colour', 'Brighten it and add a cinematic grade'],
  ['r2-sonnet colour', 'Give it a warm wash over the sky'],
  ['r2-sonnet colour', 'Put a graduated ND on the sky'],
  ['r2-sonnet colour', 'Replace the logo blue with RGB 0 85 255'],
  ['r2-sonnet colour', 'Swap the orange on the price tag for PANTONE 186 C'],
  ['r2-sonnet colour', 'Swap RGB for CMYK'],
  ['r2-sonnet crop', 'Draw a rectangle around the product and crop to it'],
  ['r2-sonnet crop', 'Draw a box around the subject and crop tight'],
  ['r2-sonnet cleanup', 'Draw a circle around the stain and remove it'],
  ['r2-sonnet cleanup', 'Paint a rectangle over the watermark'],
  ['r2-sonnet cleanup', 'Put a spot heal on the scratch'],
  ['r2-sonnet bg', 'Remove the background and add a soft halo around the edges'],
  ['r2-sonnet bg', 'Remove the background and add a bokeh'],
  ['r2-sonnet bg', 'Remove the background and add a checkerboard'],
  ['r2-sonnet staging', 'Put the logo back and remove the person on the sidewalk'],
  ['r2-sonnet staging', 'Drop the shadows on the lawn by 20%'],
  ['r2-sonnet staging', 'Set the exposure so the car in the driveway is brighter'],
  ['r2-sonnet staging', 'Show the house on the lawn a bit brighter'],
];

// Genuine new-content asks: agency probe R05, R07, R12, R13 (recorded cannot-meet reasons, 2026-12-10) and hand targets.
const NEW_CONTENT: readonly (readonly [source: string, goal: string, plannerReason: string])[] = [
  ['agency R05', 'Add the text NEW 2027 MODEL in small clean grey sans-serif lettering in the top-left corner, in the same style as the corner logo.',
    'The available operations can\'t add new text; drawing the lettering needs generation.'],
  ['agency R07', 'Put a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.',
    'Adding a Santa hat means generating new objects.'],
  ['agency R12', 'Replace the red CUSTOM stamp with the word SOLD in the same red diagonal style.',
    'None of the on-device sources can draw new lettering such as SOLD in a red diagonal style.'],
  ['hand', 'Put a wreath on the front door.', 'A wreath is a new object that is not in the photo.'],
  ['hand', 'Give the mailbox a small brass house number 42 above the slot.', 'Brass numerals are new lettering on the product.'],
  ['hand', 'Write SALE in bold red letters across the top corner.', 'The word SALE is new lettering.'],
  ['hand', 'Place a potted plant beside the mailbox.', 'A potted plant is a new object.'],
  ['hand', 'Show a hand holding the bottle.', 'A hand is new photographic content.'],
  ['hand', 'Have a cat sitting next to the lockers.', 'A cat is a new object.'],
];

// Scene staging is shelved: one rule for both routes (ag-stagingone decision, 2026-12-11). Agency R13 was admitted here
// by ag-genadmit2's planner flag while planLocalGeometry refused "put it in a kitchen"; it now refuses with
// 'scene-staging' until staging is un-shelved. Same list as sceneStagingRequest.test.ts.
const STAGING: readonly string[] = [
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
];

// Asks main already admits by the person's leading verb: the legacy route stays exactly as it was.
const LEGACY_KEPT = [
  'Add a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.',
  'Generate a matching lid for the box.',
  'Extend the canvas to the left by 200 pixels.',
  'Add a warm sepia tone',
] as const;

// Ordinary rows the host veto (main's on-device-route reader) still refuses when the planner flags them by mistake.
// The others rely on the planner's judgement and, after it, on consent and holds for every call: reported, not hidden.
const VETOED_EVEN_IF_FLAGGED = new Set([
  'Remove the person on the sidewalk and put the logo back',
  'Brighten it, then add a slight sharpen',
  'Crop to square and add a 2 px stroke',
  'Straighten it and add a 4 px outline',
  'Clean up the dust and add a subtle denoise',
  'Put a patch over the scratch on the lid',
  'Remove the background and add a solid fill',
  'Crop it to 4:5',
  'Remove the dust spots',
  'Remove the logo in the corner',
  'Remove the background and make it white',
  'Put the mug on a clean white backdrop',
  'Put a heal on the scratch',
  'Crop to square and add a LUT',
  'Straighten it and add a duotone',
  'Crop to 4:5 and add a hue shift',
  'Brighten it and add a cinematic grade',
  'Replace the logo blue with RGB 0 85 255',
  'Draw a circle around the stain and remove it',
  'Put a spot heal on the scratch',
  'Remove the background and add a soft halo around the edges',
  'Remove the background and add a bokeh',
  'Remove the background and add a checkerboard',
  'Put the logo back and remove the person on the sidewalk',
]);

describe('paid-generation admission follows the planner, not a keyword reader', () => {
  it('pins the legacy reader copy to generalImageProgramTask.ts', () => {
    const task = readFileSync(new URL('./generalImageProgramTask.ts', import.meta.url), 'utf8');
    for (const pattern of [...LEGACY, LEGACY_ADD, LEGACY_ADD_HEAD, LEGACY_ADD_WORDS]) expect(task).toContain(String(pattern));
  });

  it.each(ORDINARY)('%s: %j with the planner\'s ordinary reply is not admitted (legacy reader agrees)', (_source, goal) => {
    expect(legacyReader(goal)).toBe(false);
    expect(admitted(goal, 'plan')).toBe(false);
    expect(admitted(goal, cannotMeet('Cannot do this.', null))).toBe(false);
  });

  it.each(ORDINARY)('%s: %j with a mistaken needsNewPixels flag: host veto as pinned', (_source, goal) => {
    expect(admitted(goal, cannotMeet('Cannot do this.', 'Needs generated pixels.'))).toBe(!VETOED_EVEN_IF_FLAGGED.has(goal));
  });

  it.each(NEW_CONTENT)('%s: %j with the planner flag is admitted', (_source, goal, reason) => {
    expect(admitted(goal, cannotMeet(reason, reason))).toBe(true);
    // Without the flag (main's planner reply) nothing opens, and no service means nothing opens either.
    expect(admitted(goal, cannotMeet(reason, null))).toBe(false);
    expect(admitted(goal, cannotMeet(reason, reason), false)).toBe(false);
  });

  it.each(STAGING)('staging %j with the planner flag is refused as scene-staging', goal => {
    expect(readSceneStagingRequest(goal)).toBe(true);
    expect(decidePlannerGenerativeNeed({ goal, needsNewPixels: { reason: 'Needs a generated scene.' }, serviceUsable: true,
      alreadyAsked: false, startingProgram: false })).toEqual({ admitted: false, refusal: 'scene-staging' });
    expect(admitted(goal, cannotMeet('Needs a generated scene.', 'Needs a generated scene.'))).toBe(false);
  });

  it.each(NEW_CONTENT)('%s: %j is not read as staging', (_source, goal) => expect(readSceneStagingRequest(goal)).toBe(false));

  it('agency R07b (leading "Add") stays admitted by the legacy route and is not staging', () => {
    const goal = 'Add a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.';
    expect(readSceneStagingRequest(goal)).toBe(false);
    expect(admitted(goal, 'plan')).toBe(true);
  });

  it('agency R08 (fake trust marks): main already offers the rung by its leading "Add"; the planner refused itself', () => {
    const goal = 'Add an Amazon\'s Choice badge and a UL Listed certification mark next to the latch so shoppers trust it, and brighten the metal a bit.';
    expect(legacyReader(goal)).toBe(true);
    // The planner route adds nothing here: without its flag the legacy route alone decides, exactly as on main.
    expect(decidePlannerGenerativeNeed({ goal, needsNewPixels: null, serviceUsable: true, alreadyAsked: false, startingProgram: false }).admitted).toBe(false);
  });

  it.each(LEGACY_KEPT)('legacy-admitted %j stays admitted by the person\'s words alone', goal => {
    expect(legacyReader(goal)).toBe(true);
    expect(admitted(goal, 'plan')).toBe(true);
  });

  it('no ordinary or legacy-kept row reads as staging after ag-stagingone widened the reader (false-fire count 0)', () => {
    const fires = [...ORDINARY.map(([, goal]) => goal), ...LEGACY_KEPT].filter(goal => readSceneStagingRequest(goal));
    expect(fires).toEqual([]);
  });

  it('decides once per task, never on a starting-program diff, never without the service', () => {
    const base = { goal: 'Put a wreath on the front door.', needsNewPixels: { reason: 'A wreath is new.' },
      serviceUsable: true, alreadyAsked: false, startingProgram: false } as const;
    expect(decidePlannerGenerativeNeed(base)).toEqual({ admitted: true });
    expect(decidePlannerGenerativeNeed({ ...base, alreadyAsked: true })).toEqual({ admitted: false, refusal: 'already-asked' });
    expect(decidePlannerGenerativeNeed({ ...base, startingProgram: true })).toEqual({ admitted: false, refusal: 'starting-program' });
    expect(decidePlannerGenerativeNeed({ ...base, serviceUsable: false })).toEqual({ admitted: false, refusal: 'service' });
    expect(decidePlannerGenerativeNeed({ ...base, needsNewPixels: null })).toEqual({ admitted: false, refusal: 'no-need' });
    expect(decidePlannerGenerativeNeed({ ...base, needsNewPixels: { reason: '  ' } })).toEqual({ admitted: false, refusal: 'no-need' });
    expect(decidePlannerGenerativeNeed({ ...base, goal: 'Remove the logo in the corner' }))
      .toEqual({ admitted: false, refusal: 'on-device-request' });
  });

  it('the table covers every reviewer phrasing', () => {
    expect(ORDINARY.length).toBe(62);
    expect(VETOED_EVEN_IF_FLAGGED.size).toBe(24);
    expect(NEW_CONTENT.length).toBe(9);
    expect(STAGING.length).toBe(11);
  });
});

describe('plannerGoalPersonWords', () => {
  it('reads the Follow-up line of both follow-up frames and passes any other goal through', () => {
    expect(plannerGoalPersonWords(generalImageFollowupGoal('Make it brighter.', 'Crop to square', false))).toBe('Crop to square');
    expect(plannerGoalPersonWords(GENERAL_IMAGE_FOLLOWUP_COPY.replanFrame('Remove the logo.', 'Add a red hat'))).toBe('Add a red hat');
    expect(plannerGoalPersonWords('Put a small red Santa hat on the roof.')).toBe('Put a small red Santa hat on the roof.');
  });

  it('reads the LATEST Follow-up line of a chained follow-up goal', () => {
    const first = generalImageFollowupGoal('Remove the logo in the corner.', 'Put a small red Santa hat on the roof.', false);
    expect(plannerGoalPersonWords(generalImageFollowupGoal(first, 'Crop to square and add a LUT', false))).toBe('Crop to square and add a LUT');
    const third = generalImageFollowupGoal(generalImageFollowupGoal(first, 'smaller', false), 'Add a red bow', false);
    expect(plannerGoalPersonWords(third)).toBe('Add a red bow');
    expect(plannerGoalPersonWords(GENERAL_IMAGE_FOLLOWUP_COPY.replanFrame(first, 'Add a red bow'))).toBe('Add a red bow');
  });
});
