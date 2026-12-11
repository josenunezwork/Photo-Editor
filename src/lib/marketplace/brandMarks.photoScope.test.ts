import { describe, expect, it, vi } from 'vitest';

import {
  brandMarkAssemblyTestHooks,
  findBrandMark,
  learnBrandMarks,
  verifyBrandMarkTemplateOnSource,
  withBrandMarkPhotoScope,
  type BrandMarkRaster,
} from './brandMarks';

vi.setConfig({ testTimeout: 180_000 });

type Rgb = readonly [number, number, number];
const hooks = brandMarkAssemblyTestHooks;
const probe = hooks.resampleProbe;

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array }

function blank(width: number, height: number, rgb: Rgb = [252, 252, 252]): Photo {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  return { width, height, data };
}

function paint(photo: Photo, x0: number, y0: number, w: number, h: number, rgb: Rgb) {
  for (let y = Math.max(0, y0); y < Math.min(photo.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(photo.width, x0 + w); x++) photo.data.set([rgb[0], rgb[1], rgb[2], 255], (y * photo.width + x) * 4);
  }
}

interface SceneOptions {
  readonly mark?: boolean;
  /** Product leg `gap` px from the badge: the primary exclusion guard refuses it and the template fallback runs. */
  readonly gap?: number;
  readonly centreText?: boolean;
  readonly backdrop?: Rgb;
  readonly scale?: number;
}

/** A catalogue photo: a product block and a corner badge of five white glyphs on a dark plate. */
function scene(variant: number, options: SceneOptions = {}): Photo {
  const s = options.scale ?? 1;
  const size = Math.round(1000 * s);
  const photo = blank(size, size, options.backdrop);
  const r = (v: number) => Math.round(v * s);
  paint(photo, r(240 - variant * 40), r(120 + variant * 35), r(480 + variant * 50), r(550 - variant * 40), [36, 70, 115]);
  if (options.gap !== undefined) {
    paint(photo, r(650), r(600), r(234), r(24), [70, 82, 98]);
    paint(photo, r(860), r(600), r(24), r(320 - options.gap), [70, 82, 98]);
  }
  if (options.mark !== false) {
    paint(photo, r(840), r(920), r(120), r(40), [28, 40, 62]);
    for (let glyph = 0; glyph < 5; glyph++) paint(photo, r(852 + glyph * 20), r(926), r(12), r(28), [250, 250, 250]);
  }
  if (options.centreText) for (let glyph = 0; glyph < 9; glyph++) paint(photo, 300 + glyph * 44, 760, 14, 40, [20, 20, 20]);
  return photo;
}

describe('withBrandMarkPhotoScope', () => {
  const set = () => learnBrandMarks([0, 1, 2].map(v => raster(scene(v))));
  const raster = (photo: Photo): BrandMarkRaster => ({ width: photo.width, height: photo.height, rgba: photo.data });

  it('gives another photo and a copy of the same pixels no hits from the first photo scope', async () => {
    const marks = set();
    const a = raster(scene(1));
    const copy = { ...a, rgba: a.rgba.slice() };
    const fresh = (() => { const m = probe.memoHits; findBrandMark(copy, marks); return probe.memoHits - m; })();
    await withBrandMarkPhotoScope(a, async () => {
      const first = findBrandMark(a, marks);
      expect(first).not.toBeNull();
      const calls = probe.photoScopeCalls, hits = probe.memoHits;
      // Same pixels in another buffer: a per-call scope, the same hits as a first call, none from `a`'s scope.
      expect(findBrandMark(copy, marks)).toEqual(first);
      expect(probe.photoScopeCalls - calls).toBe(0);
      expect(probe.memoHits - hits).toBe(fresh);
      // Same buffer read through a raster of other dimensions is not served from the scope either.
      const reshaped = { width: a.width / 2, height: a.height * 2, rgba: a.rgba };
      findBrandMark(reshaped, marks);
      expect(probe.photoScopeCalls - calls).toBe(0);
      // Back on `a`: the photo scope serves it.
      expect(findBrandMark(a, marks)).toEqual(first);
      expect(probe.photoScopeCalls - calls).toBe(1);
    });
    expect(hooks.photoScopeCount()).toBe(0);
  });

  it('keeps interleaved async photos apart and matches main on each', async () => {
    const marks = set();
    const a = raster(scene(1)), b = raster(scene(2, { gap: 6 }));
    const mainA = findBrandMark(a, marks), mainB = findBrandMark(b, marks);
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));
    const run = (photo: BrandMarkRaster) => withBrandMarkPhotoScope(photo, async () => {
      const results = [];
      for (let i = 0; i < 3; i++) { results.push(findBrandMark(photo, marks)); await tick(); }
      return results;
    });
    const calls = probe.photoScopeCalls;
    const [ra, rb] = await Promise.all([run(a), run(b)]);
    expect(ra).toEqual([mainA, mainA, mainA]);
    expect(rb).toEqual([mainB, mainB, mainB]);
    expect(probe.photoScopeCalls - calls).toBe(6);
    expect(hooks.photoScopeCount()).toBe(0);
  });

  it('is cleared when the scoped work throws, and a nested scope on the same buffer reuses the outer one', async () => {
    const marks = set();
    const a = raster(scene(1));
    const template = marks.templates.find(t => t.corner === 'bottom-right')!;
    const found = findBrandMark(a, marks)!;
    const input = { corner: 'bottom-right' as const, templateBox: found.box, templatePatchRgba: template.patchRgba, templatePatchInk: template.patchInk };
    const mainVerify = verifyBrandMarkTemplateOnSource(a, input);
    await expect(withBrandMarkPhotoScope(a, async () => {
      await withBrandMarkPhotoScope(a, () => { findBrandMark(a, marks); });
      expect(hooks.photoScopeCount()).toBe(1);
      const labellings = probe.frameLabellings;
      expect(verifyBrandMarkTemplateOnSource(a, input)).toEqual(mainVerify);
      // The labelling the nested search made is reused by the verification.
      expect(probe.frameLabellings - labellings).toBe(0);
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(hooks.photoScopeCount()).toBe(0);
    const calls = probe.photoScopeCalls, labellings = probe.frameLabellings;
    expect(verifyBrandMarkTemplateOnSource(a, input)).toEqual(mainVerify);
    expect(probe.photoScopeCalls - calls).toBe(0);
    expect(probe.frameLabellings - labellings).toBeGreaterThan(0);
  });
});
