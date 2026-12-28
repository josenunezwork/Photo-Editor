import { describe, expect, it } from 'vitest';
import { onlyWishOfStoryV1, readCreativeAssignmentCompoundStepsV1 } from './compoundSteps';
import { splitCreativeAssignmentSubmissionV1 } from './intentCompiler';
import { sentencesOfMessage } from './messageSentences';

const stepsOf = (message: string) => readCreativeAssignmentCompoundStepsV1(message, { width: 6000, height: 4000 }).steps;

describe('a message of several sentences', () => {
  it('ends a sentence at its mark, and not inside a number, a name or quotes', () => {
    expect(sentencesOfMessage('Brighten it. Make it warmer.')).toHaveLength(2);
    expect(sentencesOfMessage('brighten it a lot?? it’s so dark')).toHaveLength(2);
    expect(sentencesOfMessage('Blur it by 1.5 px. Thanks!')).toHaveLength(1);
    expect(sentencesOfMessage('St. Pauls looks dark. Brighten it.')).toHaveLength(2);
    expect(sentencesOfMessage('Write "Stop. Look." on it')).toHaveLength(1);
    expect(splitCreativeAssignmentSubmissionV1('Brighten it. Make it warmer.')).toEqual(['Brighten it', 'Make it warmer.']);
  });

  it('keeps the wishes and leaves out the story around them', () => {
    expect(stepsOf('ok so i took this at the market. can u brighten it a bit? it’s so dark, and my aunt wants it for the church newsletter. thx!!')).toEqual(['brighten it a bit']);
    expect(stepsOf('Can you make the light a little warmer and brighter, like morning sun? It is for our menu.')).toEqual(['make it a little warmer', 'make it a little brighter']);
    expect(stepsOf('Remove the boxes on the left and the buckets in the back. Then brighten it!')).toEqual(['Remove the boxes on the left and the buckets in the back', 'brighten it']);
  });

  it('takes a call for help for no wish, and hears what somebody or anyone is asked to do', () => {
    expect(onlyWishOfStoryV1('I found this old picture of my family. Can you help me? Thanks')).toBeNull();
    expect(onlyWishOfStoryV1('Could someone add green elf ears and a beard to this lad please. Also colour him green')).toBeNull();
    expect(onlyWishOfStoryV1('I need a sign with other words. Try and make it as authentic as possible')).toBeNull();
    expect(onlyWishOfStoryV1('My aunt took this at the fair. Can you brighten it?')).toBe('brighten it');
  });

  it('gives a color to the background and a look to its own place', () => {
    expect(stepsOf('make the background a warm cream color instead of the mint? it clashes with our counters. keep the shoe the same')).toEqual(['make the background cream']);
    expect(stepsOf('I love this mug. Can you brighten the background a bit, like a warmer cream/oatmeal tone instead of this blue-gray?')).toEqual(['make the background cream']);
    expect(stepsOf('Make the shoes a little brighter and whiter. He starts school on Monday.')).toEqual(['Make the shoes a little brighter', 'Make the shoes whiter']);
    expect(stepsOf('can u make the background a warm blush pink instead of the beige?? keep the stickers the same')).toEqual(['make the background light pink']);
    // No mask finds the wood, so it is asked about, and the whole photo is not darkened in its place.
    expect(stepsOf('make the wood warmer and a little darker. it was shot at night')).toEqual(['make the wood warmer', 'make the wood a little darker']);
  });

  it('names a limit it cannot hold beside the draft', () => {
    const read = readCreativeAssignmentCompoundStepsV1('warm it up a bit. keep the label on the jar the same. thanks');
    expect(read).toEqual({ steps: ['warm it up a bit', 'keep the label on the jar the same'], unboundProtection: null });
  });

  it('needs no mask for a face that a change behind it never reaches', () => {
    expect(readCreativeAssignmentCompoundStepsV1('make the background a little warmer. keep my face natural')).toEqual({ steps: ['make it a little warmer'], unboundProtection: null, exclusion: { wording: 'make the background a little warmer', target: 'background' } });
  });

  it('knows what "it" speaks of, and does not blur the whole photo for one part', () => {
    expect(stepsOf('the brick is too loud, can you blur it? thanks man')).toEqual(['blur the background']);
    expect(stepsOf('The brown behind it looks dirty, I’d rather have dark blue. It was a present.')).toEqual(['make the background dark blue']);
    expect(stepsOf('I forge knives. The shadow above it is ugly, can you soften it?')).toEqual(['soften the shadows']);
    expect(stepsOf('Good morning. My granddaughter says the wall behind the vase is dreary. Could it be a nice pale blue instead?')).toEqual(['make the background pale blue']);
  });

  it('hears an order in what a stranger says is wrong or would love', () => {
    expect(stepsOf('It’s a dark photo, the sun came from behind. Can you fix that?')).toEqual(['it is too dark']);
    expect(stepsOf('This is our bestseller but the photo is full of grain. Please clean that up.')).toEqual(['reduce the grain']);
    expect(stepsOf('We got lost in Tokyo. I’d love it in black and white.')).toEqual(['make it black and white']);
    expect(stepsOf('The shelf looks empty. put them on a clean light grey background?')).toEqual(['make the background light grey']);
    expect(stepsOf('The photo is underexposed. Please correct the exposure. The background should be white, like on Amazon.')).toEqual(['The photo is underexposed', 'make the background white']);
    expect(stepsOf('This was my husband’s cup. The crumbs embarrass me, would you wipe them away? And perhaps a warmer tone.')).toEqual(['wipe them away', 'a warmer tone']);
    expect(stepsOf('need this for a banner, so wide format please, 16:9. bit brighter too')).toEqual(['crop it to 16:9', 'bit brighter']);
  });

  it('takes no word of praise and no name of a thing for an order', () => {
    expect(stepsOf('photo is super dark. and white background please')).toEqual(['it is too dark', 'white background']);
    expect(stepsOf('It’s a moody shot and we like that. Just a little more light on it and a touch more contrast.')).toEqual(['a little more light', 'a touch more contrast']);
    expect(stepsOf('For our sale. And the green behind it, could that be a sandy beige?')).toEqual(['make the background beige']);
    expect(stepsOf('my store! it’s a bit yellow in there and kinda dark. thanks')).toEqual(['it is too yellow', 'it is too dark']);
    expect(stepsOf('My husband says it looks cold. It is our first place.')).toEqual(['it is too cold']);
  });
});
