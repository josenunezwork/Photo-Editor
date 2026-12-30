import { describe, expect, it } from 'vitest';

import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { missedByScript, namedOnly, spoiledIn, stillLeans } from './goalChecks';
import { goalsIn, mayHaveSteps, planOf, type Draft } from './goals';

const paint = (width: number, height: number, color: (x: number, y: number) => readonly number[]): Pixels => ({ width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, n) => color((n >> 2) % width, Math.floor((n >> 2) / width))[n % 4]!) });
/** A green card with a brown band across it, on clear ground. */
const card = (x: number, y: number): readonly number[] => (x < 0 || y < 0 || x >= 160 || y >= 120 ? [0, 0, 0, 0] : y > 70 && y < 84 ? [150, 90, 40, 255] : [120, 180, 40, 255]);
const CARD = paint(180, 140, (x, y) => card(x - 10, y - 10)), at: Box = { left: 40, top: 60, right: 200, bottom: 180 };
const laid = (over: (x: number, y: number) => readonly number[] | null = () => null, high = 120): Pixels => paint(240, 240, (x, y) => { const seen = card(x - 40, Math.floor((y - 60) * 120 / high)); return over(x, y) ?? (seen[3] ? seen : [255, 255, 255, 255]); });

describe('what a script says of a saved thing in a finished picture', () => {
  it('finds a band that was taken out of it, and nothing in one that lies there as it was, a little brighter', () => {
    expect(spoiledIn(CARD, laid(), [at])).toBeNull();
    expect(spoiledIn(CARD, { ...laid(), data: laid().data.map((one, n) => (n % 4 === 3 ? one : one + 15)) }, [at])).toBeNull();
    expect(spoiledIn(CARD, laid((x, y) => (x >= 40 && x < 200 && y > 130 && y < 144 ? [120, 180, 40, 255] : null)), [at])).toBe('changed');
  });
  it('tells a word laid over it and a squeezed one from that, and is silent about another thing', () => {
    const word: Box = { left: 60, top: 80, right: 140, bottom: 120 };
    expect(spoiledIn(CARD, laid((x, y) => (x >= 60 && x < 140 && y >= 80 && y < 120 ? [20, 20, 20, 255] : null)), [at, word])).toBe('covered');
    expect(spoiledIn(CARD, laid(undefined, 100), [{ ...at, bottom: 160 }])).toBe('squeezed');
    expect(spoiledIn(CARD, paint(240, 240, () => [40, 40, 90, 255]), [at])).toBeNull();
  });
});

describe('the goals of a wish', () => {
  const wish = 'Cut the lamp out, set it straight, put it on #F3ECDD, 1200 by 1500, and call it lamp.jpg', draft = (work: Draft['work'], check: Draft['check'] = {}): Draft => ({ what: `The ${work}.`, work, check });
  it('takes only sizes, names and colors that were said', () => {
    const answer = (check: object): string => `Here: ${JSON.stringify({ points: [{ what: 'It stands there.', work: 'picture', check }] })}`;
    expect(goalsIn(answer({ size: [1200, 1500], name: 'lamp.jpg', ground: '#F3ECDD' }), wish)![0]!.check).toEqual({ size: [1200, 1500], name: 'lamp.jpg', ground: '#f3ecdd' });
    expect(goalsIn(answer({ size: [1000, 1000], name: 'S11-09.jpg', ground: '#abcdef' }), wish)![0]!.check).toEqual({});
    const files = JSON.stringify({ points: [{ what: 'The file is called S11-09.jpg.', work: 'file', check: {} }, { what: 'It is saved as a PNG.', work: 'file', check: {} }] });
    expect(goalsIn(files, wish)!.map(({ what }) => what)).toEqual(['It is saved as a PNG.']);
    expect([goalsIn('none', wish), goalsIn('{"points": []}', wish)]).toEqual([null, null]);
  });
  it('gives turns only to a wish with real steps', () => {
    expect([mayHaveSteps(wish), mayHaveSteps('Put the lamp on white')]).toEqual([true, false]);
    expect(planOf([draft('thing'), draft('picture')])).toBeNull();
    expect(planOf([draft('thing'), draft('thing'), draft('picture')])!.map(({ turn }) => turn)).toEqual([1, 1, 3]);
    expect(planOf([draft('away'), draft('thing'), draft('thing'), draft('picture'), draft('file')])!.map(({ turn }) => turn)).toEqual([1, 2, 2, 3, 3]);
  });
  it('finds that a saved thing still leans, but not when the straight one lies beside it', () => {
    const leaning = paint(200, 200, (x, y) => { const u = (x - 100) * 0.8 + (y - 100) * 0.6, v = (y - 100) * 0.8 - (x - 100) * 0.6; return Math.abs(u) < 70 && Math.abs(v) < 35 ? [90, 60, 40, 255] : [0, 0, 0, 0]; }), saved = (name: string, { data, height, width }: Pixels) => ({ kind: 'picture' as const, name, width, height, quality: null, bytes: new Uint8Array(data) }), goals = [draft('thing', { isLevel: true })];
    expect(stillLeans(goals, [0], [saved('card.png', leaning)])[0]!.why).toMatch(/still leans: .* by -?37 degrees/u);
    expect(stillLeans(goals, [0], [saved('card-cut.png', leaning), saved('card.png', CARD)])).toEqual([]);
  });
  it('finds pictures that are only spoken of', () => {
    const saved = ['out/scarf teal.png'].map((name) => ({ kind: 'picture' as const, name, width: 2, height: 2, quality: null, bytes: new Uint8Array(16) }));
    expect(namedOnly('Saved scarf-olive.png and teal.png. The photo S24-08.jpg is unchanged; scarf-olive.png stands on y 1956.5.', saved, ['S24-08.jpg'])).toEqual(['scarf-olive.png']);
  });
  it('holds finished files against size, name and ground', () => {
    const goals = [draft('picture', { size: [240, 240], name: 'lamp.jpg', ground: '#ffffff' })], file = (name: string, { data, height, width }: Pixels) => [{ kind: 'picture' as const, name, width, height, quality: null, bytes: new Uint8Array(data) }];
    expect(missedByScript(goals, [0], file('out/lamp.jpg', laid()))).toEqual([]);
    expect(missedByScript(goals, [0], file('lamp.jpg', paint(200, 240, () => [255, 255, 255, 255])))[0]!.why).toContain('“lamp.jpg” is 200 × 240 px and not 240 × 240 px');
    expect(missedByScript(goals, [0], file('lamp.jpg', paint(240, 240, () => [240, 240, 240, 255])))[0]!.why).toContain('is not #ffffff at its edges');
  });
});
