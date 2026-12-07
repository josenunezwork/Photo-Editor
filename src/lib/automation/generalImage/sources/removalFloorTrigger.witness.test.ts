import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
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

function matteOf(width: number, height: number, inside: (x: number, y: number) => boolean): ResolvedMatte {
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (inside(x, y)) alpha[y * width + x] = 255;
  return { roi: { x: 0, y: 0, width, height }, alpha, band: new Uint8Array(width * height), reliable: true };
}

/** Wood: warm base, wavy grain lines along x, per-pixel noise. */
function woodField(width: number, height: number, seed: number): Rgb[] {
  const noise = rng(seed);
  const out: Rgb[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const grain = 22 * Math.sin(y * 0.85 + 1.6 * Math.sin(x * 0.045)) + 9 * Math.sin(y * 2.3 + x * 0.11);
      const n = (noise() - 0.5) * 12;
      out.push([150 + grain + n, 104 + grain * 0.8 + n, 62 + grain * 0.5 + n]);
    }
  }
  return out;
}

const WOOD_W = 200;
const WOOD_H = 140;
const wood = woodField(WOOD_W, WOOD_H, 7);
const woodAt = (x: number, y: number): Rgb => wood[y * WOOD_W + x]!;
/** A long, gently curving cable centre line, 5 px thick, across most of the board. */
const cableCentre = (x: number) => 70 + 18 * Math.sin(x * 0.03);
const onCable = (x: number, y: number) => x >= 12 && x < WOOD_W - 12 && Math.abs(y - cableCentre(x)) <= 2.5;
const inCableMatte = (x: number, y: number) => x >= 10 && x < WOOD_W - 10 && Math.abs(y - cableCentre(x)) <= 4.5;
const woodBefore = makeRaster(WOOD_W, WOOD_H, (x, y) => (onCable(x, y) ? [58, 40, 30] : woodAt(x, y)));
const cableMatte = matteOf(WOOD_W, WOOD_H, inCableMatte);
const woodMean: Rgb = (() => {
  let r = 0, g = 0, b = 0;
  for (const [pr, pg, pb] of wood) { r += pr; g += pg; b += pb; }
  return [r / wood.length, g / wood.length, b / wood.length];
})();

describe('measureRemovalDraftDefects + shouldEscalateRemoval', () => {
  it('escalates a flat silhouette left where a thin cable crossed textured wood', () => {
    const draft = makeRaster(WOOD_W, WOOD_H, (x, y) => (inCableMatte(x, y) ? woodMean : woodAt(x, y)));
    const witness = measureRemovalDraftDefects({ before: woodBefore, draft, matte: cableMatte });
    expect(witness.defect).toBe(true);
    expect(witness.kinds).toContain('texture-collapse');
    expect(witness.scores.thinRegion).toBe(true);
    const decision = shouldEscalateRemoval(witness);
    expect(decision.escalate).toBe(true);
    expect(decision.reason).toMatch(/texture/);
  });

  it('does not escalate a clean textured fill of the same cable', () => {
    const draft = makeRaster(WOOD_W, WOOD_H, (x, y) => woodAt(x, y));
    const witness = measureRemovalDraftDefects({ before: woodBefore, draft, matte: cableMatte });
    expect(witness.kinds).toEqual([]);
    expect(shouldEscalateRemoval(witness)).toMatchObject({ escalate: false });
  });

  const SW = 120;
  const SH = 120;
  const paperNoise = rng(11);
  const paper: Rgb[] = Array.from({ length: SW * SH }, (_, i) => {
    const x = i % SW;
    const y = Math.floor(i / SW);
    const n = (paperNoise() - 0.5) * 10;
    const fibre = 5 * Math.sin(x * 0.7 + y * 0.2);
    return [196 + n + fibre, 188 + n + fibre, 172 + n + fibre];
  });
  const paperAt = (x: number, y: number): Rgb => paper[y * SW + x]!;
  const radius = (x: number, y: number) => Math.hypot(x - 60, y - 60);

  it('escalates a red rim ring left outside a tight sticker matte', () => {
    const before = makeRaster(SW, SH, (x, y) => {
      const r = radius(x, y);
      if (r <= 18) return [214, 36, 40];
      if (r <= 21) return [190, 70, 66];
      return paperAt(x, y);
    });
    const matte = matteOf(SW, SH, (x, y) => radius(x, y) <= 18);
    // The local fill is clean inside the matte; the rim outside it is untouched.
    const draft = makeRaster(SW, SH, (x, y) => (radius(x, y) <= 18 ? paperAt(x, y) : radius(x, y) <= 21 ? [190, 70, 66] : paperAt(x, y)));
    const witness = measureRemovalDraftDefects({ before, draft, matte });
    expect(witness.defect).toBe(true);
    expect(witness.kinds).toContain('halo');
    expect(shouldEscalateRemoval(witness)).toMatchObject({ escalate: true });
  });

  it('does not escalate a flat fill on a flat background', () => {
    const flatNoise = rng(5);
    const flat = (): Rgb => { const n = Math.round((flatNoise() - 0.5) * 2); return [128 + n, 128 + n, 130 + n]; };
    const before = makeRaster(SW, SH, (x, y) => (radius(x, y) <= 18 ? [214, 36, 40] : flat()));
    const matte = matteOf(SW, SH, (x, y) => radius(x, y) <= 20);
    const draft = makeRaster(SW, SH, (x, y) => (radius(x, y) <= 20
      ? [128, 128, 130] : [before.data[(y * SW + x) * 4]!, before.data[(y * SW + x) * 4 + 1]!, before.data[(y * SW + x) * 4 + 2]!]));
    const witness = measureRemovalDraftDefects({ before, draft, matte });
    expect(witness.kinds).toEqual([]);
    expect(shouldEscalateRemoval(witness)).toMatchObject({ escalate: false });
  });

  it('flags a retained outline and a seam step on their own', () => {
    const before = makeRaster(SW, SH, (x, y) => (radius(x, y) <= 18 ? [214, 36, 40] : paperAt(x, y)));
    const matte = matteOf(SW, SH, (x, y) => radius(x, y) <= 20);
    const core = matteOf(SW, SH, (x, y) => radius(x, y) <= 18).alpha;
    // The ghost keeps a tinted outline just inside the old edge and fills the rest 40 levels too dark.
    const draft = makeRaster(SW, SH, (x, y) => {
      const r = radius(x, y);
      if (r > 20) return paperAt(x, y);
      if (r > 16.5 && r <= 18) return [200, 80, 80];
      const [pr, pg, pb] = paperAt(x, y);
      return [pr - 40, pg - 40, pb - 40];
    });
    const witness = measureRemovalDraftDefects({ before, draft, matte, core });
    expect(witness.kinds).toEqual(expect.arrayContaining(['contour', 'seam']));
  });

  it('runs in milliseconds on a 1024 x 768 region', () => {
    const W = 1024;
    const H = 768;
    const big = makeRaster(W, H, (x, y) => woodAt(x % WOOD_W, y % WOOD_H));
    const matte = matteOf(W, H, (x, y) => Math.abs(y - 380 - 40 * Math.sin(x * 0.01)) <= 5);
    measureRemovalDraftDefects({ before: big, draft: big, matte });
    const start = performance.now();
    const witness = measureRemovalDraftDefects({ before: big, draft: big, matte });
    const elapsed = performance.now() - start;
    console.info(`removal defect witness 1024x768: ${elapsed.toFixed(1)} ms`);
    expect(witness.defect).toBe(false);
    expect(elapsed).toBeLessThan(250);
  });
});

/**
 * Optional replay on saved paid-run crops (before/local/generated PNGs per case). Point
 * REMOVAL_WITNESS_REPLAY_DIR at a folder of case directories; the edited region is
 * recovered as the pixels the local draft changed.
 */
const replayDir = process.env.REMOVAL_WITNESS_REPLAY_DIR;
const replayCases = (process.env.REMOVAL_WITNESS_REPLAY_CASES ?? 'periodic-27,uniform-10').split(',');
describe.skipIf(!replayDir || !existsSync(replayDir))('saved-crop replay', () => {
  const load = (file: string): Raster => {
    const png = PNG.sync.read(readFileSync(file));
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
  };
  for (const id of replayCases) {
    it.skipIf(!replayDir || !existsSync(join(replayDir, id, 'before.png')))(`reports witness on ${id}`, () => {
      const dir = join(replayDir!, id);
      const before = load(join(dir, 'before.png'));
      const local = load(join(dir, 'local.png'));
      const generated = load(join(dir, 'generated.png'));
      const matte = matteOf(before.width, before.height, (x, y) => {
        const o = (y * before.width + x) * 4;
        return Math.max(Math.abs(before.data[o]! - local.data[o]!), Math.abs(before.data[o + 1]! - local.data[o + 1]!),
          Math.abs(before.data[o + 2]! - local.data[o + 2]!)) > 3;
      });
      const start = performance.now();
      const onLocal = measureRemovalDraftDefects({ before, draft: local, matte });
      const onPaid = measureRemovalDraftDefects({ before, draft: generated, matte });
      const ms = performance.now() - start;
      console.info(`replay ${id}: local ${JSON.stringify({ kinds: onLocal.kinds, scores: onLocal.scores })} `
        + `paid ${JSON.stringify({ kinds: onPaid.kinds })} ${ms.toFixed(1)} ms`);
      expect(onLocal.scores.maskPixels).toBeGreaterThan(0);
    });
  }
});
