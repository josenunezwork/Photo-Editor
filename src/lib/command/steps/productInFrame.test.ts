import { describe, expect, it, vi } from 'vitest';
import { HAND_BUILT_MIN_MARGIN } from '@/lib/automation/generalImage/methodHandBuiltLimits';
import { alphaExtent, planLayout } from '@/lib/marketplace/layout';
import {
  findProductMaskOnPage,
  planProductInFrame,
  PRODUCT_IN_FRAME_DEFAULT_FILL,
  PRODUCT_IN_FRAME_DEFAULT_MARGIN,
  PRODUCT_IN_FRAME_MISSING_MASK_COPY,
  PRODUCT_IN_FRAME_TIGHT_MARGIN,
  PRODUCT_IN_FRAME_WIDE_MARGIN,
  readProductInFrameWish,
  type ProductFramePage,
} from './productInFrame';
import { aboutTheThing } from './thingBefore';

/** Deterministic PRNG (Mulberry32) for seeded everyday wordings nobody trained on. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSeededEverydayWordings(seed: number, count: number): readonly string[] {
  const next = mulberry32(seed);
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
  const items = [
    'teapot', 'handbag', 'planter', 'kettle', 'thermos', 'pitcher', 'sneaker', 'bracelet',
    'carafe', 'satchel', 'lantern', 'coaster', 'teacup', 'candle', 'perfume', 'earring',
    'backpack', 'vase', 'jar', 'mug',
  ] as const;
  const leads = ['', 'please ', 'can you ', 'could you ', 'now ', 'ok, '] as const;
  const tails = ['', ' please', ' thanks'] as const;
  const templates: readonly ((noun: string) => string)[] = [
    noun => `put the ${noun} in the middle and make it a bit bigger`,
    noun => `center the ${noun} and make it larger`,
    noun => `move the ${noun} right in the middle of the frame`,
    noun => `make the ${noun} bigger and centered`,
    noun => `have the ${noun} fill more of the frame`,
    noun => `fit the page round the ${noun} with an even margin`,
    noun => `bring the ${noun} closer and center it`,
    noun => `give the ${noun} even margins all around`,
    noun => `make the ${noun} take up more of the photo and sit in the center`,
    noun => `the ${noun} looks too small, center it and make it bigger`,
    noun => `recenter the ${noun} with less empty space around it`,
    noun => `frame the ${noun} cleanly in the middle`,
  ];
  const generated = new Set<string>();
  let guard = 0;
  while (generated.size < count && guard < 400) {
    guard += 1;
    const noun = pick(items);
    const body = pick(templates)(noun);
    generated.add(`${pick(leads)}${body}${pick(tails)}`.trim());
  }
  return [...generated];
}

function makeRectMask(
  width: number,
  height: number,
  rect: Readonly<{ x: number; y: number; w: number; h: number }>,
  options: Readonly<{ invert?: boolean; rgba?: boolean; edgeAlpha?: number }> = {},
): Uint8Array {
  const { invert = false, rgba = false, edgeAlpha } = options;
  const out = new Uint8Array(width * height * (rgba ? 4 : 1));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inside = x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
      const onEdge = inside && (x === rect.x || x === rect.x + rect.w - 1 || y === rect.y || y === rect.y + rect.h - 1);
      const subjectByte = !inside ? 0 : onEdge && edgeAlpha !== undefined ? edgeAlpha : 255;
      const byte = invert ? 255 - subjectByte : subjectByte;
      if (rgba) {
        const idx = (y * width + x) * 4;
        out[idx] = byte;
        out[idx + 1] = byte;
        out[idx + 2] = byte;
        out[idx + 3] = 255;
      } else {
        out[y * width + x] = byte;
      }
    }
  }
  return out;
}

function whiteBackgroundPage(width: number, height: number, extra: Partial<ProductFramePage['layers'][number]> = {}): ProductFramePage {
  return {
    width,
    height,
    layers: [
      { id: 'photo-1', name: 'clay-mug', type: 'raster', visible: true, hasMask: false },
      {
        id: 'bg-1',
        name: 'White Background',
        type: 'adjustment',
        visible: true,
        hasMask: true,
        maskEnabled: true,
        effects: [{ enabled: true, type: 'color-fill', params: { color: '#ffffff', opacity: 1, subjectSafeMask: true } }],
        ...extra,
      },
    ],
  };
}

describe('productInFrame', () => {
  it('reads the four wordings after a white background with the project default margin (7.5% -> 85% fill)', () => {
    const four = [
      'put the product in the middle and make it a bit bigger',
      'in the middle and a bit bigger',
      'make the product larger and centered',
      'make the mug bigger and in the middle',
    ];
    for (const sentence of four) {
      expect(readProductInFrameWish(sentence), sentence).toMatchObject({
        kind: 'product-in-frame',
        margin: PRODUCT_IN_FRAME_DEFAULT_MARGIN,
        marginPermille: 75,
        targetFill: PRODUCT_IN_FRAME_DEFAULT_FILL,
        square: false,
      });
    }
  });

  it('reads 20 seeded everyday wordings nobody trained on', () => {
    const wordings = makeSeededEverydayWordings(20261228, 20);
    expect(wordings).toHaveLength(20);
    for (const wording of wordings) {
      const wish = readProductInFrameWish(wording);
      expect(wish, wording).not.toBeNull();
      expect(wish!.margin).toBeGreaterThanOrEqual(PRODUCT_IN_FRAME_TIGHT_MARGIN);
      expect(wish!.margin).toBeLessThanOrEqual(PRODUCT_IN_FRAME_DEFAULT_MARGIN);
    }
  });

  it('rejects whole-photo resizes, text/overlay/editor targets, non-frame middles and other tools', () => {
    const mustNotLandHere = [
      'make the photo bigger',
      'in the middle of the text',
      'make the image larger',
      'put the headline in the middle and make it bigger',
      'center the logo and make it larger',
      'center the product on pure white at 1000 x 1000',
      'in the middle of the table',
      'put it on the left and make it bigger',
      'brighten the middle',
      'remove the spot in the middle',
      'make the background white and center it',
      'make it warmer and centered',
      'grow the selection',
      'make the layer bigger',
      'crop to 4:5 and center it',
      'is it in the middle?',
      "don't center it",
      'resize the picture to 2000 x 2000',
    ];
    expect(mustNotLandHere.length).toBeGreaterThanOrEqual(10);
    for (const sentence of mustNotLandHere) {
      expect(readProductInFrameWish(sentence), sentence).toBeNull();
      expect(readProductInFrameWish(sentence, { hasBackgroundMask: true }), `${sentence} (with mask)`).toBeNull();
    }
    // Bare pronoun size alone stays null when there is no background mask on the page.
    expect(readProductInFrameWish('make it a bit bigger')).toBeNull();
    expect(readProductInFrameWish('make it a bit bigger', { hasBackgroundMask: true })).not.toBeNull();
  });

  it('matches planLayout and alphaExtent using the kept white-background mask with zero new outline', () => {
    const width = 200, height = 160;
    const rect = { x: 20, y: 36, w: 60, h: 80 };
    const storedBgMask = makeRectMask(width, height, rect, { invert: true, rgba: true, edgeAlpha: 192 });
    const subjectAlpha = Float32Array.from({ length: width * height }, (_, i) => 1 - storedBgMask[i * 4]! / 255);
    const expectedExtent = alphaExtent(subjectAlpha, { width, height })!;
    const expectedLayout = planLayout(expectedExtent, { width, height }, {
      fill: { min: null, targetMin: 0.8, targetMax: 0.9, layoutTarget: PRODUCT_IN_FRAME_DEFAULT_FILL },
      exportCanvas: { width, height },
    });

    const readMask = vi.fn(() => ({ width, height, data: storedBgMask }));
    const wish = readProductInFrameWish('put the product in the middle and make it a bit bigger')!;
    const result = planProductInFrame({ page: whiteBackgroundPage(width, height), wish, readMask });

    expect(readMask).toHaveBeenCalledTimes(1);
    expect(result.kind).toBe('planned');
    if (result.kind !== 'planned') return;
    expect(result.maskSource.kind).toBe('background-fill');
    expect(result.maskSource.backdrop).toEqual({ transparent: false, rgb: [255, 255, 255] });
    expect(result.margin).toBe(0.075);
    expect(result.targetFill).toBe(0.85);
    expect(result.subject).toEqual(expectedExtent);
    expect(result.layout).toEqual(expectedLayout);
    // Limiting axis (height) has even 7.5% margins top and bottom; horizontal axis is centered.
    expect(result.layout.placedBox.top).toBeCloseTo(height * 0.075, 5);
    expect(height - result.layout.placedBox.bottom).toBeCloseTo(height * 0.075, 5);
    expect(result.layout.placedBox.left).toBeCloseTo(width - result.layout.placedBox.right, 5);
    // Product is close to the left edge so fitting the centered frame extends past x = 0.
    expect(result.crop.pastEdges).toBe(true);
    expect(result.crop.x).toBeLessThan(0);
    expect(Math.abs(result.crop.width / result.crop.height - width / height)).toBeLessThan(1 / result.crop.height);
  });

  it('tightens to HAND_BUILT_MIN_MARGIN when already near 85% fill, supports explicit %, wide room and square', () => {
    const width = 200, height = 200;
    const largeMask = makeRectMask(width, height, { x: 15, y: 15, w: 170, h: 170 }, { invert: true });
    const larger = planProductInFrame({
      page: whiteBackgroundPage(width, height),
      wish: readProductInFrameWish('put the product in the middle and make it a bit bigger')!,
      readMask: () => ({ width, height, data: largeMask }),
    });
    expect(larger.kind === 'planned' ? larger.margin : null).toBe(HAND_BUILT_MIN_MARGIN);
    expect(larger.kind === 'planned' ? larger.targetFill : null).toBe(0.9);

    const explicit = readProductInFrameWish('center the candle with 10% margin and make it square')!;
    expect(explicit).toMatchObject({ margin: 0.1, marginPermille: 100, targetFill: 0.8, square: true, explicitMargin: true });
    const clamped = readProductInFrameWish('center the candle with 1% margin')!;
    expect(clamped.margin).toBe(0.02);
    const wide = readProductInFrameWish('center the lamp with more breathing room')!;
    expect(wide.margin).toBe(PRODUCT_IN_FRAME_WIDE_MARGIN);

    const tallMask = makeRectMask(300, 200, { x: 80, y: 40, w: 60, h: 100 }, { invert: true });
    const squared = planProductInFrame({
      page: whiteBackgroundPage(300, 200),
      wish: explicit,
      readMask: () => ({ width: 300, height: 200, data: tallMask }),
    });
    expect(squared.kind).toBe('planned');
    if (squared.kind === 'planned') {
      expect(squared.crop.width).toBe(squared.crop.height);
      expect(squared.crop.width).toBe(Math.round(100 / 0.8));
    }
  });

  it('uses an existing masked raster layer with offset and inverted polarity', () => {
    const page: ProductFramePage = {
      width: 240,
      height: 200,
      layers: [{
        id: 'photo-1',
        name: 'mug',
        type: 'raster',
        visible: true,
        hasMask: true,
        maskEnabled: true,
        maskProperties: { density: 1, inverted: true },
        offset: { x: 20, y: 10 },
        size: { w: 200, h: 160 },
      }],
    };
    const maskSource = findProductMaskOnPage(page);
    expect(maskSource).toMatchObject({ kind: 'masked-photo', invertStoredMask: true, invertEffectiveMask: false });
    const stored = makeRectMask(200, 160, { x: 40, y: 20, w: 80, h: 100 }, { invert: true });
    const effective = makeRectMask(200, 160, { x: 40, y: 20, w: 80, h: 100 }, { invert: false });
    const wish = readProductInFrameWish('center the mug')!;
    const fromStored = planProductInFrame({ page, wish, readMask: () => ({ width: 200, height: 160, data: stored }) });
    const fromEffective = planProductInFrame({ page, wish, readMask: () => ({ width: 200, height: 160, data: effective, effective: true }) });
    expect(fromStored.kind).toBe('planned');
    expect(fromEffective).toEqual(fromStored);
    if (fromStored.kind === 'planned') {
      expect(fromStored.subject).toEqual({ x: 60, y: 30, width: 80, height: 100 });
    }
  });

  it('returns one plain sentence without calling readMask when no mask is on the page, or when the mask is disabled or blank', () => {
    const wish = readProductInFrameWish('put the product in the middle and make it a bit bigger')!;
    const flatPage: ProductFramePage = {
      width: 400,
      height: 300,
      layers: [{ id: 'photo-1', name: 'mug', type: 'raster', visible: true, hasMask: false }],
    };
    const readMask = vi.fn();
    const flatResult = planProductInFrame({ page: flatPage, wish, readMask });
    expect(readMask).not.toHaveBeenCalled();
    expect(flatResult).toEqual({ kind: 'missing-mask', message: PRODUCT_IN_FRAME_MISSING_MASK_COPY });
    // One plain sentence, no exclamation mark, never names Flatten.
    expect(PRODUCT_IN_FRAME_MISSING_MASK_COPY).not.toMatch(/flatten|!/iu);
    expect(PRODUCT_IN_FRAME_MISSING_MASK_COPY.split(/[.!?]+/u).filter(Boolean)).toHaveLength(1);

    const disabledMask = whiteBackgroundPage(200, 200, { maskEnabled: false });
    expect(findProductMaskOnPage(disabledMask)).toBeNull();

    const zeroDensity = whiteBackgroundPage(200, 200, { maskProperties: { density: 0 } });
    expect(findProductMaskOnPage(zeroDensity)).toBeNull();

    const blankRasterPage: ProductFramePage = {
      width: 80,
      height: 80,
      layers: [{ id: 'photo-1', name: 'mug', type: 'raster', visible: true, hasMask: true, maskEnabled: true }],
    };
    const blankAllWhite = new Uint8Array(80 * 80).fill(255);
    expect(planProductInFrame({
      page: blankRasterPage,
      wish,
      readMask: () => ({ width: 80, height: 80, data: blankAllWhite }),
    })).toEqual({ kind: 'missing-mask', message: PRODUCT_IN_FRAME_MISSING_MASK_COPY });
  });

  it('stops aboutTheThing from turning product-in-frame wishes into layer or mask commands while keeping text and layer commands', () => {
    expect(aboutTheThing('make it a bit bigger', 'layer')).toBeNull();
    expect(aboutTheThing('put it in the middle and make it a bit bigger', 'layer')).toBeNull();
    expect(aboutTheThing('center it and make it larger', 'mask')).toBeNull();
    expect(aboutTheThing('make it a bit bigger', 'text')).toBe('make the text a bit bigger');
    expect(aboutTheThing('hide it', 'layer')).toBe('hide the layer');
    expect(aboutTheThing('put it on the left', 'layer')).toBe('put the layer on the left');
    expect(aboutTheThing('feather it', 'selection')).toBe('feather the selection');
  });
});
