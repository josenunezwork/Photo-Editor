import { describe, expect, it } from 'vitest';
import { measureCatalogueSetRow, type CatalogueSetRowMetrics } from '@/lib/automation/generalImage/catalogueSetSummary';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { deriveSetTarget } from './deriveSetTarget';

type Rgb3 = readonly [number, number, number];
const EDGE = 250;

/** Synthetic sample measured on a 250 px downscale; `source` is the full-size header dimension it stands for. */
function sample(id: string, options: {
  readonly bg: Rgb3;
  readonly fg?: Rgb3;
  readonly margin?: number;
  readonly productWidth?: number;
  readonly shadow?: 'contact' | 'right' | null;
  readonly source?: { readonly width: number; readonly height: number };
}): CatalogueSetRowMetrics {
  const { bg } = options;
  const fg = options.fg ?? [40, 90, 160];
  const top = Math.round((options.margin ?? 0.08) * EDGE);
  const h = EDGE - 2 * top;
  const w = options.productWidth ?? 120;
  const x0 = Math.round((EDGE - w) / 2);
  const base = top + h;
  const ellipse = options.shadow === 'contact' ? { x: EDGE / 2, y: base, rx: w * 0.62, ry: 6 }
    : options.shadow === 'right' ? { x: x0 + w * 1.5, y: base - h * 0.25, rx: w * 0.55, ry: h * 0.3 } : null;
  const data = new Uint8Array(EDGE * EDGE * 4);
  for (let y = 0; y < EDGE; y++) {
    for (let x = 0; x < EDGE; x++) {
      const p = (y * EDGE + x) * 4;
      const inside = x >= x0 && x < x0 + w && y >= top && y < base;
      let c: Rgb3 = inside ? fg : bg;
      if (!inside && ellipse) {
        const d = ((x - ellipse.x) / ellipse.rx) ** 2 + ((y - ellipse.y) / ellipse.ry) ** 2;
        if (d < 1) c = [0, 1, 2].map(i => encodeLinear(SRGB8_TO_LINEAR[bg[i]!]! * (1 - 0.4 * (1 - d)))) as unknown as Rgb3;
      }
      data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255;
    }
  }
  const row = measureCatalogueSetRow({ photoId: id, raster: { width: EDGE, height: EDGE, data } });
  return { ...row, width: options.source?.width ?? 1000, height: options.source?.height ?? 1000 };
}

const WARM: Rgb3 = [0xf4, 0xf2, 0xee];
const FG: readonly Rgb3[] = [[40, 90, 160], [180, 60, 50], [60, 140, 70], [200, 150, 30], [120, 50, 140]];
const fiveWarm = (source?: { width: number; height: number }) =>
  FG.map((fg, i) => sample(`s${i}`, { bg: WARM, fg, productWidth: 100 + i * 8, shadow: 'contact', source }));

describe('deriveSetTarget', () => {
  it('fits a 1000 px cohort: 1000 x 1000, warm backdrop, 8% margin, contact shadow kept, small sources keep size', () => {
    const t = deriveSetTarget(fiveWarm(), { folderLongEdges: [1000, 1000, 1000, 1000, 1000, 320, 320] });
    expect(t.schema).toBe('catalogue-set-target-v1');
    expect(t.target.width).toBe(1000);
    expect(t.target.height).toBe(1000);
    expect(t.target.background).toBe('#f4f2ee');
    expect(Math.abs(t.target.margin - 0.08)).toBeLessThanOrEqual(0.005);
    expect(t.target.shadow).toBe('keep');
    expect(t.target.maxEnlargement).toBe(1.25);
    expect(t.target.whenTooSmall).toBe('keep-size');
    expect(t.target.baselineFraction).toBeCloseTo(0.92, 2);
    expect(t.cohortFit).toEqual({ longEdgeCount: 7, qualifyingCount: 5, qualifyingP25LongEdge: 1000, smallSourceCount: 2 });
    expect(t.sampleAgreement.shadowConsensus).toBe('contact (5/5)');
    expect(t.sampleAgreement.incompatibleSampleIds).toEqual([]);
    expect(t.warnings.join(' ')).toContain('2 source(s)');
  });

  it('snaps the canvas to the standard ladder from the qualifying cohort and keeps needs-check when nothing is small', () => {
    expect(deriveSetTarget(fiveWarm({ width: 1600, height: 1600 })).target).toMatchObject({ width: 1600, height: 1600, whenTooSmall: 'needs-check' });
    expect(deriveSetTarget(fiveWarm({ width: 2400, height: 2400 })).target).toMatchObject({ width: 2000, height: 2000 });
    expect(deriveSetTarget(fiveWarm({ width: 1400, height: 1400 })).target).toMatchObject({ width: 1200, height: 1200 });
    // Thumbnails alone: smallest canvas, every source keeps its size.
    const thumbs = deriveSetTarget(fiveWarm({ width: 320, height: 320 }));
    expect(thumbs.target).toMatchObject({ width: 1000, height: 1000, whenTooSmall: 'keep-size' });
    expect(thumbs.cohortFit.smallSourceCount).toBe(5);
    // Portrait samples get a 4:5 canvas.
    expect(deriveSetTarget(fiveWarm({ width: 1600, height: 2000 })).target).toMatchObject({ width: 1600, height: 2000 });
  });

  it('leaves out a disagreeing sample, snaps near-white to #ffffff and derives shadow consensus', () => {
    const odd = [...fiveWarm().slice(0, 4), sample('grey', { bg: [200, 200, 200], shadow: 'contact' })];
    const t = deriveSetTarget(odd);
    expect(t.sampleAgreement.incompatibleSampleIds).toEqual(['grey']);
    expect(t.target.background).toBe('#f4f2ee');
    expect(t.sampleAgreement.backgroundDe00Max).toBeGreaterThan(8);

    const white = deriveSetTarget(FG.slice(0, 3).map((fg, i) => sample(`w${i}`, { bg: [254, 254, 254], fg, shadow: null })));
    expect(white.target.background).toBe('#ffffff');
    expect(white.target.shadow).toBe('remove');
    expect(white.sampleAgreement.shadowConsensus).toBe('none (3/3)');

    const mixed = deriveSetTarget([
      sample('a', { bg: WARM, shadow: 'contact' }), sample('b', { bg: WARM, fg: FG[1], shadow: 'contact' }),
      sample('c', { bg: WARM, fg: FG[2], productWidth: 80, shadow: 'right' }), sample('d', { bg: WARM, fg: FG[3], productWidth: 80, shadow: 'right' }),
    ]);
    expect(mixed.sampleAgreement.shadowStyle).toBe('mixed');
    expect(mixed.target.shadow).toBe('keep');
  });

  it('refuses fewer than 3 or more than 12 samples', () => {
    const rows = fiveWarm();
    expect(() => deriveSetTarget(rows.slice(0, 2))).toThrow(RangeError);
    expect(() => deriveSetTarget([...rows, ...rows, ...rows])).toThrow(RangeError);
  });
});
