import { afterEach, describe, expect, it } from 'vitest';
import { chooseMarketplaceCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { createSubjectBackgroundPreparation } from './subjectBackgroundPreparation';
import { findBackdropInMatte } from './replacementSubjectMatte';

// The preparation Ask uses, over the cut-out step it uses, without the portrait model: none of these has a person.

type RGB = readonly [number, number, number];
type Shape = (x: number, y: number) => boolean;
/** These tests compute without a pause; unless the event loop turns between them, the runner takes the worker for hung. */
afterEach(() => new Promise<void>(resolve => { setImmediate(resolve); }));

const SIZE = 512;
const CREAM: RGB = [228, 220, 207];
const oval = (cx: number, cy: number, rx: number, ry: number): Shape => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;
const box = (x0: number, y0: number, x1: number, y1: number): Shape => (x, y) => x >= x0 && x < x1 && y >= y0 && y < y1;

interface Picture { backdrop?: RGB; product: Shape; colour: (x: number, y: number) => RGB; seeThrough?: Shape; clear?: number; shadow?: (x: number, y: number) => number; warmShadow?: (x: number, y: number) => number; mottle?: number; swallows?: boolean; grown?: number; blur?: number }

/** How much more of green and blue than of red a shadow beside clay takes away. */
const WARM: RGB = [1, 1.28, 1.65];

/** Draws with 3x3 samples per pixel, `blur` pixels apart, light falling off across the backdrop, and fine noise. */
function draw({ backdrop = CREAM, product, colour, seeThrough, clear = 1, shadow, warmShadow, mottle = 0, blur = 1 / 3 }: Picture, scale = 1) {
  const size = SIZE * scale, rgba = new Uint8Array(size * size * 4);
  let seed = 7;
  const noise = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed / 4294967296 - 0.5) * 3; };
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const shade = (1 - 0.02 * y / size) * (1 + mottle * Math.sin(x / scale / 17) * Math.sin(y / scale / 13)) * (shadow?.(x / scale, y / scale) ?? 1), warm = warmShadow?.(x / scale, y / scale) ?? 1;
    const light = WARM.map(power => shade * warm ** power), sum = [0, 0, 0];
    for (let n = 0; n < 9; n += 1) {
      const px = (x + 0.5 + (n % 3 - 1) * blur) / scale, py = (y + 0.5 + (Math.floor(n / 3) - 1) * blur) / scale;
      const on = product(px, py) ? colour(px, py) : backdrop.map((value, c) => value * light[c]!);
      const through = seeThrough?.(px, py) === true;
      for (let c = 0; c < 3; c += 1) sum[c]! += through ? backdrop[c]! * light[c]! * clear : on[c]!;
    }
    const grain = noise(), o = (y * size + x) * 4;
    for (let c = 0; c < 3; c += 1) rgba[o + c] = Math.max(0, Math.min(255, Math.round(sum[c]! / 9 + grain)));
    rgba[o + 3] = 255;
  }
  return { size, rgba };
}

/** What Ask's background edit replaces: the share of `shape` that gets the new colour. */
async function replaced(picture: Picture, shape: Shape, options: { scale?: number } = {}) {
  const work = draw(picture), full = options.scale ? draw(picture, options.scale) : work;
  const source = { identity: {}, width: full.size, height: full.size, revision: 1, sourceTier: options.scale ? 'S1' as const : 'S0' as const };
  const preparation = createSubjectBackgroundPreparation({
    read: () => source, capture: () => full.rgba,
    ...(options.scale ? { capturePreview: () => ({ width: work.size, height: work.size, data: work.rgba }) } : {}),
    cutout: async (held, rgba) => chooseMarketplaceCutout({ width: held.width, height: held.height, data: rgba }, null),
  });
  const signal = new AbortController().signal;
  const draft = await preparation.getReplacementBackgroundDraft(signal), keep = await preparation.getReplacementBackground(signal);
  const share = (alpha: Uint8Array | undefined, size: number) => {
    if (!alpha) return null;
    let inside = 0, changed = 0;
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (shape((x + 0.5) * SIZE / size, (y + 0.5) * SIZE / size)) {
      inside += 1;
      if (alpha[y * size + x]! >= 250) changed += 1;
    }
    return changed / inside;
  };
  return { draft: share(draft?.alpha, draft?.width ?? 0), keep: share(keep ?? undefined, full.size) };
}

/** A matte that took for product all that the product rings, `grown` pixels round it, and the shadow where it takes more than an eighth of the light. */
function heldMatte({ product, seeThrough, shadow, swallows, grown = 0 }: Picture): Uint8Array {
  const alpha = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    let on = 0;
    for (let n = 0; n < 9; n += 1) {
      const px = x + (n % 3 + 0.5) / 3, py = y + (Math.floor(n / 3) + 0.5) / 3;
      const held = product(px, py) || (grown > 0 && (product(px - grown, py) || product(px + grown, py) || product(px, py - grown) || product(px, py + grown)));
      if (held || seeThrough?.(px, py) || (swallows && shadow!(px, py) < 0.88)) on += 1;
    }
    alpha[y * SIZE + x] = Math.round(on * 255 / 9);
  }
  return alpha;
}

/** The correction itself, for that matte. */
function correction(picture: Picture) {
  const { size, rgba } = draw(picture), alpha = heldMatte(picture);
  return { size, rgba, alpha, found: findBackdropInMatte(size, size, rgba, alpha) };
}

/** The share of `shape`, all of it held by the matte, that the correction gives to the backdrop. */
function released(picture: Picture, shape: Shape): number {
  const { size, alpha, found } = correction(picture);
  let inside = 0, open = 0;
  for (let i = 0; i < alpha.length; i += 1) if (shape(i % size + 0.5, Math.floor(i / size) + 0.5)) {
    expect(alpha[i]).toBeGreaterThan(250);
    inside += 1;
    if ((found?.most?.[i] ?? 255) < 5) open += 1;
  }
  return open / inside;
}

const clay = (x: number): RGB => { const t = 1 - 0.35 * Math.max(0, (x - 165) / 110); return [176 * t, 96 * t, 66 * t]; };
const hole = oval(336, 270, 26, 44), body = box(150, 165, 320, 380);
const gap: Shape = (x, y) => hole(x, y) && !body(x, y);
const unshadowedMug: Picture = { product: (x, y) => body(x, y) || (oval(330, 270, 53, 70)(x, y) && !hole(x, y)), colour: clay, seeThrough: gap, clear: 1 };
const pool = (cx: number, cy: number, rx: number, ry: number, depth: number) => (x: number, y: number): number => 1 - depth * Math.exp(-(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2));
const under = pool(240, 383, 95, 8, 0.5), soft = pool(320, 385, 165, 30, 0.42), wide = pool(380, 350, 120, 95, 0.04);
/** A soft shadow to the lower right and a slightly uneven backdrop, with which the cut-out takes the gap for product. */
const mug: Picture = { ...unshadowedMug, clear: 0.995, mottle: 0.012, shadow: (x, y) => wide(x, y) * soft(x, y) * under(x, y) };
const handleGap: Shape = (x, y) => oval(336, 270, 23, 41)(x, y) && x > 323;

/** A cream vase on a grey sweep. The matte takes its wide soft shadow for vase, out to where the floor is light again. */
const vaseShape: Shape = (x, y) => box(170, 110, 300, 360)(x, y) || (y >= 360 && oval(235, 360, 65, 34)(x, y));
const cast = pool(310, 376, 120, 30, 0.4);
const vase: Picture = { backdrop: [205, 205, 204], product: vaseShape, colour: x => { const t = 1 - 0.3 * Math.max(0, (x - 200) / 100); return [236 * t, 214 * t, 172 * t]; }, shadow: cast, swallows: true };

describe('backdrop the subject matte counts as product', () => {
  it('gives the gap inside a handle the new background, in the draft and at full size', async () => {
    const same = await replaced(mug, handleGap);
    expect(same.draft).toBeGreaterThan(0.99);
    expect(same.keep).toBeGreaterThan(0.99);
    const larger = await replaced(mug, handleGap, { scale: 2 });
    expect(larger.draft).toBeGreaterThan(0.99);
    expect(larger.keep).toBeGreaterThan(0.99);
  });

  it('keeps every pixel of the product itself', async () => {
    expect((await replaced(mug, box(154, 169, 316, 376))).keep).toBe(0);
    expect(released(mug, box(154, 169, 316, 376))).toBe(0);
    expect(released(vase, (x, y) => box(174, 114, 296, 360)(x, y) || (y >= 360 && oval(235, 360, 61, 30)(x, y)))).toBe(0);
  });

  const bag: Picture = { product: (x, y) => box(140, 215, 372, 430)(x, y) || (oval(256, 215, 75, 105)(x, y) && !oval(256, 215, 59, 88)(x, y)), colour: () => [50, 90, 80], seeThrough: (x, y) => y < 215 && oval(256, 215, 59, 88)(x, y) };
  it.each([
    ['a bag handle', bag, (x: number, y: number) => oval(256, 215, 56, 85)(x, y) && y < 212],
    ['a handle on a blue backdrop', { ...unshadowedMug, backdrop: [140, 176, 214] }, handleGap],
    ['a gap half a percent dimmer than a clean backdrop', { ...unshadowedMug, clear: 0.998 }, handleGap],
    ['a small gap', { product: (x, y) => box(140, 130, 372, 385)(x, y) && !oval(256, 180, 22, 22)(x, y), colour: () => [50, 90, 80], seeThrough: oval(256, 180, 22, 22) }, oval(256, 180, 20, 20)],
  ] as [string, Picture, Shape][])('opens %s', (_name, picture, shape) => {
    expect(released(picture, shape)).toBeGreaterThan(0.97);
  });

  // Each of these could be a gap to the eye. Nothing in the picture proves it, so the old colour stays rather than a hole.
  const ring: Picture = { product: (x, y) => oval(256, 256, 105, 110)(x, y) && !oval(256, 256, 84, 89)(x, y), colour: () => [60, 70, 120], seeThrough: oval(256, 256, 84, 89) };
  const chair: Picture = {
    product: (x, y) => [box(175, 90, 337, 280), box(175, 280, 198, 440), box(314, 280, 337, 440), box(175, 400, 337, 415)].some(part => part(x, y)),
    colour: () => [120, 72, 40], seeThrough: box(198, 280, 314, 400),
  };
  it.each([
    ['a gap in deep shade', { ...unshadowedMug, clear: 0.95 }, handleGap],
    ['a gap on clipped white', { ...unshadowedMug, backdrop: [255, 255, 255] }, handleGap],
    ['the middle of an even ring', ring, oval(256, 256, 81, 86)],
    ['a rectangle between chair legs', chair, box(201, 283, 311, 397)],
  ] as [string, Picture, Shape][])('leaves %s as it was', (_name, picture, shape) => {
    expect(released(picture, shape)).toBe(0);
  });

  const printed = (shape: Shape, colour: RGB, backdrop: RGB = CREAM): Picture => ({ backdrop, product: box(130, 120, 382, 410), colour: (x, y) => shape(x, y) ? colour : [40, 70, 120] });
  const side = oval(205, 250, 50, 50), round = oval(256, 260, 68, 68), plate = box(158, 208, 354, 322), window = box(163, 163, 349, 367);
  const carton = box(130, 120, 382, 410), nearEdge = oval(256, 265, 107, 125), dial = oval(256, 250, 102, 102), underPlate = pool(260, 380, 130, 13, 0.3);
  const NAVY: RGB = [40, 52, 84], jar = box(170, 150, 340, 385), floorLine = pool(250, 389, 140, 9, 0.35);
  const share = (k: number): RGB => [CREAM[0] * k, CREAM[1] * k, CREAM[2] * k];
  const filled = (product: Shape, fill: Shape, k: number, before?: Shape): Picture => ({ product, colour: (x, y) => fill(x, y) && !before?.(x, y) ? share(k) : NAVY, shadow: floorLine });
  const ear = oval(352, 170, 36, 40), pad = oval(334, 270, 30, 48), arch = oval(256, 172, 54, 76), mugBody = box(150, 165, 320, 385), bagBody = box(140, 190, 372, 385);
  it.each([
    ['a label a little darker than an uneven backdrop', { ...printed(side, [223.5, 215.6, 202.9]), mottle: 0.03 }, side],
    ['a label as light as the backdrop but warmer', printed(side, [228.6, 217.8, 202.2]), side],
    ['a small stud in exactly the backdrop colour', { product: carton, colour: () => [40, 70, 120], seeThrough: oval(165, 260, 12, 12) }, oval(165, 260, 10, 10)],
    ['a label in exactly the backdrop colour that runs off the side of its box', { product: carton, colour: () => [40, 70, 120], seeThrough: (x, y) => x < 382 && oval(340, 260, 60, 60)(x, y) }, (x: number, y: number) => x < 378 && oval(340, 260, 57, 57)(x, y)],
    ['the bright side of a pale ball', { product: oval(256, 250, 125, 125), colour: (x, y) => { const k = 1 - 0.55 * Math.max(0, Math.min(1, (Math.hypot(x - 215, y - 205) - 40) / 30)); return [CREAM[0] * k, CREAM[1] * k, CREAM[2] * k]; }, seeThrough: oval(215, 205, 40, 40) }, oval(215, 205, 37, 37)],
    ['a round label of the backdrop colour', printed(round, [221, 213, 200]), round],
    ['a rectangular label of the backdrop colour', printed(plate, [222, 214, 201]), plate],
    ['a white label on clipped white', printed(round, [255, 255, 255], [255, 255, 255]), round],
    ['a pale window in a box', printed(window, [224, 216, 203]), window],
    ['a white plate with a coloured rim on clipped white', { backdrop: [255, 255, 255], product: oval(256, 250, 125, 125), colour: (x, y) => dial(x, y) ? [255, 255, 255] : [40, 60, 120] }, oval(256, 250, 100, 100)],
    ['a plate whose middle matches the backdrop', { backdrop: [246, 246, 245], product: oval(256, 250, 125, 125), colour: (x, y) => dial(x, y) ? [239, 239, 238] : [40, 60, 120] }, oval(256, 250, 100, 100)],
    ['a mirror', { product: oval(256, 235, 125, 145), colour: (x, y) => oval(256, 235, 106, 126)(x, y) ? [214 - y * 0.06, 208 - y * 0.06, 200 - y * 0.05] : [92, 62, 40] }, oval(256, 235, 103, 123)],
    ['an oval window close to the edge of its box', { product: carton, colour: (x, y) => nearEdge(x, y) ? [220, 212, 199] : [60, 120, 80], shadow: pool(280, 425, 165, 20, 0.35) }, nearEdge],
    ['a clock in exactly the backdrop colour, by its hands', { product: (x, y) => oval(256, 250, 125, 125)(x, y) || box(120, 330, 392, 400)(x, y), seeThrough: (x, y) => dial(x, y) && y < 320 && !box(253, 170, 259, 252)(x, y) && !box(253, 247, 310, 252)(x, y), clear: 1,
      colour: (x, y) => dial(x, y) && y < 320 ? [30, 30, 30] : [40, 60, 120] }, (x: number, y: number) => oval(256, 250, 98, 98)(x, y) && y < 316 && !box(250, 167, 313, 255)(x, y)],
    ['a plate in the colour of a pale backdrop', { backdrop: [246, 246, 245], product: oval(256, 250, 125, 125), shadow: underPlate, colour: (x, y) => dial(x, y) ? [243, 243, 242] : [40, 60, 120] }, oval(256, 250, 100, 100)],
    ['a clear bowl on a heavy foot', { backdrop: [200, 205, 210], product: (x, y) => oval(256, 240, 110, 110)(x, y) || box(190, 300, 322, 400)(x, y), colour: () => [130, 133, 137], seeThrough: oval(256, 236, 102, 98), clear: 0.998 }, oval(256, 236, 99, 95)],
    ['a clear tumbler', { product: box(180, 125, 332, 400), colour: () => [148, 143, 135], seeThrough: box(187, 132, 325, 370) }, box(189, 134, 323, 368)],
    ['an oval label at 87% of the backdrop', filled(jar, oval(255, 265, 60, 50), 0.87), oval(255, 265, 57, 47)],
    ['a tall oval label', filled(box(160, 110, 350, 385), oval(255, 250, 60, 90), 0.87), oval(255, 250, 57, 87)],
    ['an oval label a shade off the backdrop', filled(jar, oval(290, 265, 34, 60), 0.985), oval(290, 265, 31, 57)],
    ['the pale inside of a toy ear', filled((x, y) => oval(256, 290, 100, 100)(x, y) || oval(350, 172, 50, 54)(x, y) || oval(160, 172, 50, 54)(x, y) || oval(256, 200, 95, 80)(x, y), ear, 0.95), oval(352, 170, 33, 37)],
    ['a pale pad filling a handle', filled((x, y) => oval(330, 270, 54, 72)(x, y) || mugBody(x, y), pad, 0.97, mugBody), (x: number, y: number) => oval(334, 270, 27, 45)(x, y) && x > 324],
    ['a pale panel under a bag handle', filled((x, y) => oval(256, 170, 70, 90)(x, y) || bagBody(x, y), arch, 0.96, bagBody), (x: number, y: number) => oval(256, 172, 51, 73)(x, y) && y < 186],
  ] as [string, Picture, Shape][])('keeps %s', (_name, picture, shape) => {
    expect(released(picture, shape)).toBe(0);
  });

  const inner = box(160, 160, 340, 370);
  it.each([
    ['a pale lip deeper than a fringe', CREAM, 5, [40, 70, 120]],
    ['a thin lip a shade darker than the backdrop', [200, 193, 182], 3, [40, 70, 120]],
    ['the light edge of a pale product', CREAM, 3, [204, 196, 184]],
  ] as [string, RGB, number, RGB][])('does not trim %s', (_name, lip, deep, body) => {
    const product = box(160 - deep, 160 - deep, 340 + deep, 370 + deep);
    expect(released({ product, colour: (x, y) => inner(x, y) ? body : lip }, product)).toBe(0);
  });

  it('keeps a dark sole that stands in its own shadow', () => {
    const shoe: Picture = { backdrop: [246, 246, 245], product: (x, y) => box(125, 280, 390, 363)(x, y) || box(120, 363, 400, 383)(x, y), colour: (_x, y) => y >= 363 ? [52, 52, 54] : [150, 60, 50],
      shadow: (x, y) => 1 - 0.75 * Math.exp(-(((x - 265) / 165) ** 2 + ((y - 385) / 11) ** 2)) };
    expect(released(shoe, box(123, 366, 397, 381))).toBe(0);
    // Thin enough that the colour further in is the upper's, not the sole's.
    for (const thick of [10, 5, 3]) {
      const thin: Picture = { ...shoe, backdrop: CREAM, colour: (_x, y) => y >= 383 - thick ? [60, 56, 55] : [170, 48, 44], warmShadow: pool(265, 385, 165, 11, 0.3) };
      expect(released(thin, box(123, 366, 397, 383))).toBe(0);
    }
  });
});

describe('a shadow the matte holds, beside a product it cannot be told from', () => {
  const PALE: RGB = [240, 240, 239], shade = (colour: RGB, k: number): RGB => [colour[0] * k, colour[1] * k, colour[2] * k];
  const stand = box(170, 130, 320, 385), within = box(174, 134, 316, 381);
  const held = (picture: Omit<Picture, 'shadow' | 'swallows'>, shadow = pool(320, 388, 120, 22, 0.45)): Picture => ({ backdrop: PALE, shadow, swallows: true, ...picture });
  it.each([
    ['a black box, by brightness alone', held({ product: stand, colour: () => [24, 24, 25] }), within],
    ['a white box whose foot darkens to grey', held({ product: stand, colour: (_x, y) => shade([214, 212, 208], 1 - 0.6 * Math.max(0, (y - 315) / 70) ** 1.5) }), within],
    ['the grey side of a box with a blue front', held({ product: stand, colour: x => x < 250 ? [40, 70, 120] : shade(PALE, 0.62) }, (x, y) => x >= 250 && x < 440 && y > 200 ? 0.62 + 0.38 * Math.max(0, (x - 320) / 120) : 1), within],
    ['the white foot of a box with a blue top', held({ product: stand, colour: (_x, y) => y < 300 ? [40, 70, 120] : shade(PALE, 1 - 0.45 * Math.max(0, (y - 340) / 45)) }), within],
    ['a white shoe upper on a green sole', held({ product: box(120, 250, 395, 385), colour: (x, y) => y >= 366 ? [120, 170, 150] : shade(PALE, 1 - 0.3 * Math.max(0, (395 - x) / 275) - 0.02) }), box(124, 254, 388, 381)],
    ['a tan boot on a warm floor', held({ backdrop: [206, 176, 140], product: stand, colour: (_x, y) => shade([176, 138, 98], 1 - 0.45 * Math.max(0, (y - 280) / 105)) }), within],
  ] as [string, Picture, Shape][])('keeps %s', (_name, picture, shape) => {
    expect(released(picture, shape)).toBe(0);
  });
});
