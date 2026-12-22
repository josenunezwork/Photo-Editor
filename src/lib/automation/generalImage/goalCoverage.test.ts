import { describe, expect, it } from 'vitest';
import { checkGoalCoverage } from './goalCoverage';

// Requests as shop owners type them. `quotes` is how a planner accounts for one it covers in full; `says` its intents.
const COVERED: readonly (readonly [goal: string, quotes: readonly string[], says: readonly string[]])[] = [
  ['Straighten it and make the colours more vivid without changing the product.', ['Straighten it', 'make the colours more vivid'], ['Level the photo.', 'Raise vibrance.']],
  ['pls remove the backround and make it white thx', ['remove the background', 'make it white'], ['Replace the backdrop with white.']],
  ['Can you please crop this square for instagram and brighten it up a bit?', ['crop this square', 'brighten it up a bit'], ['Frame the product in a square.', 'Lift exposure.']],
  ['its crooked fix it', ['its crooked fix it'], ['Rotate the photo level.']],
  ['hi! this is for my etsy shop. could you take out the price sticker? thank you so much', ['take out the price sticker'], ['Remove the price sticker.']],
  ['remove logo in the corner, white background, center the mailbox', ['remove logo in the corner', 'white background', 'center the mailbox'], ['Remove the corner logo.', 'White backdrop.', 'Centre the mailbox.']],
  ['make it pop', ['make it pop'], ['Add contrast and vibrance.']],
  ["Don't touch the lock but make the door blue", ['make the door blue'], ['Recolour the door blue.']],
  ['straigten the pic and sharpen it, keep the label readable', ['straighten the pic', 'sharpen it'], ['Straighten.', 'Sharpen detail.']],
  ['I took this on my phone and its way too dark, can u fix the lighting', ['its way too dark', 'fix the lighting'], ['Brighten the photo.']],
  ['Change the wall color to light gray and leave everything else as is', ['Change the wall color to light gray'], ['Recolour the wall light grey.']],
  ['make the picture brighter and clearer and get rid of the shadow behind the locker please', ['make the picture brighter and clearer', 'get rid of the shadow behind the locker'], ['Lift exposure and clarity.', 'Remove the shadow.']],
  ['need this 1200x1200 with a little space around the product', ['1200x1200 with a little space around the product'], ['Frame at 1200 x 1200 with a margin.']],
  ['Remove the dust spots, the scratch on the door and the reflection of me in the glass', ['Remove the dust spots, the scratch on the door and the reflection of me in the glass'], ['Remove dust.', 'Remove the scratch.', 'Remove the reflection.']],
  ['blur the background so the product stands out', ['blur the background so the product stands out'], ['Soften the backdrop.']],
  ['Make the photo look more professional for our website', ['Make the photo look more professional'], ['Even the light and clean the backdrop.']],
  ['the red looks orange, make it a true red but dont change the metal parts', ['the red looks orange, make it a true red'], ['Correct the red.']],
  ['take the watermark off & crop tighter', ['take the watermark off', 'crop tighter'], ['Remove the watermark.', 'Crop to the product.']],
  ['white bg. no shadow. centered. same size as the others', ['white bg', 'no shadow', 'centered', 'same size as the others'], ['White backdrop with no shadow, centred.']],
  ['It’s blurry — can you sharpen the text on the sign?', ['It’s blurry', 'sharpen the text on the sign'], ['Sharpen the sign.']],
  ['remove the person in the back and flip it so the door opens to the left', ['remove the person in the back', 'flip it so the door opens to the left'], ['Remove the person.', 'Mirror the photo.']],
  ['Brighten the whites, keep the wood grain natural and do not crop', ['Brighten the whites'], ['Raise the highlights.']],
  ['we sell these lockers online. make them look clean and new', ['make them look clean and new'], ['Remove scuffs and even the paint.']],
  ['upscale this and get rid of the grain', ['upscale this', 'get rid of the grain'], ['Double the resolution.', 'Reduce noise.']],
  ['Replace the sky with a blue one, warm up the light and straighten the horizon line', ['Replace the sky with a blue one', 'warm up the light', 'straighten the horizon line'], ['New sky.', 'Warmer light.', 'Level the horizon.']],
  ['please make sure the numbers on the box stay sharp, and lighten the whole photo', ['lighten the whole photo'], ['Lift exposure.']],
];

// Edit words that ask for nothing: refusals, goods, names and work already done. The plan does all that was asked.
const NOT_ASKED: readonly (readonly [goal: string, say: string])[] = [
  ['No need to sharpen, just remove the dust', 'Remove the dust.'],
  ['remove the logo but do not straighten, crop or sharpen', 'Remove the logo.'],
  ['remove the logo without cropping, sharpening or blurring anything', 'Remove the logo.'],
  ['I don\'t want it cropped, only remove the reflection', 'Remove the reflection.'],
  ['it doesn\'t need sharpening, just erase the scratch', 'Erase the scratch.'],
  ['Remove the scratch rather than blur it', 'Remove the scratch.'],
  ['make the background behind the crop top white', 'Make the background white behind the top.'],
  ['remove the sticker on the mirrored cabinet', 'Remove the sticker.'],
  ['take the fingerprints off the bathroom mirror', 'Remove the fingerprints.'],
  ['remove the price from the knife sharpening stone', 'Remove the price.'],
  ['white background for my hair straightening brush', 'White backdrop.'],
  ['remove the tilted sticker', 'Remove the sticker.'],
  ['remove the label on the crisper drawer', 'Remove the label.'],
  ['remove the words "sharpen your mind" from the mug', 'Remove the lettering.'],
  ['Remove the Sharper Image logo from the box', 'Remove the logo.'],
  ['we sell vibrant rugs, please remove the wrinkles', 'Smooth the wrinkles.'],
  ['I already straightened and cropped it, now remove the date', 'Remove the date.'],
];

const planOf = (says: readonly string[], quotes?: readonly string[]) => ({
  intent: says.map((say, index) => ({ id: `i-${index}`, say, layerId: `layer-${index}` })), steps: [],
  ...(quotes ? { coverage: quotes.map((quote, index) => ({ quote, by: `i-${Math.min(index, says.length - 1)}` })) } : {}),
});

describe('goal coverage', () => {
  it('raises no false alarm on plans that cover the request, with or without the planner’s list', () => {
    const alarms = COVERED.flatMap(([goal, quotes, says]) => [
      ...checkGoalCoverage(goal, planOf(says, quotes)).notAddressed.map(part => `${goal} => ${part}`),
      ...checkGoalCoverage(goal, planOf(says)).notAddressed.map(part => `[no list] ${goal} => ${part}`),
    ]);
    alarms.push(...NOT_ASKED.flatMap(([goal, say]) => checkGoalCoverage(goal, planOf([say])).notAddressed.map(part => `${goal} => ${part}`)));
    expect(alarms).toEqual([]);
  });

  it('believes a plan that does a part and only forgot to list it, and a refusal the planner filed under keep', () => {
    const says = ['Remove the sticker.', 'Make the background white.'];
    const goal = 'remove the sticker and make the background white. Change nothing else.';
    expect(checkGoalCoverage(goal, { ...planOf(says), coverage: [] }).notAddressed).toEqual([]);
    const coverage = [{ quote: 'make the background white', by: 'i-1' }, { quote: 'Change nothing else', by: 'keep' }];
    expect(checkGoalCoverage(goal, { ...planOf(says), coverage }).notAddressed).toEqual([]);
    expect(checkGoalCoverage(goal, { ...planOf(says.slice(1)), coverage }).notAddressed).toEqual(['remove the sticker']);
    // The second thing of one verb is still a request of its own.
    expect(checkGoalCoverage('Remove the red stamp and the red tape', planOf(['Remove the red stamp.'], ['Remove the red stamp'])).notAddressed).toEqual(['red tape']);
  });

  it('finds every part when the plan and its list both drop it', () => {
    const silent: string[] = [];
    for (const [goal, quotes, says] of COVERED) {
      if (quotes.length < 2 || quotes.length !== says.length) continue;
      quotes.forEach((dropped, index) => {
        const result = checkGoalCoverage(goal, planOf(says.filter((_, at) => at !== index), quotes.filter((_, at) => at !== index)));
        if (result.notAddressed.length === 0) silent.push(`${goal} => ${dropped}`);
      });
    }
    expect(silent).toEqual([]);
  });

  it('does not accept an edit filed under keep, under an intent that does not exist, or hidden in a wide quote', () => {
    const goal = 'Straighten it and make the colours more vivid.';
    const vivid = { quote: 'make the colours more vivid', by: 'i-0' };
    const plan = planOf(['Raise vibrance.']);
    for (const coverage of [
      [vivid, { quote: 'Straighten it', by: 'keep' }], [vivid, { quote: 'Straighten it', by: 'i-9' }],
      [vivid, { quote: 'Straighten it', by: 'declined-1' }], [{ quote: goal, by: 'i-0' }], [vivid, { quote: 'level the horizon', by: 'i-0' }],
    ]) expect(checkGoalCoverage(goal, { ...plan, coverage }).notAddressed).toEqual(['straighten']);
  });
});
