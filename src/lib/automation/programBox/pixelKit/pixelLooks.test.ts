import { describe, expect, it } from 'vitest';

import { shadow } from '@/lib/automation/programBox/kit/castShadow';
import { maskOf } from '@/lib/automation/programBox/kit/maskOf';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';

import { LOOKS, LOOKS_ALSO } from './pixelLooks';

type Pixel = readonly [number, number, number, number];
const RED: Pixel = [255, 0, 0, 255], BLUE: Pixel = [0, 0, 255, 255], CLEAR: Pixel = [0, 0, 0, 0], gray = (light: number, cover = 255): Pixel => [light, light, light, cover];
const pic = (width: number, height: number, pixels: readonly Pixel[], left = 0, top = 0): Picture => ({ width, height, left, top, data: new Uint8ClampedArray(pixels.flat()) });
const all = (many: number, pixel: Pixel): Pixel[] => Array.from({ length: many }, () => pixel);
/** The pixels of a picture, row by row. */
const pixelsOf = ({ data }: Picture): number[][] => Array.from({ length: data.length / 4 }, (_, p) => [...data.subarray(p * 4, p * 4 + 4)]);
const lights = (picture: Picture): number[] => pixelsOf(picture).map(([light]) => light!), covers = (picture: Picture): number[] => pixelsOf(picture).map((pixel) => pixel[3]!);
/** One value of a picture at a place between its pixels; past an edge that edge goes on. */
function valueAt({ data, height, width }: Picture, channel: number, x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), read = (px: number, py: number): number => data[(Math.min(height - 1, Math.max(0, py)) * width + Math.min(width - 1, Math.max(0, px))) * 4 + channel]!;
  return (read(x0, y0) * (1 - x + x0) + read(x0 + 1, y0) * (x - x0)) * (1 - y + y0) + (read(x0, y0 + 1) * (1 - x + x0) + read(x0 + 1, y0 + 1) * (x - x0)) * (y - y0);
}

describe('a mirror image, shadows and cuts', () => {
  it('lays the mirror image below the lowest solid row, fading out, and grows the picture downwards', () => {
    const made = LOOKS.reflection(pic(1, 2, [RED, BLUE], 7, 9), { length: 1, strength: 0.5 });
    expect(made).toMatchObject({ width: 1, height: 4, left: 7, top: 9 });
    expect(pixelsOf(made)).toEqual([[255, 0, 0, 255], [0, 0, 255, 255], [0, 0, 255, 128], [255, 0, 0, 64]]);
    // A clear row at the foot is not mirrored: the image begins where the thing ends, a gap lower when one is asked for.
    expect(pixelsOf(LOOKS.reflection(pic(1, 3, [RED, BLUE, CLEAR]), { length: 1, strength: 1, gap: 1 }))).toEqual([[255, 0, 0, 255], [0, 0, 255, 255], [0, 0, 0, 0], [0, 0, 255, 255], [255, 0, 0, 128]]);
    const soft = covers(LOOKS.reflection(pic(3, 2, [CLEAR, RED, CLEAR, CLEAR, RED, CLEAR]), { length: 1, strength: 1, blur: 1 }));
    expect(soft[6]).toBeGreaterThan(0);
    expect(soft[7]).toBeLessThan(255);
  });
  /** A thing of which each column goes from the top down to `under(x)`. */
  const standing = (width: number, height: number, under: (x: number) => number): Picture => pic(width, height, Array.from({ length: width * height }, (_, p) => (Math.floor(p / width) < under(p % width) ? RED : CLEAR)));
  /** The columns where the mirror image goes on right below the thing. */
  const touching = (of: Picture, under: (x: number) => number): number[] => { const made = LOOKS.reflection(of, { strength: 1 }), all = covers(made); return Array.from({ length: of.width }, (_, x) => x).filter((x) => all[under(x) * made.width + x]! > 200); };
  it('begins along the whole round of a foot, under every leg, and only under the middle of a ball', () => {
    const mug = (x: number): number => 60 + Math.round(16 * Math.sqrt(Math.max(0, 1 - ((x - 49.5) / 50) ** 2)));
    expect(touching(standing(100, 80, mug), mug).length).toBeGreaterThan(90);
    // The hind legs of a chair end higher in the photo, and stand on the same floor.
    const chair = (x: number): number => (x < 8 || x >= 92 ? 100 : x >= 30 && x < 38 ? 88 : 40), under = touching(standing(100, 104, chair), chair);
    expect([3, 34, 96].every((x) => under.includes(x))).toBe(true);
    expect(under).not.toContain(60);
    const ball = (x: number): number => 50 + Math.round(50 * Math.sqrt(Math.max(0, 1 - ((x - 49.5) / 50) ** 2))), low = touching(standing(100, 104, ball), ball);
    expect(low).toContain(50);
    expect(low.length).toBeLessThan(50);
  });
  it('refuses a strength that is none, an option that it does not have, and a picture with nothing in it', () => {
    expect(() => LOOKS.reflection(pic(1, 1, [RED]), { strength: 2 })).toThrow('reflection(picture, {strength}) goes from 0 to 1, not 2. 0.35 is a polished table, 1 a mirror.');
    expect(() => LOOKS.reflection(pic(1, 1, [RED]), { opacity: 0.5 } as never)).toThrow('reflection(picture, {strength, length, gap, blur}) knows no opacity: take one of these or leave it out.');
    expect(() => LOOKS.reflection(pic(1, 1, [RED]), 0.5 as never)).toThrow('reflection(picture, {strength, length, gap, blur}) takes its options in braces, not 0.5.');
    expect(() => LOOKS.reflection(pic(1, 1, [CLEAR]))).toThrow('This picture is empty: there is nothing to mirror.');
  });

  it('gives the shadow of the kit itself, pixel for pixel, also of a thing that fills only a part of its picture', () => {
    const thing = pic(6, 10, all(60, gray(10)), 5, 7), own = shadow(thing), made = LOOKS.contactShadow(thing);
    expect(made).toMatchObject({ width: own.width, height: own.height, left: own.left, top: own.top });
    expect(made.data).toEqual(own.data);
    const wide = pic(8, 12, Array.from({ length: 96 }, (_, p) => (p % 8 < 6 && p >= 16 ? gray(10) : CLEAR)), 5, 5);
    expect(LOOKS.contactShadow(wide)).toMatchObject({ width: own.width, height: own.height, left: own.left, top: own.top });
    expect(LOOKS.contactShadow(thing, { on: 'wall', strength: 0.3 }).data).toEqual(shadow(thing, { on: 'wall', strength: 0.3 }).data);
  });
  it('lays that shadow flatter or farther back about the line the thing stands on, and makes it softer', () => {
    const thing = pic(6, 10, all(60, gray(10)), 5, 7), own = LOOKS.contactShadow(thing), far = LOOKS.contactShadow(thing, { squash: 0.32 }), soft = LOOKS.contactShadow(thing, { soft: 4 }), foot = 17;
    expect(foot - far.top).toBe((foot - own.top) * 2);
    expect(far.height).toBe(own.height * 2);
    expect(Math.max(...covers(soft))).toBeLessThan(Math.max(...covers(own)));
    expect(soft.width).toBeGreaterThan(own.width);
  });
  it('refuses a ground that is none, and a squash on a wall', () => {
    expect(() => LOOKS.contactShadow(pic(1, 1, [RED]), { on: 'ceiling' as never })).toThrow("contactShadow(picture, {on}) is 'floor' or 'wall', not 'ceiling'.");
    expect(() => LOOKS.contactShadow(pic(1, 1, [RED]), { on: 'wall', squash: 0.3 })).toThrow("contactShadow(picture, {squash}) is how flat a shadow lies on a floor: leave it out with on: 'wall'.");
    expect(() => LOOKS.contactShadow(pic(1, 1, [RED]), { squash: 3 })).toThrow('contactShadow(picture, {squash}) goes from 0.02 to 1, not 3. It is how far back the shadow reaches, in shares of the height of what throws it: by itself 0.16.');
  });

  it('stretches a flat shadow away from what is painted, and grows the picture to the side it falls to', () => {
    const made = LOOKS.longShadow(pic(3, 3, [RED, ...all(8, CLEAR)]), { angle: 45, length: 2 * Math.SQRT2 });
    expect(made).toMatchObject({ width: 5, height: 5, left: 0, top: 0 });
    expect(pixelsOf(made).map((pixel, p) => (pixel[3] ? [p % 5, Math.floor(p / 5), ...pixel] : [])).filter((pixel) => pixel.length)).toEqual([[0, 0, 255, 0, 0, 255], [1, 1, 0, 0, 0, 64], [2, 2, 0, 0, 0, 64]]);
    expect(pixelsOf(LOOKS.longShadow(pic(2, 1, [RED, CLEAR]), { angle: 0, length: 2, opacity: 1, color: '#00f' }))).toEqual([[255, 0, 0, 255], [0, 0, 255, 255], [0, 0, 255, 255], [0, 0, 0, 0]]);
    const toLeft = LOOKS.longShadow(pic(2, 1, [CLEAR, RED], 10, 0), { angle: 180, length: 2, opacity: 0.5 });
    expect(toLeft.left).toBe(8);
    expect(pixelsOf(toLeft)).toEqual([[0, 0, 0, 0], [0, 0, 0, 128], [0, 0, 0, 128], [255, 0, 0, 255]]);
  });
  it('shows the shadow only beside the thing in a pixel that the thing half covers, and sweeps a round thing into a round-ended bar', () => {
    const half: Pixel = [255, 0, 0, 128];
    expect(pixelsOf(LOOKS.longShadow(pic(3, 1, [CLEAR, half, RED]), { angle: 0, length: 1, opacity: 1 })).slice(0, 3)).toEqual([[0, 0, 0, 0], [255, 0, 0, 128], [255, 0, 0, 255]]);
    expect(pixelsOf(LOOKS.longShadow(pic(3, 1, [CLEAR, half, RED]), { angle: 180, length: 1, opacity: 1 })).slice(1)).toEqual([[0, 0, 0, 128], [128, 0, 0, 255], [255, 0, 0, 255]]);
    const size = 24, reach = 6, long = 9.5, disc = pic(size, size, Array.from({ length: size * size }, (_, p) => [255, 0, 0, Math.round(255 * Math.min(1, Math.max(0, reach + 0.5 - Math.hypot(p % size + 0.5 - 12, Math.floor(p / size) + 0.5 - 12))))]));
    for (const angle of [20, 250]) {
      const made = LOOKS.longShadow(disc, { angle, length: long, opacity: 1 }), across = Math.cos(angle * Math.PI / 180), down = Math.sin(angle * Math.PI / 180);
      let off = 0, worst = 0;
      for (let p = 0; p < made.width * made.height; p += 1) {
        const x = p % made.width + 0.5 + made.left - 12, y = Math.floor(p / made.width) + 0.5 + made.top - 12, along = Math.min(long, Math.max(0, x * across + y * down)), wanted = 255 * Math.min(1, Math.max(0, reach + 0.5 - Math.hypot(x - along * across, y - along * down)));
        off += Math.abs(wanted - made.data[p * 4 + 3]!); worst = Math.max(worst, Math.abs(wanted - made.data[p * 4 + 3]!));
      }
      expect(off / made.width / made.height).toBeLessThan(3);
      expect(worst).toBeLessThan(100);
    }
  });
  it('refuses a shadow without a length, and one of a picture with nothing in it', () => {
    expect(() => LOOKS.longShadow(pic(1, 1, [RED]), { length: 0 })).toThrow('longShadow(picture, {length}) goes from 1 to 30000, not 0. It is in pixels.');
    expect(() => LOOKS.longShadow(pic(1, 1, [CLEAR]))).toThrow('This picture is empty: there is nothing that throws a shadow.');
  });

  it('cuts corners round by how much of each pixel lies inside', () => {
    const made = LOOKS.roundCorners(pic(4, 4, all(16, RED), 3, 2), 2);
    expect(made).toMatchObject({ width: 4, height: 4, left: 3, top: 2 });
    expect(covers(made)).toEqual([97, 234, 234, 97, 234, 255, 255, 234, 234, 255, 255, 234, 97, 234, 234, 97]);
    expect(covers(LOOKS.roundCorners(pic(4, 4, all(16, RED)), { radius: 0 }))).toEqual(all(16, RED).map(() => 255));
    expect(() => LOOKS.roundCorners(pic(4, 4, all(16, RED)), 3)).toThrow('roundCorners(picture, radius) goes from 0 to 2, not 3. It is in pixels, at most half of the shorter side; circleCrop cuts a whole circle.');
  });
  it('cuts out the largest circle around the middle, or one around a place', () => {
    expect(covers(LOOKS.circleCrop(pic(2, 2, all(4, RED))))).toEqual([202, 202, 202, 202]);
    expect(LOOKS.circleCrop(pic(4, 2, all(8, RED), 10, 20))).toMatchObject({ width: 2, height: 2, left: 11, top: 20 });
    expect(LOOKS.circleCrop(pic(6, 6, all(36, RED)), { center: [2, 2], radius: 1 })).toMatchObject({ width: 2, height: 2, left: 1, top: 1 });
    expect(LOOKS.circleCrop(pic(6, 6, all(36, RED)), { center: { x: 4, y: 3 } })).toMatchObject({ width: 4, height: 4, left: 2, top: 1 });
    expect(() => LOOKS.circleCrop(pic(4, 2, all(8, RED)), { center: null as never })).toThrow('circleCrop(picture, {center}) is a place [x, y] in pixels of the picture, not null.');
    expect(() => LOOKS.circleCrop(pic(4, 2, all(8, RED)), { radius: 15_000 })).toThrow('circleCrop(picture, {center, radius}) would give a picture of 30000 by 30000 pixels, more than is painted at once: take a smaller radius.');
    expect(() => LOOKS.circleCrop(pic(4, 2, all(8, RED)), { center: [9, 0] })).toThrow('circleCrop(picture, {center}) x goes from 0 to 4, not 9. It counts the pixels of the picture, like [120, 80].');
  });
  it('lays a border around a picture, wider below when asked, and leaves the picture where it was', () => {
    const made = LOOKS.frame(pic(1, 1, [RED], 4, 4), { width: 1, bottom: 2 }), white = [255, 255, 255, 255];
    expect(made).toMatchObject({ width: 3, height: 4, left: 3, top: 3 });
    expect(pixelsOf(made)).toEqual([white, white, white, white, [255, 0, 0, 255], white, white, white, white, white, white, white]);
    expect(pixelsOf(LOOKS.frame(pic(1, 1, [RED]), 1)).filter((pixel) => pixel[1] === 255)).toHaveLength(8);
    expect(LOOKS.frame(pic(1, 1, [RED]), 1, { color: '#0000ff', bottom: 2 })).toEqual(LOOKS.frame(pic(1, 1, [RED]), { width: 1, color: '#0000ff', bottom: 2 }));
    expect(() => LOOKS.frame(pic(1, 1, [RED]), { width: 1 }, { color: '#0000ff' })).toThrow('frame(picture, {width, color, radius, bottom}) takes its options once');
    expect(covers(LOOKS.frame(pic(1, 1, [RED]), { width: 1, color: 'transparent' }))).toEqual([0, 0, 0, 0, 255, 0, 0, 0, 0]);
    expect(() => LOOKS.frame(pic(1, 1, [RED]), { color: 'red' })).toThrow("'red' is not a color here: write color as '#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] in bytes, or 'transparent'.");
  });
});

describe('a picture seen another way', () => {
  it('takes each pixel from where a rule says, between the pixels, and nothing from outside', () => {
    expect(pixelsOf(LOOKS.displace(pic(2, 1, [RED, BLUE]), (x, y) => [1 - x, y]))).toEqual([[0, 0, 255, 255], [255, 0, 0, 255]]);
    expect(pixelsOf(LOOKS.displace(pic(2, 1, [RED, BLUE]), (_, y) => [0.5, y]))).toEqual([[128, 0, 128, 255], [128, 0, 128, 255]]);
    expect(pixelsOf(LOOKS.displace(pic(2, 1, [RED, BLUE]), (x, y) => [x + 0.5, y]))).toEqual([[0, 0, 255, 255], [0, 0, 0, 0]]);
    expect(() => LOOKS.displace(pic(2, 1, [RED, BLUE]), (() => undefined) as never)).toThrow('The rule given to displace must return [fromX, fromY], two numbers in shares of the picture like [x + 0.01, y]; at 0, 0 it gave undefined.');
    expect(() => LOOKS.displace(pic(2, 1, [RED, BLUE]), 0.2 as never)).toThrow('displace(picture, rule) needs a rule that says where each pixel comes from, like (x, y) => [x + 0.02 * Math.sin(y * 40), y], not 0.2.');
  });
  it('moves rows or columns as a wave does, and mirrors the picture past its edge', () => {
    const rows = pic(4, 4, Array.from({ length: 16 }, (_, p) => gray((p % 4) * 10))), columns = pic(4, 4, Array.from({ length: 16 }, (_, p) => gray(Math.floor(p / 4) * 10)));
    expect(lights(LOOKS.ripple(rows, { size: 4, strength: 0.5, way: 'down' }))).toEqual([0, 10, 20, 30, 10, 0, 10, 20, 0, 10, 20, 30, 10, 20, 30, 20]);
    expect(lights(LOOKS.ripple(columns, { size: 4, strength: 0.5 }))).toEqual([0, 10, 0, 10, 10, 0, 10, 20, 20, 10, 20, 30, 30, 20, 30, 20]);
    expect(() => LOOKS.ripple(rows, { way: 'up' as never })).toThrow("ripple(picture, {way}) is 'across' or 'down', not 'up'.");
  });
  it('bends what lies behind each rib of glass, and darkens it towards the edges of the rib', () => {
    expect(lights(LOOKS.flutedGlass(pic(4, 1, [gray(0), gray(100), gray(200), gray(40)]), { ribs: 1, strength: 0.25 }))).toEqual([71, 75, 159, 152]);
    expect(lights(LOOKS.flutedGlass(pic(4, 1, [gray(0), gray(100), gray(200), gray(40)]), { ribs: 4, strength: 0 }))).toEqual([0, 100, 200, 40]);
    // A picture narrower than the ribs it has by itself gets one for each pixel.
    expect(lights(LOOKS.flutedGlass(pic(2, 1, [gray(10), gray(30)])))).toEqual([10, 30]);
    expect(() => LOOKS.flutedGlass(pic(4, 1, all(4, RED)), { ribs: 9 })).toThrow('flutedGlass(picture, {ribs}) goes from 1 to 4, not 9. It is how many ribs stand side by side, at most one for each pixel across.');
  });
  it('keeps a level band sharp to the pixel and softens what lies above and below it', () => {
    const made = LOOKS.tiltShift(pic(3, 3, Array.from({ length: 9 }, (_, p) => gray([0, 90, 255][p % 3]!))), { band: 1 / 3, blur: 4 / Math.sqrt(3) });
    expect(lights(made)).toEqual([33, 107, 206, 0, 90, 255, 33, 107, 206]);
    expect(covers(LOOKS.tiltShift(pic(1, 3, [gray(9, 3), gray(200, 7), gray(40, 3)]), { band: 1 }))).toEqual([3, 7, 3]);
    expect(() => LOOKS.tiltShift(pic(1, 1, [RED]), { band: 2 })).toThrow('tiltShift(picture, {band}) goes from 0 to 1, not 2. It is the share of the height that stays sharp.');
  });
  it('smears a picture along a line, level, upright or slanted', () => {
    expect(lights(LOOKS.motion(pic(3, 1, [gray(0), gray(90), gray(255)]), { length: 3 }))).toEqual([30, 115, 200]);
    expect(lights(LOOKS.motion(pic(1, 3, [gray(0), gray(90), gray(255)]), { length: 3, angle: 90 }))).toEqual([30, 115, 200]);
    expect(lights(LOOKS.motion(pic(3, 3, [...all(4, gray(0)), gray(90), ...all(4, gray(0))]), { length: 3 * Math.SQRT2, angle: 45 }))).toEqual([30, 0, 0, 0, 30, 0, 0, 0, 30]);
    // Slanted, every pixel is the mean of what lies on the slanted line through it, read between the pixels.
    const wavy = pic(24, 18, Array.from({ length: 432 }, (_, p) => [128 + 100 * Math.sin(p % 24 / 3) * Math.cos(Math.floor(p / 24) / 2), 128 + 90 * Math.cos((p % 24 - Math.floor(p / 24)) / 4), 40 + p % 24 * 8, 255]));
    for (const angle of [30, 110]) {
      const smeared = LOOKS.motion(wavy, { angle, length: 7 }), across = Math.cos(angle * Math.PI / 180), down = Math.sin(angle * Math.PI / 180);
      let worst = 0;
      for (let p = 0; p < 432; p += 1) for (let c = 0; c < 3; c += 1) {
        let sum = 0;
        for (let n = 0; n < 70; n += 1) sum += valueAt(wavy, c, p % 24 + (n / 10 - 3.45) * across, Math.floor(p / 24) + (n / 10 - 3.45) * down);
        worst = Math.max(worst, Math.abs(sum / 70 - smeared.data[p * 4 + c]!));
      }
      expect(worst).toBeLessThan(4);
    }
    expect(LOOKS.motion(wavy, { angle: 30, length: 1 }).data).toEqual(wavy.data);
    // A clear pixel gives no color to its neighbors: only its cover is smeared.
    expect(pixelsOf(LOOKS.motion(pic(3, 1, [CLEAR, RED, CLEAR]), { length: 3 }))).toEqual([[255, 0, 0, 85], [255, 0, 0, 85], [255, 0, 0, 85]]);
    expect(() => LOOKS.motion(pic(1, 1, [RED]), { length: 0 })).toThrow('motion(picture, {length}) goes from 1 to 5000, not 0. It is how many pixels each pixel is smeared over.');
  });
  it('draws a pixel that is darker than what lies around it, in ink on paper', () => {
    const edge = pic(3, 1, [gray(255), gray(255), gray(0)]);
    expect(pixelsOf(LOOKS.sketch(edge))).toEqual([[255, 255, 255, 255], [255, 255, 255, 255], [34, 34, 34, 255]]);
    expect(pixelsOf(LOOKS.sketch(edge, { ink: [0, 0, 200], paper: 'transparent' }))).toEqual([[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 200, 255]]);
    expect(pixelsOf(LOOKS.sketch(pic(2, 2, all(4, gray(77))), { paper: '#fe0' }))).toEqual(all(4, [255, 238, 0, 255]));
    expect(() => LOOKS.sketch(edge, { detail: -1 })).toThrow('sketch(picture, {detail}) goes from 0 to 1, not -1. 0 draws only the strongest edges, 1 every faint one.');
  });
  it('shows a rise of lightness along the way of the light as light, a fall as shade, on middle gray', () => {
    expect(lights(LOOKS.emboss(pic(3, 1, [gray(0), gray(100), gray(200)]), { angle: 0 }))).toEqual([228, 255, 228]);
    expect(lights(LOOKS.emboss(pic(1, 3, [gray(0), gray(100), gray(200)]), { angle: 90, depth: 0.25 }))).toEqual([178, 228, 178]);
    expect(lights(LOOKS.emboss(pic(3, 1, [gray(0), gray(100), gray(200)]), { angle: 180 }))).toEqual([28, 0, 28]);
    expect(pixelsOf(LOOKS.emboss(pic(2, 1, [gray(50), gray(50, 0)]), { depth: 0 }))).toEqual([[128, 128, 128, 255], [128, 128, 128, 0]]);
    expect(() => LOOKS.emboss(pic(1, 1, [RED]), { depth: 5 })).toThrow('emboss(picture, {depth}) goes from 0 to 1, not 5. 0 is flat, 1 the strongest relief.');
  });
});

describe('marks, light and few colors', () => {
  const wood = pic(2, 1, [[200, 100, 50, 255], [200, 100, 50, 255]]);
  it('darkens the surface inside a mask and keeps what lies beside a clean cut', () => {
    expect(pixelsOf(LOOKS.burn(wood, [0, 0, 1, 1], { depth: 1, edge: 0 }))).toEqual([[64, 20, 6, 255], [200, 100, 50, 255]]);
    expect(pixelsOf(LOOKS.burn(wood, maskOf(wood, [1, 0, 2, 1]), { depth: 0.5, edge: 0 }))).toEqual([[200, 100, 50, 255], [132, 60, 28, 255]]);
    expect(pixelsOf(LOOKS.burn(wood, { width: 2, height: 1, data: [0, 1] }, { depth: 0.5, edge: 0 }))).toEqual([[200, 100, 50, 255], [132, 60, 28, 255]]);
    expect(pixelsOf(LOOKS.burn(wood, { mask: [1, 0, 2, 1], depth: 0.5, edge: 0 }))).toEqual([[200, 100, 50, 255], [132, 60, 28, 255]]);
  });
  it('scorches the surface around a mark, less the farther from it', () => {
    const board = pic(160, 40, all(6400, [200, 150, 100, 255])), made = LOOKS.burn(board, [40, 10, 140, 30], { edge: 1 }), at = (x: number): number => made.data[(20 * 160 + x) * 4]!;
    expect(at(90)).toBeLessThan(at(38));
    expect(at(38)).toBeLessThan(at(34));
    expect(at(34)).toBeLessThan(200);
    expect(at(10)).toBe(200);
    expect(LOOKS.burn(board, [40, 10, 140, 30], { edge: 0 }).data[(20 * 160 + 38) * 4]).toBe(200);
  });
  it('refuses a mask that is missing, empty, or of another picture', () => {
    expect(() => LOOKS.burn(wood, undefined)).toThrow('burn(picture, mask) needs the mask of what is burnt in: a mask of this picture, a box, an outline, or a grid of numbers as large as the picture.');
    expect(() => LOOKS.burn(wood, maskOf(wood))).toThrow('This mask is empty, so there is nothing to burn in.');
    expect(() => LOOKS.burn(wood, maskOf(pic(1, 1, [RED]), [0, 0, 1, 1]))).toThrow('This mask is 1 by 1 and the picture 2 by 1: a mask belongs to the picture it was made of.');
  });
  it('adds light from a side, strongest at the edge and gone where it no longer reaches', () => {
    expect(lights(LOOKS.lightLeak(pic(2, 1, [gray(0), gray(0)]), { at: 'right', size: 1, strength: 1, color: '#ffffff' }))).toEqual([16, 143]);
    expect(pixelsOf(LOOKS.lightLeak(pic(1, 2, [gray(100), gray(100)]), { at: 'top', size: 0.5, strength: 1, color: [200, 100, 0] }))).toEqual([[150, 125, 100, 255], [100, 100, 100, 255]]);
    // From a corner the light falls off with the distance from that corner, however the corner is spelled.
    const corner = pic(2, 2, [gray(0), gray(0), gray(0), gray(0)]);
    expect(lights(LOOKS.lightLeak(corner, { at: 'bottomLeft', size: 1, strength: 1, color: '#fff' }))).toEqual([11, 0, 107, 11]);
    expect(LOOKS.lightLeak(corner, { at: 'left-bottom', size: 1, strength: 1, color: '#fff' }).data).toEqual(LOOKS.lightLeak(corner, { at: 'bottomLeft', size: 1, strength: 1, color: '#fff' }).data);
    // Red light on a white wall is red light, not white.
    const [red, green] = LOOKS.lightLeak(pic(2, 1, [gray(220), gray(220)]), { at: 'left', size: 1, strength: 1, color: '#ff2010' }).data;
    expect([red, green! < 200]).toEqual([255, true]);
    expect(() => LOOKS.lightLeak(pic(1, 1, [RED]), { at: 'middle' })).toThrow("lightLeak(picture, {at}) is a side or a corner in words, like 'top', 'left' or 'bottom right', not 'middle'.");
  });
  it('shifts whole rows and pulls red and blue apart by one pixel each way, the same for the same seed', () => {
    const wide = 64, given = pic(wide, 12, Array.from({ length: wide * 12 }, (_, p) => [100 + p % wide, p % wide, 150 + p % wide, 255]));
    const made = LOOKS.glitch(given, { strength: 0.5, seed: 4 }), got = pixelsOf(made), shifts = new Set<number>();
    for (let p = 0; p < wide * 12; p += 1) {
      // Green tells where a pixel came from; red and blue came from one pixel to its left and to its right.
      const [r, g, b] = got[p]!, from = g!;
      shifts.add((p % wide - from + wide) % wide);
      expect([r, b]).toEqual([100 + (from + wide - 1) % wide, 150 + (from + 1) % wide]);
    }
    expect(shifts.size).toBeGreaterThan(1);
    expect(LOOKS.glitch(given, { strength: 0.5, seed: 4 }).data).toEqual(made.data);
    expect(LOOKS.glitch(given, { strength: 0.5, seed: 5 }).data).not.toEqual(made.data);
    expect(LOOKS.glitch(given, { strength: 0 }).data).toEqual(given.data);
    expect(() => LOOKS.glitch(given, { seed: -1 })).toThrow('glitch(picture, {seed}) goes from 0 to 4294967295, not -1. It is a whole number: another one gives another picture.');
  });
  it('gives each pixel the nearest ink and keeps its cover', () => {
    const inks = ['#ff0000', '#000000', '#ffffff'], given = pic(4, 1, [[250, 10, 10, 255], [20, 20, 30, 128], [230, 240, 235, 255], [9, 9, 9, 0]]);
    expect(pixelsOf(LOOKS.threeColors(given, inks))).toEqual([[255, 0, 0, 255], [0, 0, 0, 128], [255, 255, 255, 255], [9, 9, 9, 0]]);
    expect(pixelsOf(LOOKS.threeColors(pic(1, 1, [[10, 20, 200, 255]]), { colors: ['#f00', [0, 0, 255]] }))).toEqual([[0, 0, 255, 255]]);
    expect(pixelsOf(LOOKS.threeColors(pic(2, 1, [[241, 250, 238, 255], [240, 248, 236, 255]]), ['#f1faee', '#f0f8ec']))).toEqual([[241, 250, 238, 255], [240, 248, 236, 255]]);
    expect(() => LOOKS.threeColors(given, ['#ff0000'])).toThrow("threeColors(picture, colors) needs a list of 2 to 256 colors, like ['#1d3557', '#e63946', '#f1faee'], not ['#ff0000'].");
  });
  it('strews dots where a picture is dark and none where it is white', () => {
    expect(pixelsOf(LOOKS.stipple(pic(2, 2, all(4, gray(255))), { paper: '#f00' }))).toEqual(all(4, RED));
    const half = pic(64, 64, Array.from({ length: 4096 }, (_, p) => gray(p % 64 < 32 ? 0 : 230))), made = LOOKS.stipple(half, { ink: '#000000', paper: '#ffffff' }), ink = (from: number): number => lights(made).filter((light, p) => p % 64 >= from && p % 64 < from + 32 && light < 128).length;
    expect(ink(0)).toBeGreaterThan(ink(32) * 3);
    expect(LOOKS.stipple(half, { seed: 7 }).data).toEqual(LOOKS.stipple(half, { seed: 7 }).data);
    expect(covers(LOOKS.stipple(pic(2, 2, all(4, gray(255))), { paper: 'transparent' }))).toEqual([0, 0, 0, 0]);
    expect(() => LOOKS.stipple(half, { dots: 0 })).toThrow('stipple(picture, {dots}) goes from 1 to 2000000, not 0. It is about how many dots there are.');
  });
});

describe('every look', () => {
  it('leaves what it was given as it was', () => {
    const given = pic(8, 8, Array.from({ length: 64 }, (_, p) => (p % 8 > 1 && p % 8 < 6 ? [p * 3, 255 - p, p, 255] : CLEAR))), before = given.data.slice();
    const runs: Record<keyof typeof LOOKS, () => unknown> = {
      reflection: () => LOOKS.reflection(given, { blur: 1 }), contactShadow: () => LOOKS.contactShadow(given, { soft: 1, squash: 0.3 }), longShadow: () => LOOKS.longShadow(given, { angle: 30 }), roundCorners: () => LOOKS.roundCorners(given, 2),
      circleCrop: () => LOOKS.circleCrop(given), frame: () => LOOKS.frame(given, { radius: 1 }), displace: () => LOOKS.displace(given, (x, y) => [y, x]), ripple: () => LOOKS.ripple(given), flutedGlass: () => LOOKS.flutedGlass(given, { ribs: 2 }),
      tiltShift: () => LOOKS.tiltShift(given), motion: () => LOOKS.motion(given, { angle: 20 }), sketch: () => LOOKS.sketch(given), emboss: () => LOOKS.emboss(given), burn: () => LOOKS.burn(given, [2, 2, 5, 5]), lightLeak: () => LOOKS.lightLeak(given),
      glitch: () => LOOKS.glitch(given, { strength: 1 }), threeColors: () => LOOKS.threeColors(given, ['#000', '#fff']), stipple: () => LOOKS.stipple(given),
    };
    for (const run of Object.values(runs)) { expect(run()).not.toBe(given); expect(given.data).toEqual(before); }
  });
  it('takes a grid of numbers that a program made itself for a picture', () => {
    const grid = { width: 2, height: 1, data: [1, 0, 0, 1, 0, 0, 1, 1] };
    expect(pixelsOf(LOOKS.displace(grid as never, (x, y) => [1 - x, y]))).toEqual([[0, 0, 255, 255], [255, 0, 0, 255]]);
    expect(() => LOOKS.roundCorners('photo.jpg' as never, 2)).toThrow('This is no picture, but the text “photo.jpg”');
  });
  it('refuses options where it has none, and leaves nothing out in silence', () => {
    const given = pic(2, 2, all(4, RED)), more = { soft: 1 } as never;
    for (const call of [() => LOOKS.roundCorners(given, 1, more), () => LOOKS.displace(given, (x, y) => [x, y], more), () => LOOKS.threeColors(given, ['#000', '#fff'], more)]) expect(call).toThrow('knows no soft: it takes no options.');
  });
  it('has no second name that is a first name too', () => {
    expect(Object.keys(LOOKS_ALSO).filter((name) => name in LOOKS)).toEqual([]);
  });
});
