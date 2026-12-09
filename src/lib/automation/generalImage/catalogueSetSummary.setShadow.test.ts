import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import {
  circularMadDeg,
  circularMedianDeg,
  measureCatalogueSetRow,
  summarizeCatalogueSetMetrics,
  type CatalogueSetRowMetrics,
} from './catalogueSetSummary';
import type { Raster } from './layerProgramTypes';

type Rgb3 = readonly [number, number, number];
const BG: Rgb3 = [0xec, 0xe8, 0xe0];
const FG: Rgb3 = [40, 90, 160];

function row(id: string, directionDeg: number | null, softness: number | null = null): CatalogueSetRowMetrics {
  return {
    photoId: id, width: 200, height: 200, backdropRgb: BG, backdropLab: [92, 0.5, 4], backdropPlain: true,
    subjectBox: { x: 50, y: 30, width: 100, height: 130 },
    margins: { left: 0.25, top: 0.15, right: 0.25, bottom: 0.2 }, groundlineY: 0.8,
    shadow: directionDeg === null
      ? { style: 'none', opacity: null, directionDeg: null, coverage: 0, softness: null }
      : { style: 'directional', opacity: 0.3, directionDeg, coverage: 0.2, softness },
  };
}

/** Product box with a floor ellipse to its right; `edge` is the fraction of the radius the opacity ramps over. */
function softRaster(edge: number, jitter = 0): Raster {
  const size = 200;
  const data = new Uint8Array(size * size * 4);
  const box = { x: 30, y: 40, w: 70, h: 120 };
  const e = { x: box.x + box.w + 40 + jitter, y: 135, rx: 45, ry: 24 };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4;
      const inside = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
      let c: Rgb3 = inside ? FG : BG;
      if (!inside) {
        const r = Math.sqrt(((x - e.x) / e.rx) ** 2 + ((y - e.y) / e.ry) ** 2);
        if (r < 1) {
          const k = 1 - 0.45 * Math.min(1, (1 - r) / edge);
          c = [0, 1, 2].map(i => encodeLinear(SRGB8_TO_LINEAR[BG[i]!]! * k)) as unknown as Rgb3;
        }
      }
      data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}

describe('circular direction spread', () => {
  it('takes the circular median and MAD across the +-180 seam', () => {
    expect(circularMedianDeg([175, -178, 179])).toBeCloseTo(179, 6);
    expect(circularMadDeg([175, -178, 179])).toBeLessThan(5);
  });

  it('leaves sets away from the seam exactly linear', () => {
    expect(circularMedianDeg([10, 20, 35, -5])).toBe(15);
    expect(circularMedianDeg([-80, -90, -100])).toBe(-90);
  });

  it('does not flag shadows straddling the seam, and flags one true outlier', () => {
    const rows = [
      row('a', 175), row('b', -178), row('c', 179), row('d', -177), row('e', -176), row('f', 178),
      row('out', 90),
    ];
    const summary = summarizeCatalogueSetMetrics(rows);
    expect(summary.shadow.directionDeg!.median).toBeGreaterThan(170);
    const flagged = summary.rows.filter(r => r.flags.some(f => f.metric === 'shadow-direction')).map(r => r.photoId);
    expect(flagged).toEqual(['out']);
  });
});

describe('shadow softness', () => {
  it('measures soft shadows softer than hard ones', () => {
    const soft = measureCatalogueSetRow({ photoId: 's', raster: softRaster(1) });
    const hard = measureCatalogueSetRow({ photoId: 'h', raster: softRaster(0.02) });
    expect(soft.shadow.softness!).toBeGreaterThan(0.1);
    expect(hard.shadow.softness!).toBeLessThan(0.03);
  });

  it('flags the one hard-edged row in a set of soft shadows, and only that row', () => {
    const rows: CatalogueSetRowMetrics[] = [];
    for (let i = 0; i < 8; i++) rows.push(measureCatalogueSetRow({ photoId: `s${i}`, raster: softRaster(0.8 + 0.05 * i, i % 3) }));
    rows.push(measureCatalogueSetRow({ photoId: 'hard', raster: softRaster(0.02) }));
    const summary = summarizeCatalogueSetMetrics(rows);
    expect(summary.shadow.softness!.count).toBe(9);
    const flagged = summary.rows.filter(r => r.flags.some(f => f.metric === 'shadow-softness')).map(r => r.photoId);
    expect(flagged).toEqual(['hard']);
  });

  it('keeps null for rows without a shadow and never flags them', () => {
    const rows = [row('a', 0, 0.2), row('b', 0, 0.21), row('c', 0, 0.19), row('d', 0, 0.2), row('none', null)];
    const summary = summarizeCatalogueSetMetrics(rows);
    expect(rows[4]!.shadow.softness).toBeNull();
    expect(summary.shadow.softness!.count).toBe(4);
    expect(summary.rows[4]!.flags.filter(f => f.metric !== 'shadow-style')).toEqual([]);
    const bare = measureCatalogueSetRow({
      photoId: 'n',
      raster: { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).map((_, i) => (i % 4 === 3 ? 255 : 240)) },
    });
    expect(bare.shadow.softness ?? null).toBeNull();
  });
});
