import { describe, expect, it } from 'vitest';

import { deltaE2000Lab, srgb8ToLab } from '@/lib/marketplace/color';
import { plantDefectOnDraft, type PassingBaseCase } from './helpers';
import {
  DEFECT_KINDS,
  mulberry32,
  scoreE10Picks,
  solveLabDeltaForDe,
  type E10SheetKey,
} from './measure';

describe('plantedDefects harness helpers', () => {
  it('defines all 10 planted defect kinds in spec order', () => {
    expect(DEFECT_KINDS.map(k => k.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('produces deterministic mulberry32 sequences', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('solves CIELAB delta to hit deltaE2000 of 5.0 within 0.05', () => {
    const meanRgb = [140, 90, 70] as const;
    const base = srgb8ToLab(meanRgb[0], meanRgb[1], meanRgb[2]);
    for (const axis of ['L+', 'L-', 'a+', 'a-', 'b+', 'b-'] as const) {
      const [dL, dA, dB] = solveLabDeltaForDe(meanRgb, axis, 5);
      const de = deltaE2000Lab(base, { l: base.l + dL, a: base.a + dA, b: base.b + dB });
      expect(Math.abs(de - 5)).toBeLessThan(0.05);
    }
  });

  it('scores E10 picks against the bar (>= 9 of 18 planted, <= 30 total picked)', () => {
    const key: E10SheetKey = {
      label: 'test',
      tilePx: 104,
      tilesPerSheet: 150,
      plantedPerSheet: 6,
      sheets: [
        { sheet: 1, file: 's1.jpg', plantedTileNumbers: [1, 2, 3, 4, 5, 6], plantedKindsByTile: {} },
        { sheet: 2, file: 's2.jpg', plantedTileNumbers: [10, 20, 30, 40, 50, 60], plantedKindsByTile: {} },
        { sheet: 3, file: 's3.jpg', plantedTileNumbers: [11, 22, 33, 44, 55, 66], plantedKindsByTile: {} },
      ],
    };
    const pass = scoreE10Picks(key, [[1, 2, 3, 99], [10, 20, 30], [11, 22, 33]]);
    expect(pass).toMatchObject({ hits: 9, totalPlanted: 18, totalPicked: 10, pass: true });

    const tooManyPicks = scoreE10Picks(key, [
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      [10, 20, 30, 1, 2, 3, 4, 5, 6, 7, 8],
      [11, 22, 33, 1, 2, 3, 4, 5, 6, 7, 8],
    ]);
    expect(tooManyPicks.hits).toBe(12);
    expect(tooManyPicks.totalPicked).toBe(33);
    expect(tooManyPicks.pass).toBe(false);
  });

  it('projects mark-corner patches from output-frame corners back into source space outside the product', () => {
    const w = 200, h = 200;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    const cover = new Float32Array(w * h);
    const mask = new Uint8Array(w * h);
    for (let y = 70; y < 130; y += 1) {
      for (let x = 70; x < 130; x += 1) {
        cover[y * w + x] = 1;
        mask[y * w + x] = 255;
      }
    }
    const base = {
      key: 'synthetic/white/s2',
      scene: 'synthetic',
      backdrop: 'white',
      scale: 2,
      drawn: { w, h, d: rgba, truth: { cover, fg: new Float32Array(w * h * 3), light: new Float32Array(w * h).fill(1) } },
      draft: {
        candidate: {
          width: 100,
          height: 100,
          source: { width: w, height: h, rgba },
          mask,
          transform: {
            scale: 1,
            translateX: -50,
            translateY: -50,
            canvas: { width: 100, height: 100 },
            placedBox: { left: 20, top: 20, right: 80, bottom: 80 },
          },
          deferredRaster: { margin: 0.05, requiresSubject: true, maxMainPieces: 1 },
        },
      },
    } as unknown as PassingBaseCase;

    const mutated = plantDefectOnDraft(base, { kind: 'mark-corner', baseKey: base.key, corner: 0 });
    // Output corner (12..18, 12..18) maps under inverse transform (+50, +50) to source (62..68, 62..68).
    let paintedInExpectedCorner = 0;
    for (let y = 62; y < 66; y += 1) {
      for (let x = 62; x < 66; x += 1) {
        if (mutated.mask[y * w + x] === 255) paintedInExpectedCorner += 1;
      }
    }
    expect(paintedInExpectedCorner).toBeGreaterThan(0);
    // Source corner (12, 12) would be off-canvas in output space and must stay untouched.
    expect(mutated.mask[12 * w + 12]).toBe(0);
  });
});
