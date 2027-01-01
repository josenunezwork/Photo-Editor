import { describe, expect, it } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';

import { colorsAskedFor, isLaterBetter, type LaterAsk } from './better';

type Color = readonly [number, number, number];
const GRAY: Color = [200, 200, 200];
/** A square on an even ground. */
const square = (color: Color, spot: Color = color): Pixels => {
  const out = blank(300, 300);
  for (let y = 0; y < 300; y += 1) for (let x = 0; x < 300; x += 1) out.data.set([...(x < 80 || x > 220 || y < 80 || y > 220 ? GRAY : x < 120 && y < 120 ? spot : color), 255], (y * 300 + x) * 4);
  return out;
};
const black: Color = [20, 20, 22], red: Color = [190, 40, 40], middle: Color = [120, 120, 122];
const task = (more: Partial<LaterAsk>, ...answers: readonly (string | Error)[]) => {
  const left = [...answers], asked: number[] = [];
  return { asked, ask: { wish: 'Clean its corner', before: square(red, middle), standing: square(red, black), later: square(red), signal: new AbortController().signal, eye: (_page, said) => { asked.push(said.filter((one) => one.is === 'picture').length); const one = left.shift() ?? ''; return one instanceof Error ? Promise.reject(one) : Promise.resolve({ text: one, usd: 0.005 }); }, ...more } satisfies LaterAsk };
};
const says = (better: string): string => JSON.stringify({ A: 'a dark corner', B: 'nothing', better });

describe('a later state', () => {
  it('loses its place when both looks do not call it better, and not by the no of one alone', async () => {
    const both = task({}, says('B'), says('A'));
    expect(await isLaterBetter(both.ask)).toMatchObject({ better: true, usd: 0.01 });
    expect(both.asked).toHaveLength(2);
    // The same letter twice is a look that goes by the order, and says nothing against either.
    expect(await isLaterBetter(task({}, says('B'), says('B')).ask)).toMatchObject({ better: true });
    expect(await isLaterBetter(task({}, says('same'), says('A')).ask)).toMatchObject({ better: true });
    expect(await isLaterBetter(task({}, says('A'), says('B')).ask)).toMatchObject({ better: false, why: expect.stringContaining('a dark corner') as string });
    expect(await isLaterBetter(task({}, says('same'), says('same')).ask)).toMatchObject({ better: false });
  });
  it('was not compared when a look gave no answer, when nothing differs or when the sizes do', async () => {
    expect((await isLaterBetter(task({}, new NoAnswer('gone'), says('A')).ask)).better).toBeNull();
    expect((await isLaterBetter(task({}, 'I cannot say', says('A')).ask)).better).toBeNull();
    const same = task({ later: square(red, black) }), other = task({ later: blank(300, 200) });
    expect([(await isLaterBetter(same.ask)).better, (await isLaterBetter(other.ask)).better, same.asked.length, other.asked.length]).toEqual([null, null, 0, 0]);
  });
  it('is not weighed any more once the person stopped', async () => {
    const stop = new AbortController(), { ask } = task({ signal: stop.signal, eye: () => { stop.abort(); return Promise.reject(new Error('stopped')); } });
    await expect(isLaterBetter(ask)).rejects.toThrow();
  });
  it('loses, for nothing, when it lost the color that was asked for', async () => {
    const gray = task({ wish: 'The lid in black', before: square(red), standing: square(black), later: square(middle) });
    expect(await isLaterBetter(gray.ask)).toMatchObject({ better: false, usd: 0 });
    expect(gray.asked).toHaveLength(0);
  });
  it('may bring the color that was asked for', async () => {
    const { ask, asked } = task({ wish: 'The lid in black', before: square(red), standing: square(red, black), later: square(black) }, says('B'), says('A'));
    expect(await isLaterBetter(ask)).toMatchObject({ better: true });
    expect(asked).toHaveLength(2);
  });
  it('reads a color that is wished for, not one that only names the thing', () => {
    expect([colorsAskedFor('The mug in #EDE6D8').length, colorsAskedFor('Take the black lid away').length, colorsAskedFor('Make it black and white').length]).toEqual([1, 0, 0]);
  });
});
