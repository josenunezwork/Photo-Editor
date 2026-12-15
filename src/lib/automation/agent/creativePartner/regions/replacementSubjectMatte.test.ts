import { describe, expect, it } from 'vitest';
import { chooseMarketplaceCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { createSubjectBackgroundPreparation } from './subjectBackgroundPreparation';
import { findBackdropInMatte } from './replacementSubjectMatte';

// The preparation Ask uses, over the cut-out step it uses, without the portrait model: none of these has a person.

type RGB = readonly [number, number, number];
type Shape = (x: number, y: number) => boolean;
const SIZE = 512;
const CREAM: RGB = [228, 220, 207];
const oval = (cx: number, cy: number, rx: number, ry: number): Shape => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;
const box = (x0: number, y0: number, x1: number, y1: number): Shape => (x, y) => x >= x0 && x < x1 && y >= y0 && y < y1;

interface Picture { backdrop?: RGB; product: Shape; colour: (x: number, y: number) => RGB; seeThrough?: Shape; clear?: number; shadow?: (x: number, y: number) => number; warmShadow?: (x: number, y: number) => number }

/** How much more of green and blue than of red a shadow beside clay takes away. */
const WARM: RGB = [1, 1.28, 1.65];

/** Draws with 3x3 samples per pixel, light falling off across the backdrop, and fine noise. */
function draw({ backdrop = CREAM, product, colour, seeThrough, clear = 0.985, shadow, warmShadow }: Picture, scale = 1) {
  const size = SIZE * scale, rgba = new Uint8Array(size * size * 4);
  let seed = 7;
  const noise = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed / 4294967296 - 0.5) * 3; };
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const shade = (1 - 0.02 * y / size) * (shadow?.(x / scale, y / scale) ?? 1), warm = warmShadow?.(x / scale, y / scale) ?? 1;
    const light = WARM.map(power => shade * warm ** power), sum = [0, 0, 0];
    for (let n = 0; n < 9; n += 1) {
      const px = (x + (n % 3 + 0.5) / 3) / scale, py = (y + (Math.floor(n / 3) + 0.5) / 3) / scale;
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

/** The share of `shape` the correction alone releases, whatever the confidence step decides about the photo. */
function released(picture: Picture, shape: Shape) {
  const { size, rgba } = draw(picture);
  const cut = chooseMarketplaceCutout({ width: size, height: size, data: rgba }, null);
  expect(cut).not.toBeNull();
  const most = findBackdropInMatte(size, size, rgba, cut!.alpha)?.most;
  let inside = 0, open = 0;
  for (let i = 0; i < cut!.alpha.length; i += 1) if (shape(i % size + 0.5, Math.floor(i / size) + 0.5)) {
    inside += 1;
    if (Math.min(cut!.alpha[i]!, most?.[i] ?? 255) < 5) open += 1;
  }
  return open / inside;
}

const clay = (x: number): RGB => { const t = 1 - 0.35 * Math.max(0, (x - 165) / 110); return [176 * t, 96 * t, 66 * t]; };
const hole = oval(336, 270, 26, 44), body = box(150, 165, 320, 380);
const gap: Shape = (x, y) => hole(x, y) && !body(x, y);
const unshadowedMug: Picture = { product: (x, y) => body(x, y) || (oval(330, 270, 53, 70)(x, y) && !hole(x, y)), colour: clay, seeThrough: gap, clear: 0.97 };
const pool = (cx: number, cy: number, rx: number, ry: number, depth: number) => (x: number, y: number): number => 1 - depth * Math.exp(-(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2));
const wide = pool(380, 350, 120, 95, 0.1), soft = pool(320, 385, 165, 30, 0.42), line = pool(240, 383, 95, 8, 0.5);
/** A soft shadow to the lower right, deepest where the mug stands. */
const mug: Picture = { ...unshadowedMug, seeThrough: undefined, shadow: (x, y) => wide(x, y) * soft(x, y) * line(x, y) };
const handleGap: Shape = (x, y) => oval(336, 270, 23, 41)(x, y) && x > 323;
/**
 * As a studio photo of one looks: the handle joins the body at two thick joints, and the shadow, warm from the clay,
 * passes behind its lower half and pools under the round base, so no one colour describes the backdrop.
 */
const loop = oval(330, 270, 62, 74), eye = oval(334, 270, 36, 46);
const roundBody: Shape = (x, y) => box(150, 165, 320, 350)(x, y) || (y >= 350 && oval(235, 350, 85, 34)(x, y));
const behindHandle = pool(390, 340, 110, 90, 0.04), underBase = pool(300, 372, 30, 10, 0.6);
const warmMug: Picture = {
  backdrop: [236, 227, 215], colour: clay,
  product: (x, y) => roundBody(x, y) || (loop(x, y) && !eye(x, y)),
  shadow: mug.shadow!, warmShadow: (x, y) => behindHandle(x, y) * underBase(x, y),
};
const eyeGap: Shape = (x, y) => oval(334, 270, 33, 43)(x, y) && x > 323;

describe('backdrop the subject matte counts as product', () => {
  it('gives the gap inside a handle the new background, in the draft and at full size', async () => {
    const same = await replaced(mug, handleGap);
    expect(same.draft).toBeGreaterThan(0.99);
    expect(same.keep).toBeGreaterThan(0.99);
    const larger = await replaced(mug, handleGap, { scale: 2 });
    expect(larger.draft).toBeGreaterThan(0.99);
    expect(larger.keep).toBeGreaterThan(0.99);
  });

  it('opens a handle with a warm shadow behind it', async () => {
    const same = await replaced(warmMug, eyeGap);
    expect(same.draft).toBeGreaterThan(0.99);
    expect(same.keep).toBeGreaterThan(0.99);
    expect(released(warmMug, (x, y) => oval(235, 350, 80, 29)(x, y) || box(154, 169, 316, 350)(x, y))).toBe(0);
  });

  it('cuts along a round base, not along the warm shadow beside it', () => {
    const beside: Shape = (x, y) => x > 250 && x < 345 && y > 352 && y < 400 && !oval(235, 350, 89, 38)(x, y);
    expect(released(warmMug, beside)).toBeGreaterThan(0.99);
    // So wide that a few pixels inside the matte is still shadow.
    const wider = pool(300, 378, 55, 16, 0.5);
    expect(released({ ...warmMug, warmShadow: (x, y) => behindHandle(x, y) * wider(x, y) }, beside)).toBeGreaterThan(0.99);
  });

  it('leaves no slab of old shadow under the product', async () => {
    // Below the mug the old floor may only darken the new one; it may not stay as product.
    const { width, alpha } = await (async () => {
      const { size, rgba } = draw(mug);
      const source = { identity: {}, width: size, height: size, revision: 1, sourceTier: 'S0' as const };
      const preparation = createSubjectBackgroundPreparation({ read: () => source, capture: () => rgba,
        cutout: async () => chooseMarketplaceCutout({ width: size, height: size, data: rgba }, null) });
      return (await preparation.getReplacementBackgroundDraft(new AbortController().signal))!;
    })();
    let solid = 0;
    for (let y = 382; y < 400; y += 1) for (let x = 150; x < 320; x += 1) if (alpha[y * width + x]! < 64) solid += 1;
    expect(solid).toBe(0);
  });

  it('keeps every pixel of the product itself', async () => {
    expect((await replaced(mug, box(154, 169, 316, 376))).keep).toBe(0);
    expect(released(mug, box(154, 169, 316, 376))).toBe(0);
  });

  const ring: Picture = { product: (x, y) => oval(256, 256, 105, 110)(x, y) && !oval(256, 256, 84, 89)(x, y), colour: () => [60, 70, 120] };
  const bag: Picture = { product: (x, y) => box(140, 215, 372, 430)(x, y) || (oval(256, 215, 75, 105)(x, y) && !oval(256, 215, 59, 88)(x, y)), colour: () => [50, 90, 80] };
  const chair: Picture = {
    product: (x, y) => [box(175, 90, 337, 280), box(175, 280, 198, 440), box(314, 280, 337, 440), box(175, 400, 337, 415)].some(part => part(x, y)),
    colour: () => [120, 72, 40],
  };
  it.each([
    ['a ring', ring, oval(256, 256, 81, 86)],
    ['a bag handle', bag, (x: number, y: number) => oval(256, 215, 56, 85)(x, y) && y < 212],
    ['a chair frame', chair, box(201, 283, 311, 397)],
    ['a handle on a blue backdrop', { ...unshadowedMug, backdrop: [140, 176, 214] }, handleGap],
    ['a handle on clipped white', { ...unshadowedMug, backdrop: [255, 255, 255] }, handleGap],
  ] as [string, Picture, Shape][])('opens %s', (_name, picture, shape) => {
    expect(released(picture, shape)).toBeGreaterThan(0.97);
  });

  const printed = (shape: Shape, colour: RGB, backdrop: RGB = CREAM): Picture => ({ backdrop, product: box(130, 120, 382, 410), colour: (x, y) => shape(x, y) ? colour : [40, 70, 120] });
  const round = oval(256, 260, 68, 68), plate = box(158, 208, 354, 322), window = box(163, 163, 349, 367);
  const carton = box(130, 120, 382, 410), nearEdge = oval(256, 265, 107, 125), dial = oval(256, 250, 102, 102), underPlate = pool(260, 380, 130, 13, 0.3);
  it.each([
    ['a round label of the backdrop colour', printed(round, [221, 213, 200]), round],
    ['a rectangular label of the backdrop colour', printed(plate, [222, 214, 201]), plate],
    ['a white label on clipped white', printed(round, [255, 255, 255], [255, 255, 255]), round],
    ['a pale window in a box', printed(window, [224, 216, 203]), window],
    ['a white plate with a coloured rim on clipped white', { backdrop: [255, 255, 255], product: oval(256, 250, 125, 125), colour: (x, y) => oval(256, 250, 102, 102)(x, y) ? [255, 255, 255] : [40, 60, 120] }, oval(256, 250, 100, 100)],
    ['a plate whose middle matches the backdrop', { backdrop: [246, 246, 245], product: oval(256, 250, 125, 125), colour: (x, y) => oval(256, 250, 102, 102)(x, y) ? [239, 239, 238] : [40, 60, 120] }, oval(256, 250, 100, 100)],
    ['a mirror', { product: oval(256, 235, 125, 145), colour: (x, y) => oval(256, 235, 106, 126)(x, y) ? [214 - y * 0.06, 208 - y * 0.06, 200 - y * 0.05] : [92, 62, 40] }, oval(256, 235, 103, 123)],
    ['an oval window close to the edge of its box', { product: carton, colour: (x, y) => nearEdge(x, y) ? [220, 212, 199] : [60, 120, 80], shadow: pool(280, 425, 165, 20, 0.35) }, nearEdge],
    ['a clock with hands', { product: oval(256, 250, 125, 125), shadow: underPlate,
      colour: (x, y) => !dial(x, y) ? [40, 40, 44] : box(253, 170, 259, 252)(x, y) || box(253, 247, 310, 252)(x, y) ? [30, 30, 30] : [225, 217, 204] }, (x: number, y: number) => oval(256, 250, 98, 98)(x, y) && !box(250, 167, 313, 255)(x, y)],
    ['a plate in the colour of a pale backdrop', { backdrop: [246, 246, 245], product: oval(256, 250, 125, 125), shadow: underPlate, colour: (x, y) => dial(x, y) ? [243, 243, 242] : [40, 60, 120] }, oval(256, 250, 100, 100)],
    ['a clear bowl on a heavy foot', { backdrop: [200, 205, 210], product: (x, y) => oval(256, 240, 110, 110)(x, y) || box(190, 300, 322, 400)(x, y), colour: () => [130, 133, 137], seeThrough: oval(256, 236, 102, 98), clear: 0.993 }, oval(256, 236, 99, 95)],
    ['a clear tumbler', { product: box(180, 125, 332, 400), colour: () => [148, 143, 135], seeThrough: box(187, 132, 325, 370) }, box(189, 134, 323, 368)],
  ] as [string, Picture, Shape][])('keeps %s', (_name, picture, shape) => {
    expect(released(picture, shape)).toBe(0);
  });

  it('keeps a dark sole that stands in its own shadow', () => {
    const shoe: Picture = { backdrop: [246, 246, 245], product: (x, y) => box(125, 280, 390, 363)(x, y) || box(120, 363, 400, 383)(x, y), colour: (_x, y) => y >= 363 ? [52, 52, 54] : [150, 60, 50],
      shadow: (x, y) => 1 - 0.75 * Math.exp(-(((x - 265) / 165) ** 2 + ((y - 385) / 11) ** 2)) };
    expect(released(shoe, box(123, 366, 397, 381))).toBe(0);
    // Thin enough that the colour further in is the upper's, not the sole's.
    const thin: Picture = { ...shoe, colour: (_x, y) => y >= 373 ? [52, 52, 54] : [150, 60, 50] };
    expect(released(thin, box(123, 366, 397, 381))).toBe(0);
  });
});
