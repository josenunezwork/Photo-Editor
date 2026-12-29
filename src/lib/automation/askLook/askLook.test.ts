import { describe, expect, it } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import { doneNote } from './done';
import { lookAt } from './look';
import { signsOf } from './signs';

type Color = readonly [number, number, number, number?];
function drawn(width: number, height: number, at: (x: number, y: number) => Color): Pixels {
  const out = blank(width, height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const [r, g, b, a = 255] = at(x, y); out.data.set([r, g, b, a], (y * width + x) * 4); }
  return out;
}
const kinds = (before: Pixels | null, after: Pixels): string[] => [...new Set(signsOf(before, after).map(({ kind }) => kind))].sort();
const WALL: Color = [230, 230, 230], RED: Color = [200, 30, 30];
/** A soft shadow around 150,150: darkest in the middle, gone at 90 pixels. */
const shadow = (x: number, y: number): Color => { const by = Math.round(80 * Math.max(0, 1 - Math.hypot(x - 150, y - 150) / 90)); return [230 - by, 230 - by, 230 - by]; };

describe('where a finished picture may be bad', () => {
  it('sees the ring that stays when a soft shadow is taken out by a limit, and none when it is gone', () => {
    const before = drawn(300, 300, shadow);
    expect(kinds(before, drawn(300, 300, (x, y) => { const one = shadow(x, y); return one[0] < 214 ? WALL : one; }))).toContain('edge');
    expect(kinds(before, drawn(300, 300, () => WALL))).toEqual([]);
  });
  it('sees the rest of a stroke', () => {
    const isStroke = (x: number, y: number): boolean => x >= 140 && x < 152 && y >= 40 && y < 260;
    expect(kinds(drawn(300, 300, (x, y) => (isStroke(x, y) ? RED : WALL)), drawn(300, 300, (x, y) => (isStroke(x, y) && y > 210 ? RED : WALL)))).toContain('rest');
  });
  it('sees old ground on the rim of a cut-out, and a strip along a side of a cut', () => {
    const far = (x: number, y: number): number => Math.hypot(x - 150, y - 150), before = drawn(300, 300, (x, y) => (far(x, y) < 100 ? [20, 120, 130] : [255, 255, 255]));
    expect(kinds(before, drawn(300, 300, (x, y) => (far(x, y) < 100 ? [20, 120, 130] : far(x, y) < 102 ? [255, 255, 255] : [0, 0, 0, 0])))).toEqual(['rim']);
    expect(kinds(before, drawn(300, 300, (x, y) => (far(x, y) < 100 ? [20, 120, 130] : [0, 0, 0, 0])))).toEqual([]);
    expect(kinds(before, drawn(200, 200, (x, y) => (y > 196 ? [255, 255, 255] : [150, 120 + x % 9, 90])))).toEqual(['strip']);
  });
});

it('looks at all that was laid on a picture, in more than one question, and is sure only when each is answered', async () => {
  const now = drawn(1600, 400, (x) => (x % 200 < 100 ? RED : WALL)), laid = Array.from({ length: 8 }, (_, n) => ({ left: n * 200, top: 100, right: n * 200 + 100, bottom: 300 })), asked: number[] = [];
  const answer = (count: number, back: number): string => JSON.stringify({ places: Array.from({ length: count }, (_, n) => ({ see: 'a thing', back: n === back, why: 'It floats.' })), whole: { see: '', back: back >= 0, why: 'Not even.' } });
  const look = (say: (count: number) => string): ReturnType<typeof lookAt> => lookAt('Set them in a row.', { name: 'row.png', now, before: null, given: null, known: '', laid }, ({ pictures }) => { asked.push(pictures.length - 1); return Promise.resolve(say(pictures.length - 1)); });
  const { doubts } = await look((count) => answer(count, 1));
  expect([asked, doubts?.map(({ place, why }) => [place?.box.left ?? null, why])]).toEqual([[6, 2], [[160, 'It floats.'], [null, 'Not even.'], [1360, 'It floats.']]]);
  expect((await look((count) => (count === 2 ? 'Fine.' : answer(count, -1)))).doubts).toBeNull();
});

describe('what a “Done” rests on', () => {
  const wall = drawn(300, 300, () => WALL), given = drawn(300, 300, shadow), finished = { name: 'a-clean.png', now: wall, before: given, given: null, known: '' };
  it('never calls a picture checked when no clear answer came', async () => {
    const looked = await lookAt('Take the shadow away.', finished, () => Promise.resolve('It is fine.'));
    expect(looked.doubts).toBeNull();
    const note = doneNote({ given: ['a.jpg', 'b.jpg', 'c.jpg'], made: [{ name: 'a-clean.png', from: 'a.jpg', change: '' }], opened: new Set(['a.jpg', 'b.jpg']), looks: [looked], pictures: ['a-clean.png'], madeAnew: false });
    expect(note.words).toBe('Not checked closely: a-clean.png.\nRead and left as they were: b.jpg.\nNot opened: c.jpg.');
  });
  it('hands on a doubt with its close pair', async () => {
    const looked = await lookAt('Take the shadow away.', finished, () => Promise.resolve('{"places":[{"see":"a ring","back":true,"why":"A ring is left."}],"whole":{"see":"","back":true,"why":"Not clean."}}'));
    const note = doneNote({ given: ['a.jpg'], made: [{ name: 'a-clean.png', from: 'a.jpg', change: '' }], opened: new Set(['a.jpg']), looks: [looked], pictures: ['a-clean.png'], madeAnew: false });
    expect(note.doubts).toHaveLength(1);
    expect(note.doubts[0]!.picture!.width).toBeGreaterThan(300);
    expect(note.words).toBe('Please look at a-clean.png: A ring is left.');
  });
});
