import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import {
  measureCatalogueSetRow,
  summarizeCatalogueSetMetrics,
  type CatalogueSetRowMetrics,
} from './catalogueSetSummary';
import type { Raster } from './layerProgramTypes';

type Rgb3 = readonly [number, number, number];

/** Synthetic studio shot: a coloured box product on a sweep, with an optional linear-light shadow ellipse. */
export function studioRaster(options: {
  readonly size?: number;
  readonly bg: Rgb3;
  readonly fg: Rgb3;
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly shadow?: 'contact' | 'right' | null;
  readonly opacity?: number;
}): Raster {
  const size = options.size ?? 200;
  const { bg, fg, box } = options;
  const data = new Uint8Array(size * size * 4);
  const op = options.opacity ?? 0.45;
  const cx = box.x + box.w / 2;
  const base = box.y + box.h;
  // Contact: thin ellipse under the base. Right: a long ellipse cast to the right of the product, on the floor.
  const ellipse = options.shadow === 'contact'
    ? { x: cx, y: base, rx: box.w * 0.62, ry: 8 }
    : options.shadow === 'right'
      ? { x: box.x + box.w + box.w * 0.55, y: base - box.h * 0.25, rx: box.w * 0.6, ry: box.h * 0.3 }
      : null;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4;
      const inside = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
      let c: Rgb3 = inside ? fg : bg;
      if (!inside && ellipse) {
        const d = ((x - ellipse.x) / ellipse.rx) ** 2 + ((y - ellipse.y) / ellipse.ry) ** 2;
        if (d < 1) {
          const k = 1 - op * (1 - d);
          c = [0, 1, 2].map(i => encodeLinear(SRGB8_TO_LINEAR[bg[i]!]! * k)) as unknown as Rgb3;
        }
      }
      data[p] = c[0];
      data[p + 1] = c[1];
      data[p + 2] = c[2];
      data[p + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}

const TINTED: Rgb3 = [0xec, 0xe8, 0xe0];
const COLOURS: readonly Rgb3[] = [[180, 60, 50], [40, 90, 160], [60, 140, 70], [200, 150, 30], [120, 50, 140], [30, 120, 130]];

/** Clean row i: varied product colour and width, same top margin and ground line (+-1 px jitter). */
function cleanBox(i: number) {
  const w = 96 + ((i * 7) % 5) * 4;
  return { x: Math.round(100 - w / 2) + ((i % 3) - 1), y: 30 + (i % 2), w, h: 130 };
}

function plantedSet(): { rows: CatalogueSetRowMetrics[]; planted: Record<string, string> } {
  const rows: CatalogueSetRowMetrics[] = [];
  for (let i = 0; i < 12; i++) {
    const fg = COLOURS[i % COLOURS.length]!;
    let raster: Raster;
    if (i === 3) raster = studioRaster({ bg: TINTED, fg, box: cleanBox(i), shadow: null }); // shadow stripped
    else if (i === 7) raster = studioRaster({ bg: [255, 255, 255], fg, box: cleanBox(i), shadow: 'contact' }); // clipped white
    else if (i === 10) raster = studioRaster({ bg: TINTED, fg, box: { ...cleanBox(i), y: cleanBox(i).y + 20 }, shadow: 'contact' }); // 10% drop
    else raster = studioRaster({ bg: TINTED, fg, box: cleanBox(i), shadow: 'contact' });
    rows.push(measureCatalogueSetRow({ photoId: `p${i}`, raster }));
  }
  return { rows, planted: { p3: 'shadow-style', p7: 'backdrop-de00', p10: 'groundline-y' } };
}

describe('measureCatalogueSetRow', () => {
  it('measures a tinted sweep, four margins, ground line and a contact shadow', () => {
    const row = measureCatalogueSetRow({
      photoId: 'a',
      raster: studioRaster({ bg: TINTED, fg: [180, 60, 50], box: { x: 50, y: 30, w: 100, h: 130 }, shadow: 'contact' }),
    });
    expect(row.backdropRgb).toEqual(TINTED);
    expect(row.backdropPlain).toBe(true);
    expect(row.subjectBox).toEqual({ x: 50, y: 30, width: 100, height: 130 });
    expect(row.margins).toEqual({ left: 0.25, top: 0.15, right: 0.25, bottom: 0.2 });
    expect(row.groundlineY).toBe(0.8);
    expect(row.shadow.style).toBe('contact');
    expect(row.shadow.opacity).toBeGreaterThan(0.1);
    expect(row.shadow.opacity).toBeLessThan(0.45);
    expect(Math.abs(row.shadow.directionDeg!)).toBeLessThan(5);
  });

  it('tells a directional shadow from a contact one and reports no shadow when there is none', () => {
    const right = measureCatalogueSetRow({
      photoId: 'r',
      raster: studioRaster({ bg: TINTED, fg: [40, 90, 160], box: { x: 30, y: 40, w: 70, h: 120 }, shadow: 'right' }),
    });
    expect(right.shadow.style).toBe('directional');
    expect(right.shadow.directionDeg!).toBeGreaterThan(45);
    expect(right.subjectBox).toEqual({ x: 30, y: 40, width: 70, height: 120 });
    const none = measureCatalogueSetRow({
      photoId: 'n',
      raster: studioRaster({ bg: TINTED, fg: [40, 90, 160], box: { x: 50, y: 30, w: 100, h: 130 }, shadow: null }),
    });
    expect(none.shadow.style).toBe('none');
    expect(none.shadow.opacity).toBeNull();
  });

  it('uses a supplied subject mask so a neutral grey product is not read as shadow', () => {
    const box = { x: 50, y: 30, w: 100, h: 130 };
    const raster = studioRaster({ bg: [255, 255, 255], fg: [150, 150, 150], box, shadow: 'contact' });
    const bare = measureCatalogueSetRow({ photoId: 'g', raster });
    // Without a mask the neutral product and its shadow are inseparable: fail closed to unknown.
    expect(bare.shadow.style).toBe('unknown');
    const mask = new Uint8Array(200 * 200);
    for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) mask[y * 200 + x] = 255;
    const masked = measureCatalogueSetRow({ photoId: 'g', raster, subjectMask: mask });
    expect(masked.subjectBox).toEqual({ x: 50, y: 30, width: 100, height: 130 });
    expect(masked.shadow.style).toBe('contact');
  });

  it('does not measure shadows on a busy border', () => {
    const raster = studioRaster({ bg: TINTED, fg: [180, 60, 50], box: { x: 50, y: 30, w: 100, h: 130 }, shadow: 'contact' });
    for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x += 2) {
      const p = (y * 200 + x) * 4;
      if (x < 40 || x >= 160) { raster.data[p] = 40; raster.data[p + 1] = 40; raster.data[p + 2] = 40; }
    }
    const row = measureCatalogueSetRow({ photoId: 'busy', raster });
    expect(row.backdropPlain).toBe(false);
    expect(row.shadow.style).toBe('unknown');
  });
});

describe('summarizeCatalogueSetMetrics', () => {
  it('flags each planted single-axis outlier against the set-median tinted backdrop, with no false positives', () => {
    const { rows, planted } = plantedSet();
    const set = summarizeCatalogueSetMetrics(rows);
    expect(set.schema).toBe('catalogue-set-metrics-v1');
    expect(set.backdrop.hex).toBe('#ece8e0');
    expect(set.shadow.style).toBe('contact');
    expect(set.shadow.styleCounts).toEqual({ none: 1, contact: 11, directional: 0 });
    expect(set.margins.top?.median).toBe(0.155);
    expect(set.groundlineY?.median).toBeCloseTo(0.81, 1);
    const flagged = Object.fromEntries(set.rows.filter(r => r.flags.length).map(r => [r.photoId, r.flags.map(f => f.metric)]));
    expect(Object.keys(flagged).sort()).toEqual(Object.keys(planted).sort());
    for (const [id, metric] of Object.entries(planted)) expect(flagged[id]).toContain(metric);
    expect(flagged.p10).toEqual(expect.arrayContaining(['margin-top', 'margin-bottom', 'groundline-y']));
    expect(flagged.p7).toEqual(['backdrop-de00']);
    expect(flagged.p3).toEqual(['shadow-style']);
    expect(set.outlierCount).toBe(3);
    // The clipped-white row is ~6 ΔE00 from the tinted set median; the tinted rows are 0.
    expect(set.rows.find(r => r.photoId === 'p7')!.backdropDe00).toBeGreaterThan(4);
    expect(set.rows.find(r => r.photoId === 'p0')!.backdropDe00).toBe(0);
  });

  it('is deterministic and byte-identical across runs', () => {
    expect(JSON.stringify(summarizeCatalogueSetMetrics(plantedSet().rows)))
      .toBe(JSON.stringify(summarizeCatalogueSetMetrics(plantedSet().rows)));
  });

  it('calls a split set mixed, flags nothing under 3 rows, and stays unknown when shadows are unmeasurable', () => {
    const mk = (i: number, shadow: 'contact' | 'right' | null) => measureCatalogueSetRow({
      photoId: `m${i}`,
      raster: studioRaster({ bg: TINTED, fg: COLOURS[i % 6]!, box: { x: 30, y: 40, w: 70, h: 120 }, shadow }),
    });
    const mixed = summarizeCatalogueSetMetrics([mk(0, 'contact'), mk(1, 'contact'), mk(2, 'right'), mk(3, 'right'), mk(4, null)]);
    expect(mixed.shadow.style).toBe('mixed');
    expect(mixed.rows.every(r => !r.flags.some(f => f.metric === 'shadow-style'))).toBe(true);
    const two = summarizeCatalogueSetMetrics(plantedSet().rows.slice(6, 8));
    expect(two.outlierCount).toBe(0);
    const unknown = summarizeCatalogueSetMetrics(plantedSet().rows.map(r => ({ ...r, shadow: { ...r.shadow, style: 'unknown' as const } })));
    expect(unknown.shadow.style).toBe('unknown');
  });
});
