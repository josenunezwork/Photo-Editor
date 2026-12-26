import { describe, expect, it } from 'vitest';

import {
  analyzeSourceThumbnail,
  extractTargetTileDescriptors,
  findSmartCropFocus,
} from './photoMosaicAnalysis';
import { buildMosaicGrid, columnsForLongEdge, hitTestMosaicTile } from './photoMosaicGeometry';
import {
  applyTilePhotoSwap,
  descriptorDistanceSq,
  findAlternativePhotosForTile,
  matchMosaicTiles,
} from './photoMosaicMatch';
import { applyPhotographicTileTint } from './photoMosaicTint';
import type { MosaicPhotoDescriptor, MosaicTileShape } from './photoMosaicTypes';

function makeGradientImage(
  w: number,
  h: number,
  fn: (x: number, y: number) => readonly [number, number, number],
): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b] = fn(x, y);
      const o = (y * w + x) * 4;
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

function makeSyntheticPhotoPool(count: number): MosaicPhotoDescriptor[] {
  const photos: MosaicPhotoDescriptor[] = [];
  for (let i = 0; i < count; i += 1) {
    const oklab3x3 = new Float32Array(27);
    // Deterministic diverse light, hue, and internal 3×3 gradient across the pool.
    const baseL = 0.15 + 0.75 * ((i * 37) % count) / Math.max(1, count - 1);
    const baseA = -0.18 + 0.36 * ((i * 73) % count) / Math.max(1, count - 1);
    const baseB = -0.18 + 0.36 * ((i * 131) % count) / Math.max(1, count - 1);
    const gx = (((i * 19) % 11) - 5) * 0.03;
    const gy = (((i * 29) % 11) - 5) * 0.03;
    for (let ry = 0; ry < 3; ry += 1) {
      for (let rx = 0; rx < 3; rx += 1) {
        const o = (ry * 3 + rx) * 3;
        oklab3x3[o] = Math.max(0.05, Math.min(0.98, baseL + (rx - 1) * gx + (ry - 1) * gy));
        oklab3x3[o + 1] = baseA;
        oklab3x3[o + 2] = baseB;
      }
    }
    photos.push({
      photoId: `p-${i.toString()}`,
      name: `photo-${i.toString()}.jpg`,
      width: 600,
      height: 400,
      cropX: 0.5,
      cropY: 0.5,
      oklab3x3,
    });
  }
  return photos;
}

describe('photoMosaic analysis, geometry, and constrained matching', () => {
  it('distinguishes spatial light gradients inside a tile even when mean color is identical', () => {
    const leftBright = makeGradientImage(24, 24, (x) => (x < 12 ? [230, 230, 230] : [25, 25, 25]));
    const rightBright = makeGradientImage(24, 24, (x) => (x < 12 ? [25, 25, 25] : [230, 230, 230]));
    const targetLeftBright = makeGradientImage(24, 24, (x) => (x < 12 ? [225, 225, 225] : [30, 30, 30]));

    const dLeft = analyzeSourceThumbnail(leftBright, 24, 24, 4, 'square');
    const dRight = analyzeSourceThumbnail(rightBright, 24, 24, 4, 'square');
    const dTarget = analyzeSourceThumbnail(targetLeftBright, 24, 24, 4, 'square');

    expect(descriptorDistanceSq(dTarget.oklab3x3, dLeft.oklab3x3)).toBeLessThan(0.01);
    expect(descriptorDistanceSq(dTarget.oklab3x3, dRight.oklab3x3)).toBeGreaterThan(1.0);
  });

  it('focuses smart crop on an off-center high-detail subject rather than empty border', () => {
    const wide = makeGradientImage(80, 40, (x, y) => {
      // Plain neutral gray everywhere except a high-contrast colorful subject on the far right.
      if (x >= 56 && x <= 74 && y >= 8 && y <= 32) {
        return ((x + y) & 1) === 0 ? [220, 70, 50] : [30, 25, 20];
      }
      return [140, 140, 140];
    });
    const { cropX } = findSmartCropFocus(wide, 80, 40, 4, 1);
    expect(cropX).toBeGreaterThan(0.62);
  });

  it.each<MosaicTileShape>(['square', '3:2', 'hexagon'])(
    'enforces 5-tile spacing and 100%% photo coverage across 300 photos on %s grids',
    (shape) => {
      const targetRgba = makeGradientImage(180, 135, (x, y) => [
        Math.round((x / 179) * 235) + 10,
        Math.round((y / 134) * 210) + 20,
        Math.round((((x + y) % 90) / 90) * 200) + 25,
      ]);
      const { cells, columns, rows } = buildMosaicGrid(1200, 900, shape, 30);
      const targetTiles = extractTargetTileDescriptors(targetRgba, 180, 135, cells, shape);
      const photos = makeSyntheticPhotoPool(300);

      expect(targetTiles.length).toBeGreaterThan(300);

      const plan = matchMosaicTiles(1200, 900, shape, columns, rows, 0.02, targetTiles, photos);
      expect(plan.assignments).toHaveLength(targetTiles.length);
      expect(plan.usedUniqueCount).toBe(300);
      expect(plan.minSamePhotoDistance).toBeGreaterThanOrEqual(5);

      // Hit testing at the center of an interior tile recovers that exact tile.
      const mid = Math.floor(cells.length / 2);
      const hit = hitTestMosaicTile(cells, cells[mid]!.cx, cells[mid]!.cy, shape);
      expect(hit).toBe(mid);
    },
  );

  it('never places the same photo adjacent to itself even with the minimum 30-photo pool', () => {
    const targetRgba = makeGradientImage(120, 90, (x, y) => [x * 2, y * 2, 120]);
    const { cells, columns, rows } = buildMosaicGrid(800, 600, 'square', 20);
    const targetTiles = extractTargetTileDescriptors(targetRgba, 120, 90, cells, 'square');
    const photos = makeSyntheticPhotoPool(30);

    const plan = matchMosaicTiles(800, 600, 'square', columns, rows, 0, targetTiles, photos);
    expect(plan.usedUniqueCount).toBe(30);
    // Strictly > sqrt(2) so neither orthogonal nor diagonal neighbors ever repeat.
    expect(plan.minSamePhotoDistance).toBeGreaterThan(1.45);
  });

  it('suggests spacing-safe swap alternatives and updates plan cleanly on tile swap', () => {
    const targetRgba = makeGradientImage(120, 90, (x, y) => [x * 2, y * 2, 140]);
    const { cells, columns, rows } = buildMosaicGrid(800, 600, 'square', 24);
    const targetTiles = extractTargetTileDescriptors(targetRgba, 120, 90, cells, 'square');
    const photos = makeSyntheticPhotoPool(180);

    const plan = matchMosaicTiles(800, 600, 'square', columns, rows, 0, targetTiles, photos);
    const tileIdx = Math.floor(cells.length / 2);
    const originalPhoto = plan.assignments[tileIdx]!.photoIndex;

    const alts = findAlternativePhotosForTile(plan, photos, tileIdx, 6);
    expect(alts.length).toBe(6);
    expect(alts[0]!.respectsSpacing).toBe(true);
    expect(alts[0]!.photoIndex).not.toBe(originalPhoto);

    const swapped = applyTilePhotoSwap(plan, photos, tileIdx, alts[0]!.photoIndex, true);
    expect(swapped.assignments[tileIdx]!.photoIndex).toBe(alts[0]!.photoIndex);
    expect(swapped.assignments[tileIdx]!.manual).toBe(true);
    expect(swapped.minSamePhotoDistance).toBeGreaterThanOrEqual(5);
  });

  it('keeps pixels untouched at tintStrength 0 and pulls tones smoothly toward target at positive tint', () => {
    const src = new Uint8Array([
      80, 90, 100, 255,
      140, 130, 120, 255,
      60, 70, 80, 255,
      190, 180, 170, 255,
    ]);
    const target3x3 = new Uint8Array(27);
    for (let i = 0; i < 27; i += 3) {
      target3x3[i] = 230;
      target3x3[i + 1] = 110;
      target3x3[i + 2] = 60;
    }

    const zeroTint = new Uint8Array(src);
    applyPhotographicTileTint(zeroTint, 2, 2, target3x3, 0);
    expect(Array.from(zeroTint)).toEqual(Array.from(src));

    const softTint = new Uint8Array(src);
    applyPhotographicTileTint(softTint, 2, 2, target3x3, 0.25);
    // Red channel moves up toward 230, blue moves down toward 60, alpha untouched.
    expect(softTint[0]!).toBeGreaterThan(src[0]!);
    expect(softTint[2]!).toBeLessThan(src[2]!);
    expect(softTint[3]!).toBe(255);
  });

  it('mattes transparent source PNG pixels onto neutral gray instead of matching them as black', () => {
    const transparent = new Uint8Array(24 * 24 * 4); // [0,0,0,0] everywhere
    const pureBlack = makeGradientImage(24, 24, () => [0, 0, 0]);
    const midGray = makeGradientImage(24, 24, () => [128, 128, 128]);

    const dTransparent = analyzeSourceThumbnail(transparent, 24, 24, 4, 'square');
    const dBlack = analyzeSourceThumbnail(pureBlack, 24, 24, 4, 'square');
    const dGray = analyzeSourceThumbnail(midGray, 24, 24, 4, 'square');

    expect(descriptorDistanceSq(dTransparent.oklab3x3, dGray.oklab3x3)).toBeLessThan(0.001);
    expect(descriptorDistanceSq(dTransparent.oklab3x3, dBlack.oklab3x3)).toBeGreaterThan(1.0);
  });

  it.each<MosaicTileShape>(['square', '3:2', 'hexagon'])(
    'repairs 5-tile spacing on 50 photos and never places adjacent duplicates at 30 photos on %s',
    (shape) => {
      const targetRgba = makeGradientImage(180, 120, (x, y) => [
        Math.round((x / 179) * 235) + 10,
        Math.round((y / 119) * 210) + 20,
        130,
      ]);
      const { cells, columns, rows } = buildMosaicGrid(1200, 800, shape, 30);
      const targetTiles = extractTargetTileDescriptors(targetRgba, 180, 120, cells, shape);

      const plan50 = matchMosaicTiles(1200, 800, shape, columns, rows, 0.02, targetTiles, makeSyntheticPhotoPool(50));
      expect(plan50.usedUniqueCount).toBe(50);
      expect(plan50.minSamePhotoDistance).toBeGreaterThanOrEqual(5);

      const plan30 = matchMosaicTiles(1200, 800, shape, columns, rows, 0.02, targetTiles, makeSyntheticPhotoPool(30));
      expect(plan30.usedUniqueCount).toBe(30);
      expect(plan30.minSamePhotoDistance).toBeGreaterThan(1.45);
    },
  );

  it('keeps portrait and very tall photos at balanced tile counts via columnsForLongEdge', () => {
    const landCols = columnsForLongEdge(2496, 1664, 46, 'square');
    const portCols = columnsForLongEdge(1664, 2496, 46, 'square');
    const landGrid = buildMosaicGrid(2496, 1664, 'square', landCols);
    const portGrid = buildMosaicGrid(1664, 2496, 'square', portCols);
    expect(Math.abs(landGrid.cells.length - portGrid.cells.length)).toBeLessThanOrEqual(50);
    expect(portGrid.rows).toBeLessThanOrEqual(48);

    // A very tall 1:6.75 strip must stay bounded instead of exploding to 16,000+ tiny tiles.
    for (const shape of ['square', '3:2', 'hexagon'] as const) {
      const tallCols = columnsForLongEdge(649, 4381, 46, shape);
      const tallGrid = buildMosaicGrid(649, 4381, shape, tallCols);
      expect(tallCols).toBeGreaterThanOrEqual(6);
      expect(tallGrid.cells.length).toBeLessThan(650);
    }
  });
});
