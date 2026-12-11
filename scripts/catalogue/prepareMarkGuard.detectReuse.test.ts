import { describe, expect, it, vi } from 'vitest';

import { analyzePhotoForBrandMarks, buildLocalMethodMarkEvidence, methodBrandMarkAnalysisProbe as probe } from '@/lib/automation/generalImage/methodBrandMarks';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { learnBrandMarks } from '@/lib/marketplace/brandMarks';
import { createPrepareMarkGuard, type CleanSourceResult } from './prepareMarkGuard';
import { createPrepareMarkGuard as createMainGuard } from './prepareMarkGuard.detectReuse.oracle';

vi.setConfig({ testTimeout: 240_000 });

type Rgb = readonly [number, number, number];
interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array }

function blank(size: number, rgb: Rgb = [252, 252, 252]): Photo {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  return { width: size, height: size, data };
}

function paint(photo: Photo, x0: number, y0: number, w: number, h: number, rgb: Rgb, alpha = 255) {
  for (let y = Math.max(0, y0); y < Math.min(photo.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(photo.width, x0 + w); x++) photo.data.set([rgb[0], rgb[1], rgb[2], alpha], (y * photo.width + x) * 4);
  }
}

function badge(photo: Photo, x: number, y: number) {
  paint(photo, x, y, 120, 40, [28, 40, 62]);
  for (let glyph = 0; glyph < 5; glyph++) paint(photo, x + 12 + glyph * 20, y + 6, 12, 28, [250, 250, 250]);
}

interface SceneOptions {
  readonly mark?: boolean;
  /** Product leg `gap` px from the badge: the primary exclusion guard refuses it and the template fallback runs. */
  readonly gap?: number;
  readonly secondMark?: boolean;
  /** A dark bar left of the badge, so the cleaned plate's edge meets ink (a mark-like edge after the clean). */
  readonly edgeBar?: boolean;
  readonly transparent?: boolean;
}

/** A 1000 px catalogue photo: a product block and a bottom-right badge of five white glyphs on a dark plate. */
function scene(variant: number, options: SceneOptions = {}): Photo {
  const photo = blank(1000);
  paint(photo, 240 - variant * 40, 120 + variant * 35, 480 + variant * 50, 550 - variant * 40, [36, 70, 115]);
  if (options.gap !== undefined) {
    paint(photo, 650, 600, 234, 24, [70, 82, 98]);
    paint(photo, 860, 600, 24, 320 - options.gap, [70, 82, 98]);
  }
  if (options.mark !== false) badge(photo, 840, 920);
  if (options.secondMark) badge(photo, 40, 40);
  if (options.edgeBar) paint(photo, 822, 918, 14, 44, [30, 30, 30]);
  if (options.transparent) paint(photo, 0, 0, 1000, 300, [0, 0, 0], 0);
  return photo;
}

const learnFrom = [0, 1, 2].map(v => encodeRgba8Png(scene(v)));
async function guards() {
  const branch = createPrepareMarkGuard(learnFrom.length), main = createMainGuard(learnFrom.length);
  const iterate = async function* () { for (const bytes of learnFrom) yield bytes; };
  await branch.learn(iterate());
  await main.learn(iterate());
  return { branch, main };
}

function comparable(result: CleanSourceResult) {
  return { ...result, bytes: result.bytes ? Array.from(result.bytes) : null, grownMask: result.grownMask ? Array.from(result.grownMask) : undefined };
}

async function counted<T>(run: () => Promise<T>) {
  const before = { ...probe };
  const value = await run();
  return { value, analyses: probe.analyses - before.analyses, reused: probe.reused - before.reused };
}

describe('prepare mark guard reuses detect\'s analysis for the template-fallback evidence', () => {
  it('matches main\'s guard on every scene and analyses the photo once on the evidence route', async () => {
    const { branch, main } = await guards();
    const cases: [string, Photo][] = [
      ['one corner mark', scene(1)],
      ['template fallback (mark near the product)', scene(0, { gap: 6 })],
      ['mark touching the cleaned mask edge', scene(1, { gap: 2 })],
      ['mark far from the product', scene(2, { gap: 60 })],
      ['two marks', scene(1, { secondMark: true })],
      ['two marks on the fallback route', scene(0, { gap: 6, secondMark: true })],
      ['clean leaves a mark-like edge', scene(0, { gap: 6, edgeBar: true })],
      ['no mark', scene(1, { mark: false })],
      ['transparent source', scene(1, { transparent: true })],
    ];
    const outcomes: Record<string, string> = {};
    let fallbackRoutes = 0;
    for (const [name, photo] of cases) {
      const bytes = encodeRgba8Png(photo);
      const mainRun = await counted(() => main.cleanSource(bytes.slice()));
      const branchRun = await counted(() => branch.cleanSource(bytes.slice()));
      expect(comparable(branchRun.value), name).toEqual(comparable(mainRun.value));
      const evidence = branchRun.value.finding?.evidence as { guardOutcome?: string; templateFallbackRefusal?: string } | undefined;
      outcomes[name] = evidence?.templateFallbackRefusal ?? evidence?.guardOutcome ?? branchRun.value.finding?.reason ?? 'clean';
      // Main analyses the photo twice on the evidence route (detect, then buildLocalMethodMarkEvidence); the branch once.
      expect(branchRun.analyses, name).toBe(mainRun.analyses - branchRun.reused);
      expect(branchRun.reused, name).toBeLessThanOrEqual(1);
      fallbackRoutes += branchRun.reused;
    }
    expect(branch.stats()).toEqual(main.stats());
    expect(main.stats().reached).toBeGreaterThan(0);
    expect(fallbackRoutes).toBe(main.stats().reached);
    expect(outcomes).toMatchObject({
      'one corner mark': 'applied',
      'template fallback (mark near the product)': 'template-fallback-applied',
      'no mark': 'clean',
    });
    console.info('[detect-reuse] outcomes', JSON.stringify(outcomes), 'fallback evidence routes', fallbackRoutes);
  });

  it('uses a precomputed analysis only for the same buffer, dimensions and set', async () => {
    const photos = [0, 1, 2].map(v => scene(v));
    const set = learnBrandMarks(photos.map(p => ({ width: p.width, height: p.height, rgba: p.data })));
    const other = learnBrandMarks(photos.map(p => ({ width: p.width, height: p.height, rgba: p.data })));
    const photo = scene(1);
    const image = { width: photo.width, height: photo.height, rgba: photo.data };
    const analysis = analyzePhotoForBrandMarks(image, set);
    const plain = await buildLocalMethodMarkEvidence(image, set, 'd');
    const variants = [
      { label: 'same buffer and set', precomputed: { image, markSet: set, analysis }, reuse: 1 },
      { label: 'copied buffer', precomputed: { image: { ...image, rgba: image.rgba.slice() }, markSet: set, analysis }, reuse: 0 },
      { label: 'other set object', precomputed: { image, markSet: other, analysis }, reuse: 0 },
      { label: 'other dimensions', precomputed: { image: { ...image, width: 500, height: 2000 }, markSet: set, analysis }, reuse: 0 },
      { label: 'none', precomputed: null, reuse: 0 },
    ];
    for (const { label, precomputed, reuse } of variants) {
      const run = await counted(() => buildLocalMethodMarkEvidence(image, set, 'd', precomputed));
      expect(run.reused, label).toBe(reuse);
      expect(run.analyses, label).toBe(1 - reuse);
      expect(run.value, label).toEqual(plain);
    }
  });
});
