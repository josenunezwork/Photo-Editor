import { describe, expect, it } from 'vitest';

import { foundIn, foundThings } from './found';
import { edgeShare } from './inBox';
import { Mask } from './maskOf';
import { photoChains, type ChainCommands } from './photoChain';
import { recolor } from './recolor';
import type { Picture } from './pictures';

const W = 300, H = 240, inBox = (x: number, y: number): boolean => x >= 90 && x < 210 && y >= 70 && y < 180;
const photo = (): Picture => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.set(inBox(x, y) ? [230, 226, 214] : [70, 84, 96], (y * W + x) * 4); return { width: W, height: H, data, left: 0, top: 0 }; };
const box = (off = 0): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => (inBox(p % W + off, Math.floor(p / W)) ? 255 : 0));
function kit(): { readonly said: string[] } & ReturnType<typeof foundThings> {
  const one = photo(), said: string[] = [];
  return { said, ...foundThings({ given: ['mug.jpg'], keptNames: ['found1', 'found2', 'other'], readPicture: () => Promise.resolve(one), kept: (name) => Promise.resolve(new Mask(one, name === 'found1' ? box() : Uint8Array.from(box(), (value, p) => (Math.floor(p / W) < 100 ? value : 0)))), print: (line) => { said.push(line); }, newGround: () => one, clear: null }) };
}
const at = ({ data }: Picture, x: number, y: number): number[] => [...data.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];

describe('things that are found already', () => {
  it('colors one by its number, and leaves what stays and the ground as they were', async () => {
    const { found, last } = kit(), made = await found[1]!.color('#7C1F2B', { keep: [2] });
    expect(at(made, 150, 150)[0]!).toBeGreaterThan(at(made, 150, 150)[1]! + 50);
    expect(at(made, 150, 85)).toEqual([230, 226, 214]);
    expect(at(made, 20, 20)).toEqual([70, 84, 96]);
    // A program that hands nothing back still has its last step kept.
    expect(await last()).toBe(made);
  });

  it('keeps what a color names that is too near the thing\'s own for a border in one pixel: beige cloth on green', async () => {
    const inCloth = (x: number, y: number): boolean => inBox(x, y) && x > 150, one: Picture = { ...photo(), data: new Uint8ClampedArray(W * H * 4).fill(255) };
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) one.data.set(inCloth(x, y) ? [182, 166, 148] : inBox(x, y) ? [118, 124, 104] : [240, 240, 240], (y * W + x) * 4);
    const { found } = foundThings({ given: ['sofa.jpg'], keptNames: ['found1'], readPicture: () => Promise.resolve(one), kept: () => Promise.resolve(new Mask(one, box())), print: () => {}, neverOut: () => false } as never), made = await found[1]!.color('#A6492F', { keep: ['#c8b79a'] });
    expect(at(made, 180, 120)).toEqual([182, 166, 148]);
    expect(at(made, 120, 120)[0]!).toBeGreaterThan(at(made, 120, 120)[1]! + 40);
  });

  it('takes one away, and the ground goes on where it was', async () => {
    const { found } = kit(), made = await found[1]!.away();
    for (const [x, y] of [[150, 120], [92, 72], [207, 177]] as const) expect(Math.max(...at(made, x, y).map((value, c) => Math.abs(value - [70, 84, 96][c]!)))).toBeLessThan(4);
  });

  it('is taken as it is by a line for the whole photo, by its number too, one step after the other', async () => {
    const { found } = kit(), saved: [string, Picture][] = [], one = photo();
    const { end, names } = photoChains({ files: { photos: ['mug.jpg'] }, readPicture: () => Promise.resolve(one), savePicture: (made: Picture, name: string) => { saved.push([name, made]); }, recolor, found, clear: (of: Picture, what: Mask, { keep }: { keep?: Mask } = {}) => { const data = of.data.slice(); for (let p = 0; p < what.data.length; p += 1) if (what.data[p]! > 127 && !(keep && keep.data[p]! > 127)) data.set(of.data.subarray((150 * W + 150) * 4, (150 * W + 150) * 4 + 3), p * 4); return { ...of, data }; } } as unknown as ChainCommands, () => undefined, 'result');
    names.photo.find(found[1]!).color('#7C1F2B', { keep: 2 }).away(found[2]!);
    await end(() => false);
    const [[name, made]] = saved as [[string, Picture]];
    expect(name).toBe('result');
    expect(at(made, 150, 150)[0]!).toBeGreaterThan(at(made, 150, 150)[1]! + 50);
    expect([at(made, 150, 85), at(made, 20, 20)]).toEqual([at(made, 150, 150), [70, 84, 96]]);
  });

  it('says which numbers there are, and what to do for what is not among them', () => {
    const { found } = kit();
    expect(() => found[7]).toThrow(/go from 1 to 2[^]*find\(\[left/u);
    expect(found).toHaveLength(2);
  });

  it('gives the right numbers for a box that was typed in pixels of the view, and only for such a one', async () => {
    const wide = 1600, high = 1200, data = new Uint8ClampedArray(wide * high * 4).fill(255), said: string[] = [], print = (line: string): void => { said.push(line); };
    for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) data.set(x >= 800 && x < 1280 && y >= 640 && y < 1040 ? [230, 226, 214] : [70, 84, 96], (y * wide + x) * 4);
    const large: Picture = { width: wide, height: high, data, left: 0, top: 0 };
    // The view shows 1000 of the 1600: the thing lies at 500, 400 there.
    await expect(foundIn(large, [490, 390, 810, 660], null, print)).rejects.toThrow(/nothing in that box differs[^]*1600 × 1200[^]*at 63 %[^]*\[784, 624, 1296, 1056\][^]*all other places/u);
    await expect(foundIn(large, [100, 100, 300, 300], null, print)).rejects.toThrow(/a spot on it\.$/u);
    await foundIn(large, [784, 624, 1296, 1056], null, print);
    expect(said).toEqual([expect.stringMatching(/^find: [^]*on an edge of the photo\.$/u)]);
  });
  it('says so when what it found has the color of the ground: the opening of a ring', async () => {
    const one = photo(), said: string[] = [], print = (line: string): void => { said.push(line); };
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (Math.hypot(x - 150, y - 125) < 30) one.data.set([70, 84, 96], (y * W + x) * 4);
    await foundIn(one, [150, 125], null, print);
    await foundIn(one, [80, 60, 222, 192], null, print);
    expect(said.map((line) => line.includes('the color of the ground'))).toEqual([true, false]);
  });
  it('finds a thing by a box and by a spot, and says how sure that is', async () => {
    const { find, said } = kit();
    for (const place of [[80, 60, 222, 192], [150, 120]]) { const mask = await find(place).mask; expect(Math.abs(mask.size - 120 * 110)).toBeLessThan(700); }
    expect(said).toHaveLength(2);
    expect(said[0]).toMatch(/find: a thing of [a-z ]+ at \d/u);
    await expect(find([[1, 2], [3, 4], [5, 6]]).mask).rejects.toThrow('a box around the thing');
  });

  it('knows a thing that has a number when a box around it names its own color, and looks anew for any other color or place', async () => {
    const { find, said } = kit();
    expect((await find([98, 60, 216, 172], '#e0dccf').mask).size).toBe(120 * 110);
    expect(said).toEqual(['find: that is found[1] and found[2].']);
    for (const [place, color] of [[[85, 66, 214, 185], '#1f4fae'], [[85, 66, 150, 185], '#e0dccf']] as const) await find(place, color).mask.catch(() => null);
    expect(said.filter((line) => line.startsWith('find: that is'))).toHaveLength(1);
  });

  it('takes the dark at its foot along, and leaves what was found beside it as it was, though nobody named it', async () => {
    const one = photo(), beside = (x: number, y: number): boolean => x >= 212 && x < 260 && y >= 90 && y < 180, foot = (x: number, y: number): boolean => x >= 95 && x < 205 && y >= 180 && y < 184;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (beside(x, y)) one.data.set([170, 40, 60], (y * W + x) * 4); else if (foot(x, y)) one.data.set([20, 22, 26], (y * W + x) * 4);
    const covers = [box(), Uint8Array.from({ length: W * H }, (_, p) => (beside(p % W, Math.floor(p / W)) ? 255 : 0))];
    const { found } = foundThings({ given: ['a.jpg'], keptNames: ['found1', 'found2'], readPicture: () => Promise.resolve(one), kept: (name) => Promise.resolve(new Mask(one, covers[Number(name.slice(-1)) - 1]!)), print: () => undefined, newGround: () => one, clear: null }), made = await found[1]!.away();
    for (const [x, y] of [[150, 120], [150, 177], [150, 182]] as const) expect(Math.max(...at(made, x, y).map((value, c) => Math.abs(value - [70, 84, 96][c]!)))).toBeLessThan(12);
    for (const [x, y] of [[212, 120], [240, 150]] as const) expect(at(made, x, y)).toEqual([170, 40, 60]);
  });

  it('lays a rim that is a little off along the edge in the photo', async () => {
    const one = photo(), { found } = foundThings({ given: ['a.jpg'], keptNames: ['found1'], readPicture: () => Promise.resolve(one), kept: () => Promise.resolve(new Mask(one, box(2))), print: () => undefined, newGround: () => one, clear: null }), mask = await found[1]!.rim(4).mask;
    expect([mask.data[120 * W + 91], mask.data[120 * W + 206], mask.data[120 * W + 86], mask.data[120 * W + 213]].map((value) => value! > 127)).toEqual([true, true, false, false]);
    expect(edgeShare(one, mask.data, mask.box)).toBeGreaterThan(0.9);
  });
});
