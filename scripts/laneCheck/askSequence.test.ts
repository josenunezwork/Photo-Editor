import { describe, expect, it } from 'vitest';
import { apart, failsToo, formatSequence, geometryOf, keptAsDrafted, lookTwice, parseSequence, randomSequence, sameAfterSaving, shrink, signature, verdict } from './askSequence';

describe('sequences', () => {
  it('reads back what it writes, random ones included', () => {
    for (let number = 1; number <= 200; number++) {
      const sequence = randomSequence(7, number);
      expect(parseSequence(formatSequence(sequence))).toEqual(sequence);
    }
  });
  it('gives the same sequence for the same seed and number, and another for another seed', () => {
    expect(randomSequence(3, 5)).toEqual(randomSequence(3, 5));
    const texts = [1, 2, 3].flatMap((seed) => [1, 2, 3].map((number) => formatSequence(randomSequence(seed, number))));
    expect(new Set(texts).size).toBe(texts.length);
  });
  it('refuses a mistyped action instead of typing it into Ask', () => {
    expect(() => parseSequence('plain: brighten it > Kept')).toThrow('Unknown action "Kept"');
    expect(() => parseSequence('plain: Mask blur')).toThrow('Unknown action "Mask blur"');
    expect(parseSequence('plain: Mask add > Mask density 60 > Mask paint').steps).toHaveLength(3);
    expect(() => parseSequence('brighten it > Keep')).toThrow('Not a sequence');
  });
});

describe('shrink', () => {
  const needs = (...steps: string[]) => (sequence: { steps: readonly string[] }) => {
    let at = 0;
    for (const step of sequence.steps) if (step === steps[at]) at += 1;
    return Promise.resolve(at === steps.length);
  };
  it('keeps only the steps the fault needs, in order, and moves to the plain photo', async () => {
    const long = parseSequence('large: make it pop > Keep > Rotate > brighten it > Keep > Undo > Reload > crop to square > Keep');
    expect(formatSequence(await shrink(long, needs('brighten it', 'Keep', 'crop to square')))).toBe('plain: brighten it > Keep > crop to square');
  });
  it('keeps the photo when the fault needs it, and stops after its tries', async () => {
    const long = parseSequence('masked: make it pop > Keep > Rotate');
    expect((await shrink(long, (candidate) => Promise.resolve(candidate.photo === 'masked'))).photo).toBe('masked');
    let runs = 0;
    await shrink(long, () => { runs += 1; return Promise.resolve(false); }, 2);
    expect(runs).toBe(2);
  });
});

describe('verdict', () => {
  it('is WORSE only when the branch always fails and the base never does', () => {
    expect(verdict([true, true, true], [false, false, false])).toBe('WORSE');
    expect(verdict([true, true, true], [false, true, false])).toBe('OLDER');
    expect(verdict([true, false, true], [false, false, false])).toBe('UNSTEADY');
    expect(verdict([], [])).toBe('UNSTEADY');
  });
  it('tells two faults of one rule apart by what they happened to', () => {
    const failure = { rule: 'request refused', about: 'crop to square', detail: '', step: 1 };
    expect(signature(failure)).not.toBe(signature({ ...failure, about: 'brighten it' }));
    expect(signature(failure)).toBe(signature({ ...failure, detail: 'other words', step: 4 }));
  });
});

describe('blame', () => {
  const sequence = parseSequence('plain: brighten it > crop to square > Keep');
  const refused = { rule: 'request refused', about: 'crop to square', detail: '', step: 2 };
  const lost = { rule: 'autosave fails', about: 'after Keep: crop to square', detail: '', step: 3 };
  it('blames the branch only for a step the base gets right', () => {
    expect(failsToo([refused], lost, sequence)).toBe(false);
    expect(failsToo([{ ...refused, rule: 'Ask is locked', about: '' }], refused, sequence)).toBe(true);
    expect(failsToo([{ ...refused, step: 1 }], refused, sequence)).toBe(true);
    expect(failsToo([], refused, sequence)).toBe(false);
  });
  it('tells Undo from Redo in the walk at the end', () => {
    const redo = { rule: 'Redo is blocked', about: 'Rotate', detail: '', step: 4 };
    expect(failsToo([{ ...redo, rule: 'Undo is blocked' }], redo, sequence)).toBe(false);
    expect(failsToo([{ ...redo, about: 'Flip' }], redo, sequence)).toBe(true);
  });
  it('counts a page error once with the fault it came with', () => {
    const error = { rule: 'page error', about: 'x', detail: '', step: 3 };
    expect(apart([lost, error])).toEqual([lost]);
    expect(apart([refused, error])).toEqual([refused, error]);
  });
});

describe('comparing', () => {
  it('allows rounding after saving, never a lost mask, crop or look', () => {
    expect(sameAfterSaving({ most: 2, mean: 0.1, masks: 0 })).toBe(true);
    expect(sameAfterSaving({ most: 0, mean: 0, masks: 255 })).toBe(false);
    expect(sameAfterSaving({ most: 40, mean: 0.1, masks: 0 })).toBe(false);
    expect(sameAfterSaving({ size: '9x9 and 8x9', most: 0, mean: 0, masks: 0 })).toBe(false);
  });
  it('sees a look kept twice, but not one changed edge', () => {
    expect(keptAsDrafted({ most: 90, mean: 0.4, masks: 0 })).toBe(true);
    expect(keptAsDrafted({ most: 20, mean: 11, masks: 0 })).toBe(false);
    expect(lookTwice(['raster[exposure]', 'adjustment+mask[exposure]'])).toBe(true);
    expect(lookTwice(['raster[]', 'adjustment+mask[exposure]', 'adjustment+mask[exposure]'])).toBe(false);
  });
  it('reads only the steps that move the frame', () => {
    const crop = { kind: 'crop', leftPixels: 10 };
    expect(geometryOf([crop, { kind: 'exposure' }])).toBe(geometryOf([{ kind: 'vibrance' }, crop]));
    expect(geometryOf([crop])).not.toBe(geometryOf([{ ...crop, leftPixels: 12 }]));
  });
});
