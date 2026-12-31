import { describe, expect, it } from 'vitest';

import { clearCover } from './clearMask';
import { awayChecked } from './lineChecks';
import { outlinesOf } from './maskLines';
import { Mask } from './maskOf';
import { photoTools } from './photoTools';
import type { Picture } from './pictures';
import { standingSignsOf } from './standing';
import { withoutThing } from './found';

type Rule = (x: number, y: number) => readonly number[];
const WIDTH = 480, HEIGHT = 400, drawn = (rule: Rule): Picture => { const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4); for (let p = 0; p < WIDTH * HEIGHT; p += 1) data.set([...rule(p % WIDTH, Math.floor(p / WIDTH)), 255], p * 4); return { width: WIDTH, height: HEIGHT, left: 0, top: 0, data }; };
/** A mug with a handle: what shows through that is the ground. */
const isMug = (x: number, y: number): boolean => { const far = Math.hypot(x - 292, y - 190); return (x >= 160 && x < 280 && y >= 110 && y < 280) || (x >= 278 && far <= 50 && far >= 32); };
const grain = (x: number, y: number): number => ((x * 73 + y * 151 + x * y * 7) % 5) - 2;
/** Its shadow is darkest at its foot and runs out to the right. */
const shade = (x: number, y: number): number => { const u = Math.max(0, 160 - x, x - 290) / 60, v = Math.max(0, 262 - y, y - 280) / 26; return Math.max(0, 1 - Math.hypot(u, v)) * 0.3; };
const wall: Rule = (x, y) => [196, 200, 204].map((one) => one + grain(x, y) + x / 60);
/** Light paint is never quite even. */
const paint: Rule = (x, y) => [196, 200, 204].map((one) => one + 2 * Math.sin(x / 5 + Math.sin(y / 9) * 2) * Math.cos(y / 6) + x / 60);
const waves: Rule = (x, y) => [150, 128, 104].map((one) => one + 34 * Math.sin(x / 9 + Math.sin(y / 13) * 2) * Math.cos(y / 11) + grain(x, y));
const withMug = (ground: Rule): Picture => drawn((x, y) => (isMug(x, y) ? [222 + grain(x, y), 206, 180] : ground(x, y).map((one) => one * (1 - shade(x, y)))));
const maskIn = (photo: Picture, is: (x: number, y: number) => boolean = isMug): Mask => new Mask(photo, Uint8Array.from({ length: WIDTH * HEIGHT }, (_, p) => (is(p % WIDTH, Math.floor(p / WIDTH)) ? 255 : 0)));
/** The app fills nothing here: no way of filling fits. */
const clear = photoTools(() => Promise.resolve({ header: { refused: 'It does not fit.' }, payload: new Uint8ClampedArray() }) as never, (work) => work as never).clear;

describe('a thing that is cleared by its mask', () => {
  it('goes with its handle and with the dark at its foot', async () => {
    const photo = withMug(wall), made = await withoutThing(clear as never, photo, maskIn(photo), []), off: number[] = [];
    for (let y = 90; y < 330; y += 1) for (let x = 130; x < 400; x += 1) off.push(Math.abs(made.data[(y * WIDTH + x) * 4]! - wall(x, y)[0]!));
    expect(off.sort((a, b) => a - b)[Math.floor(off.length * 0.99)]).toBeLessThan(9);
  });
  it('has an outline round its handle, but not where another thing shows through, and a frame has none', () => {
    const photo = withMug(wall), isFrame = (x: number, y: number): boolean => x >= 100 && x < 380 && y >= 60 && y < 340 && !(x >= 125 && x < 355 && y >= 85 && y < 315);
    expect(outlinesOf(maskIn(photo))).toHaveLength(1);
    expect(outlinesOf(maskIn(photo), true)).toBeNull();
    expect(outlinesOf(maskIn(drawn((x, y) => (Math.hypot(x - 292, y - 190) < 32 && !isMug(x, y) ? [200, 40, 40] : wall(x, y)))))).toBeNull();
    expect(outlinesOf(maskIn(photo, isFrame))).toBeNull();
  });
});

describe('a place that was only filled softly', () => {
  it('is told as not cleared where the ground has a pattern, by the line and at the saving', async () => {
    const photo = withMug(waves), mask = maskIn(photo), { photo: made, wrong } = await awayChecked(photo, mask, { kept: null, wider: 4 }, (goes) => clearCover(photo, goes.data, goes.box));
    expect(wrong.join(' ')).toMatch(/It is not cleared: .*smooth smear.*`imagine`/u);
    expect(standingSignsOf(made).join(' ')).toContain('is not cleared');
  });
  it('is told where it is a dark hollow on a calm ground', async () => {
    const photo = withMug(paint), mask = maskIn(photo), { wrong } = await awayChecked(photo, mask, { kept: null, wider: 1 }, () => clearCover(photo, mask.data, mask.box, null, false));
    expect(wrong.join(' ')).toContain('dark hollow');
  });
  it('is no fault where the ground goes on, nor under a thin line', async () => {
    for (const ground of [wall, paint, waves]) {
      const photo = withMug(ground), mask = maskIn(photo), isLine = (x: number, y: number): boolean => x >= 60 && x < 420 && y >= 200 && y < 205, line = drawn((x, y) => (isLine(x, y) ? [20, 20, 20] : ground(x, y)));
      expect((await awayChecked(photo, mask, { kept: null, wider: 4 }, () => drawn(ground))).wrong).toEqual([]);
      expect(standingSignsOf(clearCover(line, maskIn(line, isLine).data, maskIn(line, isLine).box))).toEqual([]);
    }
  });
});
