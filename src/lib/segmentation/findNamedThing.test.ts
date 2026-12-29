import { describe, expect, it } from 'vitest';

import { findNamedThing, readThingName, type LookForWords, type WordOutline } from './findNamedThing';

const W = 40, H = 20;
/** An outline of the pixels x0..x1, y0..y1. */
const box = (x0: number, y0: number, x1: number, y1: number, score = 0.95): WordOutline => {
  const alpha = new Uint8Array(W * H);
  for (let y = y0; y < y1; y += 1) alpha.fill(255, y * W + x0, y * W + x1);
  return { alpha, score };
};
const finder = (known: Readonly<Record<string, readonly WordOutline[]>>): LookForWords => async words => ({ outlines: known[words] ?? [] });
const find = (name: string, known: Readonly<Record<string, readonly WordOutline[]>>, takesOut = false) => findNamedThing(name, finder(known), { width: W, height: H, takesOut });
const lefts = (thing: Awaited<ReturnType<typeof find>>) => thing?.places.map(({ box: { left } }) => left * W);

describe('findNamedThing', () => {
  it('goes on only with the one thing that fits and is sure', async () => {
    expect(await find('the spoon', { spoon: [box(2, 2, 8, 8)] })).toMatchObject({ found: 'one', places: [{ sure: 0.95, box: { left: 2 / W } }] });
    expect((await find('the spoon', { spoon: [box(2, 2, 8, 8, 0.55)] }))?.found).toBe('ask');
    expect(await find('the spoon', {})).toEqual({ found: 'none', places: [] });
  });

  it('asks where two fit, and tells them apart by the side that was said', async () => {
    const bottle = [box(4, 2, 10, 18), box(24, 2, 30, 18)];
    expect((await find('the bottle', { bottle }))?.found).toBe('ask');
    expect(await find('the bottle on the right', { bottle })).toMatchObject({ found: 'one', places: [{ box: { left: 24 / W } }] });
    expect(lefts(await find('the left bottle', { bottle }))).toEqual([4]);
    // The finder's own reading of the words says the other one: that is a doubt, not an answer.
    expect((await find('the bottle on the right', { bottle, 'bottle on the right': [bottle[0]!] }))?.found).toBe('ask');
  });

  it('never takes the large one for the small one that is to go', async () => {
    const person = [box(10, 0, 30, 20), box(2, 2, 4, 5, 0.8)];
    expect(lefts(await find('the person', { person }))).toEqual([10]);
    expect((await find('the person', { person }, true))?.found).toBe('ask');
    expect(lefts(await find('the person in the back', { person }, true))).toEqual([2]);
    expect(lefts(await find('the people in the back', { people: person }, true))).toEqual([2]);
  });

  it('takes all of several, the whole of a thing, and what a thing carries', async () => {
    expect((await find('the crumbs', { crumbs: [box(2, 2, 3, 3), box(8, 8, 9, 9)] }))?.places).toMatchObject([{ box: { left: 2 / W, right: 9 / W } }]);
    expect((await find('the candle', { candle: [box(10, 4, 16, 6), box(8, 4, 18, 18, 0.8)] }))?.places).toMatchObject([{ box: { left: 8 / W } }]);
    const known = { person: [box(10, 6, 16, 20)], umbrella: [box(6, 2, 20, 6)] };
    expect((await find('the person with the umbrella', known, true))?.places[0]?.box).toMatchObject({ left: 6 / W, top: 2 / H, bottom: 1 });
  });

  it('says nothing where there is no finder, and stops when it is told to', async () => {
    expect(await findNamedThing('the spoon', async () => null, { width: W, height: H })).toBeNull();
    const stop = new AbortController();
    await expect(findNamedThing('the spoon', async () => { stop.abort(); return { outlines: [] }; }, { width: W, height: H, signal: stop.signal })).rejects.toThrow();
  });
});

it('reads a name with its place', () => {
  expect(readThingName('your bottle on the left')).toMatchObject({ noun: 'bottle', side: 'left', beside: null });
  expect(readThingName('the box behind the shoe')).toMatchObject({ noun: 'box', side: null, beside: 'shoe' });
  expect(readThingName('the glasses')).toMatchObject({ noun: 'glasses', isMany: false });
  expect(readThingName('the')).toMatchObject({ noun: 'the' });
});
