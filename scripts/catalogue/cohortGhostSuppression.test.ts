import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { outsideWrites } from '../engine-eval/removalMaskAtlas';
import { suppressCatalogueInkGhosts } from './cohortGhostSuppression';

const ink = { rgb: [209, 74, 54] as const, opacity: 0.69 };
const grey = [80, 80, 80, 255];
const mix = (rgb: number[], opacity: number) => [
  ...ink.rgb.map((pigment, c) => Math.round(rgb[c]! * (1 - opacity) + pigment * opacity)), 255,
];

function scene(width = 83, height = 71) {
  const data = new Uint8Array(width * height * 4);
  const permission = new Uint8Array(width * height);
  for (let i = 0; i < permission.length; i++) data.set(grey, i * 4);
  const source: Raster = { width, height, data };
  const draft = { ...source, data: data.slice() };
  const offset = (x: number, y: number) => y * width + x;
  for (let y = 26; y < 43; y++) {
    for (let x = 24; x < 44; x++) permission[offset(x, y)] = 255;
  }
  function paint(x: number, y: number, original: number[], fill = original) {
    source.data.set(original, 4 * offset(x, y));
    draft.data.set(fill, 4 * offset(x, y));
  }
  return { source, draft, permission, offset, paint };
}

describe('catalogue ink ghost suppression', () => {
  it.each([[83, 71], [149, 127]])('locks transparency, protection, and mask edge on %i × %i', (width, height) => {
    const { source, draft, permission, paint, offset } = scene(width, height);
    const protectedPixels = new Uint8Array(permission.length);
    protectedPixels[offset(25, 29)] = 255;
    permission[offset(27, 29)] = 254;
    const retained = mix(grey, 0.42);
    for (const x of [23, 24, 25, 27]) paint(x, 29, mix(grey, 0.65), retained);
    paint(26, 29, mix(grey, 0.65), [...retained.slice(0, 3), 254]);
    paint(24, 30, grey, retained);
    const { raster, stats } = suppressCatalogueInkGhosts(source, draft, permission, ink, protectedPixels);
    expect(stats).toMatchObject({ entered: 1, corrected: 1, sourceRejected: 1 });
    expect(stats.examined).toBeGreaterThan(300);
    const only = new Uint8Array(permission.length);
    only[offset(24, 29)] = 255;
    expect(outsideWrites(draft, raster, only)).toBe(0);
    for (let c = 0; c < 3; c++) expect(Math.abs(raster.data[4 * offset(24, 29) + c]! - grey[c]!)).toBeLessThanOrEqual(1);
    expect(draft.data.slice(4 * offset(24, 29), 4 * offset(24, 29) + 4)).toEqual(Uint8Array.from(retained));
  });

  it('requires evidence above the clean ring envelope even when the local fill is redder', () => {
    const { source, draft, permission, paint } = scene();
    const warm = mix(grey, 0.30);
    for (let y = 16; y < 22; y++) for (let x = 25; x < 44; x++) paint(x, y, warm);
    paint(33, 34, warm);
    const { raster, stats } = suppressCatalogueInkGhosts(source, draft, permission, ink);
    expect(stats).toMatchObject({ entered: 1, envelopeRejected: 1, corrected: 0 });
    expect(raster).toBe(draft);
  });

  it('rejects gold and tan with excess opponent chroma', () => {
    const { source, draft, permission, paint } = scene();
    paint(33, 34, [231, 166, 58, 255]);
    paint(34, 34, [119, 106, 89, 255]);
    const { raster, stats } = suppressCatalogueInkGhosts(source, draft, permission, ink);
    expect(stats).toMatchObject({ entered: 1, hueRejected: 2, corrected: 0 });
    expect(raster).toBe(draft);
  });

  it('discriminates either side of the 18-degree cone when the crimson ratio alone accepts both', () => {
    const { source, draft, permission, paint, offset } = scene();
    paint(33, 34, [150, 60, 78, 255]);
    paint(34, 34, [150, 60, 79, 255]);
    const { raster, stats } = suppressCatalogueInkGhosts(source, draft, permission, ink);
    expect(stats).toMatchObject({ entered: 1, hueRejected: 1, corrected: 1 });
    const corrected = new Uint8Array(permission.length);
    corrected[offset(33, 34)] = 255;
    expect(outsideWrites(draft, raster, corrected)).toBe(0);
  });
});
