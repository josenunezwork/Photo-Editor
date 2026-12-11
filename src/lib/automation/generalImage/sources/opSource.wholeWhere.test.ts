import { describe, expect, it } from 'vitest';
import type { PartAtlas, PartAtlasPartMeta, ResolvedMatte, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { renderLayerSource } from './layerSourceComposite';
import * as opSource from './opSource';
import { runSource } from './runSource';
import { SourceUnavailableError } from './types';

// Read through the namespace so this file still loads against main's opSource.ts (failing-first run).
const reached = (opSource as unknown as { wholeWhereBackdropReached?: { count: number } }).wholeWhereBackdropReached ?? { count: 0 };
const { renderBackgroundLayerSource } = opSource;

const W = 64, H = 48;
const BACKDROP = [236, 236, 234, 255] as const;
const PRODUCT = [70, 32, 155, 255] as const;

type Rect = readonly [number, number, number, number];
const rectMask = (rects: readonly Rect[], width = W, height = H) => {
  const m = new Uint8Array(width * height);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * width + x] = 255;
  return m;
};

function photo(paint: readonly { mask: Uint8Array; rgba: readonly number[] }[]): RgbCrop {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set(BACKDROP, i * 4);
  for (const { mask, rgba } of paint) for (let i = 0; i < W * H; i++) if (mask[i]) data.set(rgba, i * 4);
  return { width: W, height: H, roi: { x: 0, y: 0, width: W, height: H }, data };
}

type Part = Readonly<{ id: string; kind: string; mask: Uint8Array; reliable?: boolean }>;
function atlas(parts: readonly Part[]): PartAtlas {
  const meta = (p: Part): PartAtlasPartMeta => ({ id: p.id, kind: p.kind, label: p.id, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
    coverage: 0, dominantRgb: [0, 0, 0], reliable: p.reliable !== false });
  return {
    workingSize: { width: W, height: H },
    nativeSize: { width: W, height: H },
    getMask: ref => ('part' in ref ? parts.find(p => p.id === ref.part)?.mask.slice() ?? null : null),
    isReliable: () => true,
    listPicks: () => [],
    listParts: () => parts.map(p => p.id),
    listPartMeta: () => parts.map(meta),
  };
}

const cutout = (mode: 'solid' | 'transparent' = 'solid') =>
  ({ op: 'cutout-background', params: { mode, red: 255, green: 255, blue: 255 } }) as unknown as Extract<Source, { op: string }>;
const replace = (mode: 'solid' | 'transparent' = 'solid') =>
  ({ op: 'replace-background', params: { mode, red: 255, green: 255, blue: 255 } }) as unknown as Extract<Source, { op: string }>;

const whole = () => new Uint8Array(W * H).fill(255);
const matteOf = (alpha: Uint8Array): ResolvedMatte => ({ roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true });

async function render(source: Source, crop: RgbCrop, parts: readonly Part[] | null, alpha = whole()) {
  const stage = parts ? { raster: { width: W, height: H, data: crop.data }, atlas: atlas(parts), grid: 'working' as const, frame: null,
    where: { part: 'whole-photo' } } : undefined;
  return renderLayerSource(source, crop, matteOf(alpha), stage, runSource, { width: W, height: H, data: crop.data }, 'none');
}

/** Kept = the pixel still carries its own colour (solid mode) or opaque alpha (transparent mode). */
function kept(out: Uint8Array, crop: RgbCrop, mode: 'solid' | 'transparent') {
  const k = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    k[i] = mode === 'transparent'
      ? (out[o + 3]! >= 128 ? 255 : 0)
      : (out[o] === crop.data[o] && out[o + 1] === crop.data[o + 1] && out[o + 2] === crop.data[o + 2] && !(out[o] === 255 && out[o + 1] === 255 && out[o + 2] === 255) ? 255 : 0);
  }
  return k;
}
const iou = (a: Uint8Array, b: Uint8Array) => {
  let inter = 0, union = 0;
  for (let i = 0; i < a.length; i++) { if (a[i] && b[i]) inter++; if (a[i] || b[i]) union++; }
  return union ? inter / union : 1;
};
const overlap = (a: Uint8Array, b: Uint8Array) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] && b[i]) n++; return n; };
const whiteOutside = (out: Uint8Array, subject: Uint8Array) => {
  let off = 0;
  for (let i = 0; i < subject.length; i++) if (!subject[i] && (out[i * 4] !== 255 || out[i * 4 + 1] !== 255 || out[i * 4 + 2] !== 255)) off++;
  return off;
};

async function mainMessage(source: Extract<Source, { op: string }>, crop: RgbCrop) {
  try { renderBackgroundLayerSource(source, crop, whole()); } catch (error) { return (error as Error).message; }
  throw new Error('main path rendered a whole where');
}
async function refusal(run: () => Promise<unknown>) {
  try { await run(); } catch (error) { expect(error).toBeInstanceOf(SourceUnavailableError); return (error as Error).message; }
  throw new Error('expected a refusal');
}

describe('whole-photo where on a background op takes the subject from the scene product parts', () => {
  const product = rectMask([[16, 10, 44, 40]]);
  const crop = photo([{ mask: product, rgba: PRODUCT }]);

  for (const [name, make] of [['cutout-background', cutout], ['replace-background', replace]] as const) {
    it(`${name}: kept alpha equals the product part and the rest is white`, async () => {
      const before = reached.count;
      const transparent = await render(make('transparent'), crop, [{ id: 'product', kind: 'product', mask: product }]);
      expect(iou(kept(transparent.patch.data, crop, 'transparent'), product)).toBeGreaterThan(0.98);
      const solid = await render(make('solid'), crop, [{ id: 'product', kind: 'product', mask: product }]);
      expect(iou(kept(solid.raster.data, crop, 'solid'), product)).toBeGreaterThan(0.98);
      expect(whiteOutside(solid.raster.data, product)).toBe(0);
      // Keep reads the retained alpha: it is the backdrop, so the native replay gets a normal (not whole) matte.
      expect(Array.from(solid.alpha, v => (v ? 0 : 255))).toEqual(Array.from(product));
      expect(reached.count - before).toBe(2);
    });
  }

  it('native Keep replay of the retained backdrop renders at 2x with the same subject', async () => {
    const solid = await render(cutout(), crop, [{ id: 'product', kind: 'product', mask: product }]);
    const up = (src: Uint8Array, ch: number) => {
      const out = new Uint8Array(W * 2 * H * 2 * ch);
      for (let y = 0; y < H * 2; y++) for (let x = 0; x < W * 2; x++) {
        out.set(src.subarray(((y >> 1) * W + (x >> 1)) * ch, ((y >> 1) * W + (x >> 1)) * ch + ch), (y * W * 2 + x) * ch);
      }
      return out;
    };
    const nativeCrop = { width: W * 2, height: H * 2, roi: { x: 0, y: 0, width: W * 2, height: H * 2 }, data: up(crop.data, 4) };
    const nativeOut = renderBackgroundLayerSource(cutout(), nativeCrop, up(solid.alpha, 1));
    const nativeProduct = up(product, 1);
    let keptNative = 0, wrong = 0;
    for (let i = 0; i < nativeProduct.length; i++) {
      const same = nativeOut.data[i * 4] === nativeCrop.data[i * 4] && nativeOut.data[i * 4 + 2] === nativeCrop.data[i * 4 + 2];
      if (nativeProduct[i] && same) keptNative++;
      if (!nativeProduct[i] && nativeOut.data[i * 4] !== 255) wrong++;
    }
    expect(keptNative / nativeProduct.filter(Boolean).length).toBeGreaterThan(0.98);
    expect(wrong).toBe(0);
  });
});

describe('adversarial neighbours never keep a logo or a person as subject', () => {
  const cases: readonly { name: string; crop: RgbCrop; parts: Part[]; subject: Uint8Array; never: Uint8Array }[] = (() => {
    const sameColour = rectMask([[10, 8, 40, 48]]); // touches the bottom edge, same colour as the backdrop
    const a = rectMask([[4, 10, 24, 40]]), b = rectMask([[36, 12, 60, 38]]);
    // The grounded product mask bleeds into an adjacent corner logo; the logo part must be cut back out.
    const body = rectMask([[14, 10, 46, 42]]), logo = rectMask([[46, 2, 62, 14]]), bleed = rectMask([[14, 10, 46, 42], [44, 8, 52, 14]]);
    // A person standing against the product: the product mask includes part of them.
    const goods = rectMask([[8, 6, 40, 44]]), person = rectMask([[34, 4, 54, 46]]);
    const goodsMask = rectMask([[8, 6, 44, 44]]);
    const goodsKept = goodsMask.map((v, i) => (v && !person[i] ? 255 : 0));
    return [
      { name: 'product touching a same-colour backdrop', crop: photo([{ mask: sameColour, rgba: BACKDROP }]),
        parts: [{ id: 'product', kind: 'product', mask: sameColour }], subject: sameColour, never: new Uint8Array(W * H) },
      { name: 'two products', crop: photo([{ mask: a, rgba: PRODUCT }, { mask: b, rgba: [20, 120, 60, 255] }]),
        parts: [{ id: 'product', kind: 'product', mask: a }, { id: 'product:1', kind: 'product', mask: b }],
        subject: a.map((v, i) => v | b[i]!), never: new Uint8Array(W * H) },
      { name: 'a corner logo outside the product', crop: photo([{ mask: body, rgba: PRODUCT }, { mask: logo, rgba: [200, 20, 20, 255] }]),
        parts: [{ id: 'product', kind: 'product', mask: bleed }, { id: 'corner-logo', kind: 'logo', mask: logo }],
        subject: bleed.map((v, i) => (v && !logo[i] ? 255 : 0)), never: logo },
      { name: 'a person part beside the product', crop: photo([{ mask: goods, rgba: PRODUCT }, { mask: person, rgba: [190, 150, 120, 255] }]),
        parts: [{ id: 'product', kind: 'product', mask: goodsMask }, { id: 'person:0', kind: 'person', mask: person }],
        subject: goodsKept, never: person },
    ];
  })();

  for (const c of cases) {
    for (const make of [cutout, replace]) {
      it(`${c.name} (${make().op})`, async () => {
        const out = await render(make('transparent'), c.crop, c.parts);
        const k = kept(out.patch.data, c.crop, 'transparent');
        expect(overlap(k, c.never)).toBe(0);
        expect(iou(k, c.subject)).toBeGreaterThan(0.98);
        const solid = await render(make('solid'), c.crop, c.parts);
        expect(whiteOutside(solid.raster.data, c.subject)).toBe(0);
        // Native Keep: the retained backdrop never admits the logo or person as subject either.
        expect(overlap(solid.alpha.map(v => (v ? 0 : 255)), c.never)).toBe(0);
      });
    }
  }
});

describe('main refusal and main bytes stay where the rule does not apply', () => {
  const product = rectMask([[16, 10, 44, 40]]);
  const crop = photo([{ mask: product, rgba: PRODUCT }]);

  for (const make of [cutout, replace]) {
    it(`${make().op}: no product part keeps main's SourceUnavailableError text`, async () => {
      const expected = await mainMessage(make(), crop);
      const parts: Part[] = [{ id: 'floor', kind: 'floor', mask: rectMask([[0, 24, W, H]]) }, { id: 'person:0', kind: 'person', mask: product },
        { id: 'product', kind: 'product', mask: product, reliable: false }];
      expect(await refusal(() => render(make(), crop, parts))).toBe(expected);
      expect(await refusal(() => render(make(), crop, null))).toBe(expected);
    });

    it(`${make().op}: a product part over 95% of the crop keeps main's text`, async () => {
      const expected = await mainMessage(make(), crop);
      const huge = rectMask([[0, 0, W, H - 1]]);
      expect(await refusal(() => render(make(), crop, [{ id: 'product', kind: 'product', mask: huge }]))).toBe(expected);
    });

    it(`${make().op}: a where that is not whole-crop is byte-identical with or without scene parts`, async () => {
      const before = reached.count;
      const backdrop = product.map(v => (v ? 0 : 255));
      const nearly = whole(); nearly[0] = 254;
      const parts: Part[] = [{ id: 'product', kind: 'product', mask: rectMask([[4, 4, 20, 20]]) }];
      for (const alpha of [backdrop, nearly]) {
        const withScene = await render(make(), crop, parts, alpha).catch((e: Error) => e.message);
        const without = await render(make(), crop, null, alpha).catch((e: Error) => e.message);
        expect(typeof withScene === 'string' ? withScene : Array.from(withScene.raster.data))
          .toEqual(typeof without === 'string' ? without : Array.from(without.raster.data));
      }
      expect(reached.count - before).toBe(0);
    });
  }

  it('other ops never reach the rule', async () => {
    const before = reached.count;
    const tone = { op: 'adjust-tone-colour', params: { exposureMilliEv: 300 } } as unknown as Source;
    const a = await render(tone, crop, [{ id: 'product', kind: 'product', mask: product }]);
    const b = await render(tone, crop, null);
    expect(Array.from(a.raster.data)).toEqual(Array.from(b.raster.data));
    expect(reached.count - before).toBe(0);
  });
});
