import { describe, expect, it } from 'vitest';
import { askOnDeviceGraphV1, askOnDeviceHasOwnWayV1, askOnDeviceServesV1 } from '@/ui/automation/agentRun/creative/partner/askOnDevice';
import { readCreativeAssignmentCompoundStepsV1 } from './compoundSteps';
import { splitCreativeAssignmentSubmissionV1 } from './intentCompiler';
import { analysePhotoStatistics } from './photoStatistics';
import { answerWhyV1, readWhyQuestionV1 } from './whyQuestion';

const photo = { documentId: 'document-1', width: 1200, height: 800 } as const;
const operations = (words: string) => askOnDeviceGraphV1(words, photo)?.operations ?? [];

describe('an amount somebody names is the amount that is set', () => {
  it.each([
    ['Soft glow, about 30 percent', 'glow', 'glowPermille', 300],
    ['make it dreamy at 50 percent', 'glow', 'glowPermille', 500],
    ['vignette at 40%', 'vignette', 'vignettePermille', -400],
    ['sepia, roughly 60 per cent', 'sepia', 'sepiaPermille', 600],
    ['brighter, maybe 30%', 'brightness-contrast', 'brightnessPermille', 300],
    ['film grain of about 25 percent', 'film-grain', 'grainPermille', 250],
  ])('%s', (words, kind, field, amount) => {
    const made = operations(words);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ kind, [field]: amount });
  });

  it.each(['cinematic look', 'noir', 'make it pop', 'teal and orange'])('%s at half its strength is halfway there, in every step', words => {
    const full = operations(words), half = operations(`${words} at 50%`);
    expect(full.length).toBeGreaterThan(0);
    expect(half.map(step => step.kind)).toEqual(full.map(step => step.kind));
    const amount = (steps: typeof full, field: string) => steps.map(step => (step as unknown as Record<string, number>)[field] ?? 0);
    for (const field of ['saturationPermille', 'vibrancePermille', 'temperaturePermille', 'contrastPermille']) {
      amount(half, field).forEach((value, i) => expect(Math.abs(value - amount(full, field)[i]! / 2)).toBeLessThanOrEqual(1));
    }
  });

  it('leaves a size after a crop alone', () => {
    expect(splitCreativeAssignmentSubmissionV1('make it square, 1080 pixels')).toHaveLength(2);
  });
});

describe('half a sentence is never ignored', () => {
  it('keeps to the limit it can find, and names the one it cannot beside a look', () => {
    expect(readCreativeAssignmentCompoundStepsV1('more contrast, not in the face').exclusion?.target).toBe('non-face');
    expect(readCreativeAssignmentCompoundStepsV1('brighter but leave the window alone')).toEqual({ steps: ['brighter', 'leave the window alone'], unboundProtection: null });
    expect(readCreativeAssignmentCompoundStepsV1('white background, keep the shoe exactly the same').steps).toEqual(['white background']);
    expect(readCreativeAssignmentCompoundStepsV1('warm it up, keep it natural').steps).toEqual(['warm it up']);
    expect(readCreativeAssignmentCompoundStepsV1('remove the logo but keep the text').unboundProtection).toBe('keep the text');
  });
  it('hears the wish behind the praise', () => {
    expect(splitCreativeAssignmentSubmissionV1('I like it but it is too warm')).toEqual(['it is too warm']);
    expect(splitCreativeAssignmentSubmissionV1('I like it')).toEqual(['I like it']);
  });
});

describe('why a photo looks as it does', () => {
  /** Stripes of gray from `dark` to `light`. */
  const stripes = (dark: number, light: number) => {
    const data = new Uint8Array(96 * 96 * 4);
    for (let i = 0; i < 96 * 96; i++) { const v = dark + (light - dark) * Math.floor(i % 96 / 12) / 7; data.set([v, v, v, 255], i * 4); }
    return analysePhotoStatistics(data, undefined, { width: 96, height: 96 })!;
  };
  it.each([
    ['Why is it so gray?', 'gray', false], ['why does she look so dark?', 'dark', true], ['why is this photo yellow?', 'yellow', false], ['how come the photo looks yellow', 'yellow', false],
  ] as const)('%s', (words, quality, person) => expect(readWhyQuestionV1(words)).toEqual({ quality, person }));
  it.each(['make it gray', 'why not', 'why is the sky blue', 'it is so dark'])('%s is no such question', words => expect(readWhyQuestionV1(words)).toBeNull());

  it('says what was measured, and offers a change Ask can make', () => {
    const why = (quality: 'gray' | 'dark', dark: number, light: number) => answerWhyV1({ quality, person: false }, stripes(dark, light));
    expect(why('gray', 80, 200).answer).toContain('darkest parts are gray');
    expect(why('dark', 2, 90).answer).toContain('too little light');
    expect(why('dark', 190, 255).answer).toContain('measures bright');
    for (const { mend } of [why('gray', 80, 200), why('dark', 2, 90), why('dark', 190, 255)]) expect(operations(mend.text).length, mend.text).toBeGreaterThan(0);
  });
});

it.each(['it is faded', 'remove the scratches', 'crop the photo out of the album page', 'Why is it so gray?', 'why does she look so dark?', 'I like it but it is too warm', 'cinematic look at 60 percent'])(
  '%s never leaves the device', words => expect(askOnDeviceHasOwnWayV1(words) || askOnDeviceServesV1(words, photo)).toBe(true));
