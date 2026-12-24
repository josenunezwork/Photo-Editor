import { afterEach, describe, expect, it } from 'vitest';
import { readFloorShadow } from '@/lib/selection/floorShadowMap';
import { createSubjectBackgroundPreparation } from './subjectBackgroundPreparation';
import { fitBackdrop } from './replacementBackdropSurface';
import { findBackdropInMatte, planCutoutOpenings, releaseBackdropInMatte } from './replacementSubjectMatte';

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
const beside: Shape = (x, y) => x > 306 && x < 380 && y > 355 && y < 385;

function meanOver(plane: Uint8Array, size: number, shape: Shape): number {
  let sum = 0, n = 0;
  for (let i = 0; i < plane.length; i += 1) if (shape(i % size + 0.5, Math.floor(i / size) + 0.5)) { sum += plane[i]!; n += 1; }
  return sum / n;
}

describe('backdrop the subject matte counts as product', () => {
  const carton = box(130, 120, 382, 410);

  it('trims the lit backdrop a matte holds along its outline, and shares out the edge pixel', () => {
    const tin: Picture = { product: box(150, 150.5, 350, 380), colour: () => [40, 70, 120], grown: 2 }, { found, alpha, size } = correction(tin), most = found!.most!;
    expect(meanOver(alpha, size, box(200, 149, 300, 150))).toBe(255);
    expect(meanOver(most, size, box(200, 149, 300, 150))).toBe(0);
    // Two of the three samples down the row the top edge runs through are product.
    expect(meanOver(most, size, box(200, 150, 300, 151))).toBeGreaterThan(145);
    expect(meanOver(most, size, box(200, 150, 300, 151))).toBeLessThan(195);
    expect(meanOver(most, size, box(152, 152, 348, 378))).toBe(255);
  });

  it('does not trim the rim of a pale product', () => {
    expect(released({ product: carton, colour: () => [218, 210, 197] }, carton)).toBe(0);
  });

  it('takes no small hole the matte left inside a product for the backdrop outside it', () => {
    // A cream dot on a navy box, part of it held: the rest is the box's own print.
    const dot = oval(256, 260, 24, 24), picture: Picture = { product: carton, colour: (x, y) => dot(x, y) ? CREAM : [40, 70, 120] };
    const { size, rgba } = draw(picture), alpha = heldMatte(picture);
    for (let i = 0; i < alpha.length; i += 1) if (oval(256, 260, 21, 21)(i % size + 0.5, Math.floor(i / size) + 0.5)) alpha[i] = 0;
    const most = findBackdropInMatte(size, size, rgba, alpha)?.most;
    expect(most ? meanOver(most, size, (x, y) => dot(x, y) && !oval(256, 260, 22, 22)(x, y)) : 255).toBe(255);
  });

  it('keeps a grey rail under a grey box, which is darker than a white floor just as a shadow is', () => {
    const metal: Picture = { backdrop: [254, 254, 254], product: box(130, 120, 380, 388), shadow: pool(250, 392, 140, 10, 0.35),
      colour: (x, y) => y >= 366 ? [168, 169, 170] : y >= 363 ? [60, 60, 61] : [176 - 8 * Math.sin(x * 0.05), 177 - 8 * Math.sin(x * 0.05), 178 - 8 * Math.sin(x * 0.05)] };
    expect(released(metal, box(133, 123, 377, 385))).toBe(0);
  });

  it('keeps a white shoe upper, which stands on its sole and so is no floor', () => {
    const shoe: Picture = { backdrop: [240, 240, 239], product: box(120, 250, 395, 385), shadow: pool(270, 388, 170, 14, 0.5),
      colour: (_x, y) => y >= 366 ? [120, 170, 150] : [238 - (y - 250) * 0.5, 238 - (y - 250) * 0.5, 237 - (y - 250) * 0.5] };
    expect(released(shoe, box(124, 254, 391, 381))).toBe(0);
  });
});

describe('the shadow a product throws, on a new background', () => {
  it('cuts a wide soft shadow loose from a product of another colour', () => {
    const { alpha, size, found } = correction(vase);
    expect(released(vase, beside)).toBeGreaterThan(0.99);
    let left = 0, taken = 0;
    for (let i = 0; i < alpha.length; i += 1) {
      const x = i % size + 0.5, y = Math.floor(i / size) + 0.5, kept = Math.min(alpha[i]!, found!.most![i]!);
      const near = [-3, 0, 3].some(dx => [-3, 0, 3].some(dy => vaseShape(x + dx, y + dy)));
      if (!near && kept > 5) left += 1;
      if (vaseShape(x - 2, y) && vaseShape(x + 2, y) && vaseShape(x, y + 2) && vaseShape(x, y - 2) && kept < 250) taken += 1;
    }
    expect(left).toBe(0);
    expect(taken).toBe(0);
  });

  it('keeps it as light lost: dark at the foot, fading to nothing before the frame', () => {
    const { found, size } = correction(vase), shadow = found!.shadow!;
    const spot = box(318, 366, 330, 378), lost = 1 - 0.61 ** 2.2;
    expect(meanOver(shadow, size, spot) / 255).toBeGreaterThan(lost * 0.8);
    expect(meanOver(shadow, size, spot) / 255).toBeLessThan(lost * 1.05);
    expect(meanOver(shadow, size, box(400, 360, 412, 372))).toBeLessThan(meanOver(shadow, size, spot) * 0.6);
    // No step anywhere a person could see as a cut edge, away from the vase itself.
    let steepest = 0;
    for (let y = 330; y < 440; y += 1) for (let x = 322; x < 500; x += 1) steepest = Math.max(steepest, Math.abs(shadow[y * size + x]! - shadow[y * size + x + 1]!), Math.abs(shadow[y * size + x]! - shadow[(y + 1) * size + x]!));
    expect(steepest).toBeLessThanOrEqual(12);
    for (let i = 0; i < size; i += 1) for (const at of [i, (size - 1) * size + i, i * size, i * size + size - 1]) expect(shadow[at]).toBe(0);
  });

  it('makes up none: not under a product without one, not in a gap, not from a dark band across the sweep', () => {
    expect(correction({ ...vase, shadow: undefined, swallows: false }).found?.shadow ?? null).toBeNull();
    const { found, size } = correction({ ...vase, shadow: (x, y) => cast(x, y) * (1 - 0.07 * Math.exp(-(((y - 270) / 26) ** 2))) });
    expect(meanOver(found!.shadow!, size, box(20, 235, 160, 320))).toBeLessThan(2);
    const gapped = correction(mug);
    expect(meanOver(gapped.found!.shadow!, gapped.size, handleGap)).toBe(0);
  });

  it('keeps a shadow reddened by a red product', () => {
    const red: Picture = { ...vase, swallows: false, colour: () => [176, 70, 50], warmShadow: pool(310, 372, 90, 26, 0.3) };
    const { found, size } = correction(red);
    expect(meanOver(found!.shadow!, size, box(318, 366, 330, 378))).toBeGreaterThan(120);
  });

  it('leaves a product cut by the bottom of the frame without one', () => {
    const { found } = correction({ ...vase, product: box(170, 110, 300, 512), shadow: pool(320, 450, 60, 30, 0.4), swallows: false });
    expect(found?.shadow ?? null).toBeNull();
  });
});

describe('a shadow the matte holds, beside a product it cannot be told from', () => {
  const PALE: RGB = [240, 240, 239], shade = (colour: RGB, k: number): RGB => [colour[0] * k, colour[1] * k, colour[2] * k];
  const stand = box(170, 130, 320, 385);
  const held = (picture: Omit<Picture, 'shadow' | 'swallows'>, shadow = pool(320, 388, 120, 22, 0.45)): Picture => ({ backdrop: PALE, shadow, swallows: true, ...picture });

  const dark = held({ product: stand, colour: () => [24, 24, 25] });
  const footed = held({ product: stand, colour: (_x, y) => shade([214, 212, 208], 1 - 0.6 * Math.max(0, (y - 315) / 70) ** 1.5) });
  const faint: Picture = { backdrop: [246, 246, 245], product: stand, colour: x => shade([30, 30, 33], 1 - 0.35 * Math.max(0, (x - 220) / 110)), swallows: true,
    shadow: (x, y) => pool(320, 385, 165, 30, 0.3)(x, y) * pool(240, 383, 95, 8, 0.5)(x, y) * pool(380, 350, 120, 95, 0.1)(x, y) };
  it.each([['a black box', dark], ['a black box with a hint of blue', faint], ['a white box with a grey foot', footed]])('leaves the shadow itself where only brightness parts it from %s', (_name, picture) => {
    expect(released(picture, box(324, 378, 400, 392))).toBe(0);
  });

  const tan = { backdrop: [206, 176, 140] as RGB, product: stand, colour: (_x: number, y: number) => shade([176, 138, 98], 1 - 0.45 * Math.max(0, (y - 280) / 105)) };
  const line = (x: number, y: number) => cast(x, y) * pool(245, 389, 75, 7, 0.5)(x, y);
  it.each([
    ['a tan boot on a tan floor', held({ ...tan, blur: 3 }, cast)],
    ['a steel box on cream', held({ backdrop: CREAM, product: stand, colour: x => shade([168, 169, 172], 1 - 0.2 * Math.sin(x / 20)), blur: 3 }, line)],
    ['a cream box on a tan floor', held({ backdrop: [206, 176, 140], product: stand, colour: vase.colour, blur: 3 }, cast)],
    ['a shoe with a white panel', held({ product: box(120, 250, 395, 385), colour: (x, y) => y >= 366 ? [120, 170, 150] : y < 335 || x < 260 ? [40, 70, 120] : shade(PALE, 1 - 0.45 * (395 - x) / 135), blur: 3 }, pool(270, 388, 170, 14, 0.4))],
  ] as [string, Picture][])('takes no more than stray edge pixels of %s that is out of focus', (_name, picture) => {
    const { alpha, size, found } = correction(picture);
    let taken = 0;
    for (let i = 0; i < alpha.length; i += 1) if (picture.product(i % size + 0.5, Math.floor(i / size) + 0.5) && (found?.most?.[i] ?? 255) < 128) taken += 1;
    expect(taken).toBeLessThan(60);
  });

  it('cuts it loose from a product a little out of focus, and takes none of the product', () => {
    const blurred: Picture = { ...vase, blur: 1.5 };
    expect(released(blurred, beside)).toBeGreaterThan(0.99);
    expect(released(blurred, (x, y) => [-4, 0, 4].every(d => vaseShape(x + d, y) && vaseShape(x, y + d)))).toBe(0);
  });

  it('still cuts it loose where the contact line is dark and warm', () => {
    expect(released({ ...held(tan, line), warmShadow: pool(245, 388, 80, 8, 0.35) }, box(326, 365, 380, 385))).toBeGreaterThan(0.99);
  });
});

describe('where a kept shadow begins and ends', () => {
  const plain: Picture = { ...vase, swallows: false };
  const near = pool(330, 376, 60, 26, 0.4);
  const shadowOf = (picture: Picture): Uint8Array => correction(picture).found!.shadow!;

  it('leaves no pale line against the product, however steeply the contact darkens', () => {
    const picture: Picture = { ...plain, product: box(170, 110, 300, 380.5), shadow: (x, y) => cast(x, y) * pool(235, 381, 90, 3, 0.6)(x, y) }, shadow = shadowOf(picture);
    for (const y of [381, 382, 383]) expect(meanOver(shadow, SIZE, box(230, y, 240, y + 1)) / 255).toBeGreaterThan(0.9 * (1 - picture.shadow!(235, y + 0.5) ** 2.2));
    // Under the edge pixel, half product, too.
    expect(meanOver(shadow, SIZE, box(230, 380, 240, 381)) / 255).toBeGreaterThan(0.5);
  });

  it('reads the contact where the matte ends in a last trace of product, too', () => {
    const picture: Picture = { ...plain, product: box(170, 110, 300, 380), shadow: (x, y) => cast(x, y) * pool(235, 381, 90, 3, 0.6)(x, y) }, { rgba } = draw(picture), alpha = heldMatte(picture);
    for (let x = 170; x < 300; x += 1) alpha[380 * SIZE + x] = 1;
    const shadow = findBackdropInMatte(SIZE, SIZE, rgba, alpha)!.shadow!;
    expect(meanOver(shadow, SIZE, box(230, 380, 240, 381)) / 255).toBeGreaterThan(0.9 * (1 - picture.shadow!(235, 380.5) ** 2.2));
  });

  it('ends one that runs out of the frame before the frame, and one that runs on and on before it is far', () => {
    const shadow = shadowOf({ ...plain, product: box(60, 110, 160, 390), shadow: (x, y) => 1 - 0.4 * (x > 110 ? 1 : 0) * Math.exp(-(((y - 385) / 24) ** 2)) });
    for (let y = 0; y < SIZE; y += 1) expect(shadow[y * SIZE + SIZE - 1]).toBe(0);
    expect(meanOver(shadow, SIZE, box(165, 380, 185, 390))).toBeGreaterThan(90);
    expect(meanOver(shadow, SIZE, box(270, 380, 420, 390))).toBe(0);
    const cut = shadowOf({ ...plain, product: box(330, 110, 460, 390), shadow: (x, y) => 1 - 0.4 * Math.exp(-(((y - 385) / 24) ** 2)) });
    // Two thirds of the light is gone there in the photo; a background that ends dark would show the frame.
    expect(meanOver(cut, SIZE, box(494, 380, 504, 390))).toBeLessThan(30);
  });

  it('leaves the unevenness of a clear backdrop out of it', () => {
    const shadow = shadowOf({ ...plain, shadow: near, mottle: 0.012 });
    for (const spot of [box(124, 330, 150, 356), box(120, 380, 160, 420), box(230, 430, 300, 460)]) expect(meanOver(shadow, SIZE, spot)).toBeLessThan(0.1);
  });

  it('takes neither a mark elsewhere on the floor nor a coloured mat for one', () => {
    const marked = shadowOf({ ...plain, shadow: (x, y) => near(x, y) * pool(120, 400, 10, 6, 0.4)(x, y) });
    expect(meanOver(marked, SIZE, box(114, 396, 126, 404))).toBe(0);
    const mat = box(120, 370, 480, 430), matted = correction({ ...plain, shadow: undefined, product: (x, y) => vaseShape(x, y) || mat(x, y), colour: (x, y) => vaseShape(x, y) ? plain.colour(x, y) : [60, 110, 190] });
    const bare = findBackdropInMatte(SIZE, SIZE, matted.rgba, heldMatte({ ...plain, shadow: undefined }));
    expect(bare?.shadow ? meanOver(bare.shadow, SIZE, box(330, 385, 440, 425)) : 0).toBe(0);
  });
});

describe('the backdrop as one surface', () => {
  const fit = (picture: Picture) => fitBackdrop(SIZE, SIZE, draw(picture).rgba, heldMatte(picture));
  it('is none where the backdrop is dark or busy, or shows in one corner only', () => {
    expect(fit(unshadowedMug)).not.toBeNull();
    expect(fit({ ...unshadowedMug, backdrop: [70, 68, 66] })).toBeNull();
    expect(fit({ ...unshadowedMug, mottle: 0.25 })).toBeNull();
    expect(fit({ ...unshadowedMug, product: (x, y) => x < 450 || y < 450 })).toBeNull();
  });
});

describe('what Ask asks of the correction', () => {
  const signal = new AbortController().signal;
  /** Ask's draft on a photo twice the working size. */
  function preparing(options: { picture?: Picture; face?: boolean; matte?: Uint8Array; marked?: boolean; byContrast?: boolean; preview?: () => Uint8Array; revision?: () => number } = {}) {
    const picture = options.picture ?? mug, work = draw(picture), identity = {};
    return createSubjectBackgroundPreparation({
      read: () => ({ identity, width: SIZE * 2, height: SIZE * 2, revision: options.revision?.() ?? 1, sourceTier: 'S1' }),
      capture: () => null,
      capturePreview: () => ({ width: SIZE, height: SIZE, data: options.preview?.() ?? work.rgba }),
      cutout: async () => ({ alpha: options.matte ?? heldMatte(picture), guidedByRegion: options.marked === true, method: options.face ? 'portrait' : options.byContrast ? 'contrast' : 'plain-background', faceGrid: options.face ? { grid: new Float32Array(256 * 256), portraitEvidence: true,
        preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: SIZE, sourceHeight: SIZE, resizedWidth: 256, resizedHeight: 256, padLeft: 0, padTop: 0 } } : null }),
    });
  }

  it('leaves the matte of a photo with a face alone: an arm rings skin and blur that colour cannot settle', async () => {
    const plain = await preparing().getReplacementBackgroundDraft(signal), portrait = await preparing({ face: true }).getReplacementBackgroundDraft(signal);
    expect(meanOver(plain!.alpha, SIZE, handleGap)).toBeGreaterThan(250);
    expect(meanOver(portrait!.alpha, SIZE, handleGap)).toBe(0);
  });

  it('lets that much less of the new colour through where the product throws shadow', async () => {
    const preparation = preparing(), mask = (await preparation.getReplacementBackgroundDraft(signal))!.alpha, spot = box(345, 384, 360, 392);
    // Of the light lost there, about 60%.
    expect(255 - meanOver(mask, SIZE, spot)).toBeGreaterThan(0.45 * 255);
    expect(255 - meanOver(mask, SIZE, spot)).toBeLessThan(0.75 * 255);
    expect(meanOver(mask, SIZE, box(480, 100, 500, 200))).toBe(255);
    const full = (await preparation.getReplacementBackground(signal))!, spotAtFull = box(690, 768, 720, 784);
    expect(Math.abs(meanOver(full, SIZE * 2, spotAtFull) - meanOver(mask, SIZE, spot))).toBeLessThan(4);
  });

  it('says where that shadow lies, for the fill, and says nothing of hair, a face or a product without one', async () => {
    const draft = (await preparing().getReplacementBackgroundDraft(signal))!, grid = readFloorShadow({ ...draft.floorShadow })!;
    expect(Math.max(...grid.strength)).toBeGreaterThan(0.45 * 255);
    expect((await preparing({ face: true }).getReplacementBackgroundDraft(signal))!.floorShadow).toBeNull();
    expect((await preparing({ picture: unshadowedMug }).getReplacementBackgroundDraft(signal))!.floorShadow).toBeNull();
    // The helper that also answers for soft edges finds a shadow here; no floor was fitted, so it is not passed on.
    const alpha = heldMatte(mug), { rgba } = draw({ ...mug, mottle: 0.4 }), source = { identity: {}, width: SIZE, height: SIZE, revision: 1, sourceTier: 'S0' as const };
    const uneven = createSubjectBackgroundPreparation({ read: () => source, capture: () => rgba, cutout: async () => ({ alpha, method: 'plain-background' }) });
    expect((await uneven.getReplacementBackgroundDraft(signal))!.floorShadow).toBeNull();
  });

  const WHITE: RGB = [250, 250, 250], crate = box(280, 120, 440, 400), letter = (x0: number, y0: number): Shape => (x, y) => box(x0, y0, x0 + 6, y0 + 34)(x, y) || box(x0, y0 + 28, x0 + 20, y0 + 34)(x, y);
  const caption: Shape = (x, y) => [40, 70, 100, 130].some(at => letter(at, 240)(x, y)), words: Shape = (x, y) => [180, 230, 280].some(at => letter(at, 230)(x, y));
  const plate = box(110, 150, 400, 350), face = box(122, 162, 388, 338), tub = box(170, 180, 340, 380), lid = box(170, 150, 340, 184), lidFace = box(174, 154, 336, 180);
  const captioned: Picture = { backdrop: WHITE, product: (x, y) => crate(x, y) || caption(x, y), colour: (x, y) => crate(x, y) ? [70, 44, 34] : [168, 168, 170] };
  const plaque: Picture = { backdrop: WHITE, product: plate, colour: (x, y) => words(x, y) ? [205, 205, 206] : face(x, y) ? [243, 244, 245] : [150, 151, 153] };
  const lidded: Picture = { backdrop: [240, 238, 234], shadow: soft, product: (x, y) => tub(x, y) || lid(x, y), colour: (x, y) => lidFace(x, y) ? [246, 244, 240] : lid(x, y) ? [176, 160, 140] : [214, 190, 150] };

  it.each([
    ['words beside the product', captioned, crate, caption],
    ['a pale face with words on it', plaque, (x: number, y: number) => plate(x, y) && !face(x, y), face],
    ['a pale lid above a soft shadow', lidded, tub, lidFace],
  ] as const)('keeps %s that the matte left out, alike in the draft and at full size', async (_, picture, matted, part) => {
    const preparation = preparing({ picture, matte: heldMatte({ ...picture, product: matted }) });
    const draft = (await preparation.getReplacementBackgroundDraft(signal))!.alpha, keep = (await preparation.getReplacementBackground(signal))!;
    const atFull = (shape: Shape): Shape => (x, y) => shape(x / 2, y / 2), open = box(20, 20, 500, 100);
    expect(meanOver(draft, SIZE, part)).toBeLessThan(0.05 * 255);
    expect(meanOver(keep, SIZE * 2, atFull(part))).toBeLessThan(0.05 * 255);
    expect(meanOver(draft, SIZE, open)).toBeGreaterThan(254);
    expect(meanOver(keep, SIZE * 2, atFull(open))).toBeGreaterThan(254);
  });

  it('gives no result where pale product runs into the backdrop, alike in the draft and at full size, until the person marks it', async () => {
    const tuft = (x: number, y: number): number => Math.max(0, 1 - Math.hypot((x - 180) / 95, (y - 250) / 120));
    const picture: Picture = { backdrop: WHITE, product: (x, y) => crate(x, y) || tuft(x, y) > 0,
      colour: (x, y) => { const t = tuft(x, y) * (0.7 + 0.3 * Math.sin((x + y) * 0.35)); return crate(x, y) ? [70, 44, 34] : [250 - 75 * t, 250 - 25 * t, 250 - 50 * t]; } };
    const matte = heldMatte({ ...picture, product: crate });
    const unmarked = preparing({ picture, matte }), marked = preparing({ picture, matte, marked: true });
    expect(await unmarked.getReplacementBackgroundDraft(signal)).toBeNull();
    expect(await unmarked.getReplacementBackground(signal)).toBeNull();
    expect(await marked.getReplacementBackgroundDraft(signal)).not.toBeNull();
    expect(await marked.getReplacementBackground(signal)).not.toBeNull();
  });

  it('gives no result from an outline found by contrast alone, alike in the draft and at full size, until the person marks it', async () => {
    const unmarked = preparing({ byContrast: true }), marked = preparing({ byContrast: true, marked: true });
    expect(await unmarked.getReplacementBackgroundDraft(signal)).toBeNull();
    expect(await unmarked.getReplacementBackground(signal)).toBeNull();
    expect(await marked.getReplacementBackgroundDraft(signal)).not.toBeNull();
    expect(await marked.getReplacementBackground(signal)).not.toBeNull();
  });

  it('looks once per photo, so a second colour costs no second search', async () => {
    const { rgba } = draw(mug), { rgba: other } = draw({ ...mug, clear: 0.8 });
    let pixels = rgba;
    const preparation = preparing({ preview: () => pixels }), draft = await preparation.getReplacementBackgroundDraft(signal);
    pixels = other;
    expect((await preparation.getReplacementBackgroundDraft(signal))!.alpha).toEqual(draft!.alpha);
    // A read that fails later changes nothing; one that fails before the search leaves nothing to decide with.
    pixels = new Uint8Array(0);
    expect((await preparation.getReplacementBackgroundDraft(signal))!.alpha).toEqual(draft!.alpha);
    pixels = rgba;
    const unread = preparing({ preview: () => pixels });
    await unread.getWorking(signal);
    pixels = new Uint8Array(0);
    expect(await unread.getReplacementBackgroundDraft(signal)).toBeNull();
  });

  it('drops the draft when the photo changed during the search', async () => {
    const { rgba } = draw(mug);
    let revision = 1, drafted = false;
    const preparation = preparing({ revision: () => revision, preview: () => { if (drafted) queueMicrotask(() => { revision = 2; }); return rgba; } });
    await preparation.getWorking(signal);
    drafted = true;
    expect(await preparation.getReplacementBackgroundDraft(signal)).toBeNull();
  });
});

describe('releasing proven backdrop from a full-size matte in place', () => {
  it('opens the handle and keeps the product, and leaves a matte without backdrop as it was', () => {
    const { size, rgba, alpha } = correction(mug);
    const before = alpha.slice();
    expect(releaseBackdropInMatte(size, size, rgba, alpha)).toBe(true);
    expect(meanOver(before, size, handleGap)).toBeGreaterThan(250);
    expect(meanOver(alpha, size, handleGap)).toBeLessThan(5);
    expect(meanOver(alpha, size, box(154, 169, 316, 376))).toBe(255);
    for (let i = 0; i < alpha.length; i += 1) expect(alpha[i]).toBeLessThanOrEqual(before[i]!);

    const tight = { ...unshadowedMug, seeThrough: undefined, product: body };
    const plain = draw(tight), exact = heldMatte(tight), kept = exact.slice();
    expect(releaseBackdropInMatte(plain.size, plain.size, plain.rgba, kept)).toBe(false);
    expect(kept).toEqual(exact);
  });

  it('opens a handle and the slots of a rack, one behind the other, and keeps a dot printed in the backdrop\'s own colour', () => {
    const dot = oval(228, 262, 32, 32);
    const printed = draw({ ...unshadowedMug, seeThrough: (x, y) => gap(x, y) || dot(x, y) }), alpha = heldMatte({ ...unshadowedMug });
    expect(releaseBackdropInMatte(printed.size, printed.size, printed.rgba, alpha)).toBe(true);
    expect(meanOver(alpha, SIZE, handleGap)).toBeLessThan(5);
    expect(meanOver(alpha, SIZE, dot)).toBe(255);

    const slots = [0, 1, 2, 3, 4].map(n => oval(256, 156 + n * 50, 140, 20)), slot: Shape = (x, y) => slots.some(shape => shape(x, y));
    const rack: Picture = { product: (x, y) => box(100, 120, 412, 392)(x, y) && !slot(x, y), colour: clay, seeThrough: slot };
    const { size, rgba } = draw(rack), held = heldMatte(rack);
    expect(releaseBackdropInMatte(size, size, rgba, held)).toBe(true);
    for (const n of [0, 1, 2, 3, 4]) expect(meanOver(held, size, oval(256, 156 + n * 50, 132, 15))).toBeLessThan(5);
  });

  it('takes back the matte\'s soft rim where it stood clear of this product, and keeps a faint part of another colour', () => {
    const picture = { ...unshadowedMug, seeThrough: undefined, product: body };
    const { size, rgba } = draw(picture);
    // A matte three pixels too wide on the right, ending in a soft pixel; a faint coloured thread leaves the mug's top.
    const alpha = heldMatte(picture), right = 320, top = 165;
    for (let y = 185; y < 360; y += 1) { for (let x = right; x < right + 3; x += 1) alpha[y * size + x] = 255; alpha[y * size + right + 3] = 90; }
    for (let y = top - 12; y < top; y += 1) { const i = y * size + 230; alpha[i] = 100; rgba.set([60, 90, 160, 255], i * 4); }
    expect(findBackdropInMatte(size, size, rgba, alpha)!.most![270 * size + right + 3]).toBe(255);
    expect(releaseBackdropInMatte(size, size, rgba, alpha)).toBe(true);
    expect(meanOver(alpha, size, box(right + 1, 190, right + 4, 355))).toBe(0);
    expect(alpha[(top - 6) * size + 230]).toBe(100);
    expect(meanOver(alpha, size, box(170, 185, 300, 360))).toBe(255);
  });

  it('leaves an outline whole where the edge blurs over more pixels than the fringe can be read across', () => {
    // The same tin with its edge blurred over so many pixels, in a matte that reaches two pixels past the blur.
    const TIN: RGB = [40, 70, 120], solid = box(150, 150, 350, 380), lowered = (blur: number): boolean => {
      const share = (x: number, y: number): number => Math.max(0, Math.min(1, 0.5 - Math.max(Math.abs(x - 250) - 100, Math.abs(y - 265) - 115) / blur));
      const { size, rgba } = draw({ product: () => true, colour: (x, y) => { const on = share(x, y); return [CREAM[0] + (TIN[0] - CREAM[0]) * on, CREAM[1] + (TIN[1] - CREAM[1]) * on, CREAM[2] + (TIN[2] - CREAM[2]) * on]; } });
      return releaseBackdropInMatte(size, size, rgba, heldMatte({ product: solid, colour: () => TIN, grown: blur / 2 + 1.5 }));
    };
    expect(lowered(1)).toBe(true);
    expect(lowered(12)).toBe(false);
  });

  it('keeps what only looks like backdrop: a soft grey foot, a shining pale edge, thin letters close together', () => {
    const outOf = (picture: Picture, matted: Picture = picture): Uint8Array => {
      const { size, rgba } = draw(picture), alpha = heldMatte(matted);
      releaseBackdropInMatte(size, size, rgba, alpha);
      return alpha;
    };
    // A foot out of focus fades to the floor over 30 pixels, as a cast shadow does.
    const grey: RGB = [205, 205, 204], jar = box(170, 110, 330, 330), held = (x: number, y: number): boolean => jar(x, y) || (Math.abs(x - 250) < 78 && y >= 330 && y < 368);
    const foot = (x: number, y: number): number => Math.max(0, Math.min(1, (85 - Math.abs(x - 250)) / 30)) * Math.max(0, Math.min(1, (378 - y) / 30));
    const footed: Picture = { backdrop: grey, product: jar, colour: () => [70, 100, 140], shadow: (x, y) => y < 320 ? 1 : 1 - 0.62 * foot(x, y) };
    expect(meanOver(outOf(footed, { ...footed, product: held }), SIZE, box(190, 335, 310, 362))).toBe(255);

    // Four pixels of a carton's top, clipped by the light: paler than the backdrop, and next to it in colour.
    const lip = box(130, 116, 382, 120), shining: Picture = { backdrop: [238, 238, 238], product: (x, y) => lip(x, y) || box(130, 120, 382, 410)(x, y), colour: (_, y) => y < 120 ? [250, 250, 250] : [180, 120, 30] };
    expect(meanOver(outOf(shining), SIZE, box(140, 117, 372, 120))).toBe(255);

    // Strokes three pixels wide, one apart, in a matte that also holds the gaps between them.
    const strokes: Shape = (x, y) => x >= 150 && x < 330 && (x - 150) % 4 < 3 && y >= 202 && y < 205;
    const letters: Picture = { backdrop: [236, 236, 236], product: (x, y) => box(150, 205, 330, 400)(x, y) || strokes(x, y), colour: () => [40, 40, 44] };
    expect(meanOver(outOf(letters, { ...letters, product: box(150, 202, 330, 400) }), SIZE, (x, y) => strokes(x, y) && x > 156 && x < 320)).toBeGreaterThan(250);
  });

  it('uses openGaps at one fixed size: keeps edge labels (round, rounded-rect 0.89, bar) and opens the same real openings at 320 and 800 px', () => {
    // Finding 1: off-center round label near ONE edge of the mug body must stay whole (rays outward, not through the label).
    const nearEdgeDot = oval(197, 280, 28, 28);
    const f1Pic: Picture = { ...unshadowedMug, seeThrough: (x, y) => gap(x, y) || nearEdgeDot(x, y) };
    const f1 = draw(f1Pic), f1Alpha = heldMatte({ ...unshadowedMug });
    expect(releaseBackdropInMatte(f1.size, f1.size, f1.rgba, f1Alpha)).toBe(true);
    expect(meanOver(f1Alpha, SIZE, handleGap)).toBeLessThan(5);
    expect(meanOver(f1Alpha, SIZE, nearEdgeDot)).toBe(255);

    // Finding 2: rounded-rectangle label with ~0.89 box fill (> 0.88 RECTANGLE) must stay whole.
    const rrect = (x: number, y: number) => {
      const dx = Math.abs(x - 210) - 41 + 29, dy = Math.abs(y - 280) - 41 + 29;
      return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - 29 < 0;
    };
    const f2Pic: Picture = { product: box(130, 165, 382, 380), colour: clay, seeThrough: rrect };
    const f2 = draw(f2Pic), f2Alpha = heldMatte(f2Pic);
    releaseBackdropInMatte(f2.size, f2.size, f2.rgba, f2Alpha);
    expect(meanOver(f2Alpha, SIZE, rrect)).toBe(255);

    // Rule c: a plan computed once on the fixed 512-px grid opens the same handle at 320 px (draft) and 800 px (Keep).
    const plan = planCutoutOpenings(f1.size, f1.size, f1.rgba, heldMatte({ ...unshadowedMug }));
    expect(plan.opened).not.toBeNull();
    const atScale = (target: number) => {
      const s = target / SIZE, rgba = new Uint8Array(target * target * 4).fill(255), alpha = new Uint8Array(target * target);
      for (let y = 0; y < target; y += 1) for (let x = 0; x < target; x += 1) {
        const sx = (x + 0.5) / s, sy = (y + 0.5) / s, i = y * target + x;
        const on = unshadowedMug.product(sx, sy), inHole = gap(sx, sy), inDot = nearEdgeDot(sx, sy);
        const col = on && !inDot ? clay(sx) : CREAM;
        rgba.set([Math.round(col[0]!), Math.round(col[1]!), Math.round(col[2]!), 255], i * 4);
        alpha[i] = on || inHole ? 255 : 0;
      }
      releaseBackdropInMatte(target, target, rgba, alpha, plan);
      const meanAt = (shape: Shape) => {
        let sum = 0, n = 0;
        for (let y = 0; y < target; y += 1) for (let x = 0; x < target; x += 1) if (shape((x + 0.5) / s, (y + 0.5) / s)) { sum += alpha[y * target + x]!; n += 1; }
        return sum / n;
      };
      return { handle: meanAt(handleGap), dot: meanAt(nearEdgeDot) };
    };
    const draft = atScale(320), keep = atScale(800);
    expect(draft.handle).toBeLessThan(15);
    expect(keep.handle).toBeLessThan(15);
    expect(draft.dot).toBeGreaterThan(250);
    expect(keep.dot).toBeGreaterThan(250);
  });
});
