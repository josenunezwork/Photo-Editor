import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { measureMarkContourAgreement } from './generatedDraftSelection';
import { measureRemovalDraftDefects, shouldEscalateRemoval } from './removalFloorTrigger';

type Rgb = readonly [number, number, number];

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeRaster(width: number, height: number, pixel: (x: number, y: number) => Rgb): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const [r, g, b] = pixel(x, y);
      data[o] = Math.max(0, Math.min(255, Math.round(r)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function maskOf(width: number, height: number, inside: (x: number, y: number) => boolean): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (inside(x, y)) alpha[y * width + x] = 255;
  return alpha;
}

function matteOf(width: number, height: number, inside: (x: number, y: number) => boolean): ResolvedMatte {
  return { roi: { x: 0, y: 0, width, height }, alpha: maskOf(width, height, inside), band: new Uint8Array(width * height), reliable: true };
}


describe('review 1 (agy-carbon): small-object on clean removals', () => {
  it('1a: uniform flat image (before === draft) must not escalate via zeroed out-of-band LabPlanes on core outside matte', () => {
    const W = 100, H = 80;
    const flat = makeRaster(W, H, () => [180, 180, 180]);
    const inMatte = (x: number, y: number) => x >= 10 && x < 30 && y >= 20 && y < 60;
    const inProtectedCore = (x: number, y: number) => x >= 57 && x < 60 && y >= 38 && y < 41;
    const matte = matteOf(W, H, inMatte);
    const core = maskOf(W, H, (x, y) => inMatte(x, y) || inProtectedCore(x, y));
    const witness = measureRemovalDraftDefects({ before: flat, draft: flat, matte, core });
    expect(witness.kinds).toEqual([]);
    expect(shouldEscalateRemoval(witness).escalate).toBe(false);
  });

  it('1b: clean local removal inside matte must not escalate on a protected core island outside matte', () => {
    const W = 120, H = 100;
    const noise = rng(17);
    const board: Rgb[] = Array.from({ length: W * H }, () => {
      const n = (noise() - 0.5) * 8;
      return [186 + n, 178 + n, 166 + n];
    });
    const boardAt = (x: number, y: number) => board[y * W + x]!;
    const inMainMark = (x: number, y: number) => x >= 22 && x < 44 && y >= 22 && y < 44;
    const inMatte = (x: number, y: number) => x >= 20 && x < 46 && y >= 20 && y < 46;
    const inProtectedSpeck = (x: number, y: number) => x >= 50 && x < 53 && y >= 30 && y < 33;
    const ink: Rgb = [32, 28, 26];
    const before = makeRaster(W, H, (x, y) => (inMainMark(x, y) || inProtectedSpeck(x, y) ? ink : boardAt(x, y)));
    const draft = makeRaster(W, H, (x, y) => (inMatte(x, y) ? boardAt(x, y) : inProtectedSpeck(x, y) ? ink : boardAt(x, y)));
    const matte = matteOf(W, H, inMatte);
    const core = maskOf(W, H, (x, y) => inMainMark(x, y) || inProtectedSpeck(x, y));

    expect(measureMarkContourAgreement(before, draft, core, true)?.signed).toBe(0);
    const witness = measureRemovalDraftDefects({ before, draft, matte, core });
    expect(witness.kinds).toEqual([]);
    expect(shouldEscalateRemoval(witness).escalate).toBe(false);
  });

  it('2a: clean ground-truth removal of a speck on the soft-shadow ramp from witness.test.ts must not escalate', () => {
    const W = 160, H = 120;
    const noise = rng(41);
    const ramp: Rgb[] = Array.from({ length: W * H }, (_, i) => {
      const x = i % W;
      const t = Math.min(1, Math.max(0, (x - 2) / 36));
      const v = 230 - 170 * t * t * (3 - 2 * t) + (noise() - 0.5) * 3;
      return [v, v - 3, v - 8];
    });
    const rampAt = (x: number, y: number) => ramp[y * W + x]!;
    const dist = (x: number, y: number) => Math.hypot(x - 7, y - 60);
    const before = makeRaster(W, H, (x, y) => (dist(x, y) <= 3.5 ? [252, 250, 246] : rampAt(x, y)));
    const clean = makeRaster(W, H, rampAt);
    const matte = matteOf(W, H, (x, y) => dist(x, y) <= 6.5);
    const core = maskOf(W, H, (x, y) => dist(x, y) <= 3.5);
    const witness = measureRemovalDraftDefects({ before, draft: clean, matte, core });
    expect(witness.kinds).toEqual([]);
    expect(shouldEscalateRemoval(witness).escalate).toBe(false);
  });

  it('2b: clean ground-truth removal of two specks across a two-tone backdrop must not escalate via cross-component annulus', () => {
    const W = 180, H = 100;
    const noise = rng(11);
    const ground: Rgb[] = Array.from({ length: W * H }, (_, i) => {
      const x = i % W;
      const n = noise() - 0.5;
      return x < 90 ? [205 + 6 * n, 200 + 6 * n, 192 + 6 * n] : [48 + 6 * n, 46 + 6 * n, 44 + 6 * n];
    });
    const groundAt = (x: number, y: number) => ground[y * W + x]!;
    const dPale = (x: number, y: number) => Math.hypot(x - 80, y - 50);
    const dDark = (x: number, y: number) => Math.hypot(x - 101, y - 50);
    const inCore = (x: number, y: number) => dPale(x, y) <= 3.5 || dDark(x, y) <= 3.5;
    const inMatte = (x: number, y: number) => dPale(x, y) <= 6.5 || dDark(x, y) <= 6.5;
    const before = makeRaster(W, H, (x, y) => (dPale(x, y) <= 3.5 ? [250, 248, 244] : dDark(x, y) <= 3.5 ? [14, 14, 14] : groundAt(x, y)));
    const clean = makeRaster(W, H, groundAt);
    const matte = matteOf(W, H, inMatte);
    const core = maskOf(W, H, inCore);
    const witness = measureRemovalDraftDefects({ before, draft: clean, matte, core });
    expect(witness.kinds).toEqual([]);
    expect(shouldEscalateRemoval(witness).escalate).toBe(false);
  });
});

describe('review 1 (fable): small-object on a pixel-perfect removal', () => {
  // A dark speck (7 px) on a dark strap 17 px wide over a pale ground. The draft IS the truth: the strap continues
  // under the speck. Nothing of the speck is left.
  const W = 160, H = 120;
  const noise = rng(21);
  const truthPx: Rgb[] = [];
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const n = (noise() - 0.5) * 6;
    const v = Math.abs(y - 60) <= 8 ? 60 : 210;
    truthPx.push([v + n, v - 4 + n, v - 10 + n]);
  }
  const truthAt = (x: number, y: number) => truthPx[y * W + x]!;
  const speck = (x: number, y: number, r: number) => Math.hypot(x - 80, y - 60) <= r;
  const before = makeRaster(W, H, (x, y) => (speck(x, y, 3.5) ? [30, 26, 24] : truthAt(x, y)));
  const truth = makeRaster(W, H, truthAt);
  const matte = matteOf(W, H, (x, y) => speck(x, y, 6.5));
  const core = maskOf(W, H, (x, y) => speck(x, y, 3.5));

  it('does not send a truth-identical draft to the paid call', () => {
    const witness = measureRemovalDraftDefects({ before, draft: truth, matte, core });
    expect(witness.kinds).toEqual([]);
    expect(shouldEscalateRemoval(witness).escalate).toBe(false);
  });
});

describe('review 1: the small-object read only measures edited mark pixels inside the matte', () => {
  it('reports no small-object hotspot, even advisory, for a core island outside the matte on a flat unedited image', () => {
    const W = 100, H = 80;
    const flat = makeRaster(W, H, () => [180, 180, 180]);
    const inMatte = (x: number, y: number) => x >= 10 && x < 30 && y >= 20 && y < 60;
    const matte = matteOf(W, H, inMatte);
    const core = maskOf(W, H, (x, y) => inMatte(x, y) || (x >= 57 && x < 60 && y >= 38 && y < 41));
    const witness = measureRemovalDraftDefects({ before: flat, draft: flat, matte, core }, { advisory: true });
    expect(witness.localHotspots?.some(spot => spot.kind === 'small-object') ?? false).toBe(false);
  });
});
