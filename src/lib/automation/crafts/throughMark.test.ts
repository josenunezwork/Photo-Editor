import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { throughMark } from './throughMark';

const SIZE = 160;
type Paint = (x: number, y: number) => readonly number[];
const picture = (paint: Paint): Pixels => {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) data.set([...paint(x, y), 255], (y * SIZE + x) * 4);
  return { width: SIZE, height: SIZE, data };
};
const isRivet = (x: number, y: number, atX: number, atY: number): boolean => (x - atX) ** 2 + (y - atY) ** 2 <= 16;
/** A gray door in slanting light, with a rivet every 24 pixels. */
const door = ({ added, lost }: { added?: readonly [number, number]; lost?: readonly [number, number] } = {}): Paint => (x, y) => {
  const atX = Math.floor(x / 24) * 24 + 12, atY = Math.floor(y / 24) * 24 + 12, isLost = lost?.[0] === atX && lost[1] === atY;
  const light = 90 + x * 0.5 + y * 0.3 - ((isRivet(x, y, atX, atY) && !isLost) || (added && isRivet(x, y, ...added)) ? 50 : 0);
  return [light, light + 3, light + 8];
};
/** A square mark with a hole in it, like a letter. */
const isMark = (x: number, y: number): boolean => x >= 30 && x < 130 && y >= 30 && y < 130 && !(x >= 70 && x < 90 && y >= 70 && y < 90);
const under = (ink: readonly number[], alpha: number): Paint => (x, y) => door()(x, y).map((value, c) => (isMark(x, y) ? value * (1 - alpha) + ink[c]! * alpha : value));
/** The drawing of an image model is never the same to the byte. */
const drawn = (paint: Paint): Pixels => picture((x, y) => paint(x, y).map((value) => value + (x * 7 + y * 13) % 3 - 1));
const worst = (one: Pixels, other: Pixels): number => one.data.reduce((most, value, at) => Math.max(most, Math.abs(value - other.data[at]!)), 0);

const RED = [200, 30, 40], WHITE = [255, 255, 255], truth = picture(door());

describe('throughMark', () => {
  it('brings back the rivet that the drawing left out under a colored mark', () => {
    const wrong = drawn(door({ lost: [60, 60] })), got = throughMark(picture(under(RED, 0.6)), wrong);
    if (!got.ok) throw new Error(got.why);
    expect(worst(wrong, truth)).toBeGreaterThan(45);
    expect(worst(got.pixels, truth)).toBeLessThan(6);
    expect(got.alpha).toBeCloseTo(0.6, 1);
    expect(got.at.some(({ bottom, left, right, top }) => left <= 60 && right > 60 && top <= 60 && bottom > 60)).toBe(true);
  });

  it('takes away a rivet that the drawing made up', () => {
    const wrong = drawn(door({ added: [48, 48] })), got = throughMark(picture(under(RED, 0.6)), wrong);
    if (!got.ok) throw new Error(got.why);
    expect(worst(wrong, truth)).toBeGreaterThan(45);
    expect(worst(got.pixels, truth)).toBeLessThan(6);
  });

  it('does not take a lost gray rivet under white ink for thinner ink', () => {
    const got = throughMark(picture(under(WHITE, 0.5)), drawn(door({ lost: [60, 60] })));
    if (!got.ok) throw new Error(got.why);
    expect(worst(got.pixels, truth)).toBeLessThan(6);
  });

  it('leaves a right drawing as it is, to the byte', () => {
    const right = drawn(door()), got = throughMark(picture(under(RED, 0.6)), right);
    if (!got.ok) throw new Error(got.why);
    expect(got.at).toEqual([]);
    expect(worst(got.pixels, right)).toBe(0);
  });

  it('refuses a solid sticker, under which nothing can be seen', () => {
    expect(throughMark(picture(under(RED, 1)), drawn(door()))).toEqual({ ok: false, why: 'solid' });
  });
});
