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
    // Process CPU time, best of three: the measure is synchronous and single-threaded, so this is its cost without the
    // scheduling delay a loaded machine adds to wall time (wall time read 380-1000 ms at load average ~100).
    let elapsed = Infinity;
    let witness = null as ReturnType<typeof measureRemovalDraftDefects> | null;
    for (let run = 0; run < 3; run += 1) {
      const start = process.cpuUsage();
      witness = measureRemovalDraftDefects({ before: big, draft: big, matte });
      const used = process.cpuUsage(start);
      elapsed = Math.min(elapsed, (used.user + used.system) / 1000);
    }
    console.info(`removal defect witness 1024x768: ${elapsed.toFixed(1)} ms CPU`);
    expect(witness!.defect).toBe(false);
    // GitHub's hosted runners have slower cores than the Mac this budget was set on (263.7 ms read there).
    expect(elapsed).toBeLessThan(process.env.CI ? 400 : 250);
  });
});

/** Tan cardboard: warm base, fibre streaks along x, per-pixel noise (mostly luma). */
function cardboardField(width: number, height: number, seed: number): Rgb[] {
  const noise = rng(seed);
  const out: Rgb[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const fibre = 4 * Math.sin(y * 1.3 + 0.7 * Math.sin(x * 0.09));
      const n = (noise() - 0.5) * 8;
      out.push([196 + fibre + n, 162 + fibre + n, 120 + fibre * 0.8 + n]);
    }
  }
  return out;
}

const pixelOf = (raster: Raster, x: number, y: number): Rgb => {
  const o = (y * raster.width + x) * 4;
  return [raster.data[o]!, raster.data[o + 1]!, raster.data[o + 2]!];
};

describe('witness upgrade: classes the witness used to read as clean', () => {
  const W = 140;
  const H = 140;
  const board = cardboardField(W, H, 23);
  const boardAt = (x: number, y: number): Rgb => board[y * W + x]!;
  const r0 = (x: number, y: number) => Math.hypot(x - 70, y - 70);
  const stickerBefore = makeRaster(W, H, (x, y) => (r0(x, y) <= 18 ? [222, 34, 38] : boardAt(x, y)));
  const stickerMatte = matteOf(W, H, (x, y) => r0(x, y) <= 18);
  const cleanBoard = makeRaster(W, H, boardAt);

  it('flags a faint 1.5 px red rim left just outside a sticker matte (chroma halo)', () => {
    // A tinted rim of the sticker's red bled 1.5 px into the box: about 18 chroma units, almost no luma change.
    const draft = makeRaster(W, H, (x, y) => {
      const [r, g, b] = boardAt(x, y);
      const rr = r0(x, y);
      return rr > 18 && rr <= 19.5 ? [r + 24, g - 9, b - 4] : [r, g, b];
    });
    const witness = measureRemovalDraftDefects({ before: stickerBefore, draft, matte: stickerMatte });
    expect(witness.kinds).toContain('chroma-halo');
    expect(shouldEscalateRemoval(witness)).toMatchObject({ escalate: true });
  });

  it('keeps a clean textured fill of the same sticker clean', () => {
    const witness = measureRemovalDraftDefects({ before: stickerBefore, draft: cleanBoard, matte: stickerMatte });
    expect(witness.kinds).toEqual([]);
  });

  it('flags a dark grain-matched fill where a white cable crossed wood (inverted silhouette)', () => {
    const onWhiteCable = (x: number, y: number) => x >= 12 && x < WOOD_W - 12 && Math.abs(y - cableCentre(x)) <= 3.5;
    const before = makeRaster(WOOD_W, WOOD_H, (x, y) => (onWhiteCable(x, y) ? [236, 232, 224] : woodAt(x, y)));
    const matte = matteOf(WOOD_W, WOOD_H, onWhiteCable);
    // The fill copies the wood grain but sits 24 levels darker: a brown band traces the cable.
    const draft = makeRaster(WOOD_W, WOOD_H, (x, y) => {
      const [r, g, b] = woodAt(x, y);
      return onWhiteCable(x, y) ? [r - 24, g - 24, b - 24] : [r, g, b];
    });
    const witness = measureRemovalDraftDefects({ before, draft, matte });
    expect(witness.defect).toBe(true);
    expect(witness.kinds).toContain('contour');
    expect(witness.scores.invertedContour).not.toBeNull();
    const clean = measureRemovalDraftDefects({ before, draft: makeRaster(WOOD_W, WOOD_H, woodAt), matte });
    expect(clean.kinds).toEqual([]);
  });

  const GW = 160;
  const GH = 120;
  const gradientNoise = rng(31);
  // A steep studio sweep: L rises ~75 levels across the frame, plus fine sensor noise.
  const sweep: Rgb[] = Array.from({ length: GW * GH }, (_, i) => {
    const x = i % GW;
    const v = 150 + 0.62 * x + (gradientNoise() - 0.5) * 3;
    return [v, v - 2, v - 6];
  });
  const sweepAt = (x: number, y: number): Rgb => sweep[y * GW + x]!;
  const rg = (x: number, y: number) => Math.hypot(x - 80, y - 60);
  const sweepBefore = makeRaster(GW, GH, (x, y) => (rg(x, y) <= 22 ? [30, 60, 200] : sweepAt(x, y)));
  const sweepMatte = matteOf(GW, GH, (x, y) => rg(x, y) <= 24);

  it('keeps a clean removal on a steep smooth gradient clean', () => {
    const witness = measureRemovalDraftDefects({ before: sweepBefore, draft: makeRaster(GW, GH, sweepAt), matte: sweepMatte });
    expect(witness.kinds).toEqual([]);
  });

  it('keeps a clean removal across a sharp soft-shadow ramp clean', () => {
    // ~7 levels per pixel across the mark: a zeroth-order step reads the ramp itself as a seam.
    const rampNoise = rng(41);
    const ramp: Rgb[] = Array.from({ length: GW * GH }, (_, i) => {
      const x = i % GW;
      const t = Math.min(1, Math.max(0, (x - 62) / 36));
      const v = 60 + 170 * t * t * (3 - 2 * t) + (rampNoise() - 0.5) * 3;
      return [v, v - 3, v - 8];
    });
    const rampAt = (x: number, y: number): Rgb => ramp[y * GW + x]!;
    const before = makeRaster(GW, GH, (x, y) => (rg(x, y) <= 12 ? [200, 40, 40] : rampAt(x, y)));
    const matte = matteOf(GW, GH, (x, y) => rg(x, y) <= 14);
    const witness = measureRemovalDraftDefects({ before, draft: makeRaster(GW, GH, rampAt), matte });
    expect(witness.kinds).toEqual([]);
  });

  it('keeps a clean removal of a thin upright cable across a steep ramp clean', () => {
    // Every edge crossing runs along a ~10 level/px slope: only a slope-extrapolated step reads ~0 here.
    const rampNoise = rng(43);
    const ramp: Rgb[] = Array.from({ length: GW * GH }, (_, i) => {
      const x = i % GW;
      const t = Math.min(1, Math.max(0, (x - 68) / 24));
      const v = 60 + 170 * t * t * (3 - 2 * t) + (rampNoise() - 0.5) * 2;
      return [v, v - 3, v - 8];
    });
    const rampAt = (x: number, y: number): Rgb => ramp[y * GW + x]!;
    const upright = (x: number, y: number) => Math.abs(x - 80) <= 2 && y >= 10 && y < GH - 10;
    const before = makeRaster(GW, GH, (x, y) => (upright(x, y) ? [20, 20, 24] : rampAt(x, y)));
    const matte = matteOf(GW, GH, upright);
    const witness = measureRemovalDraftDefects({ before, draft: makeRaster(GW, GH, rampAt), matte });
    expect(witness.kinds).toEqual([]);
  });

  it('flags an isoluminant colour step at the matte edge on a gradient (chroma seam)', () => {
    // Same luma as the sweep, shifted hue: a luma-only seam cannot see it.
    const draft = makeRaster(GW, GH, (x, y) => {
      const [r, g, b] = sweepAt(x, y);
      return rg(x, y) <= 24 ? [r + 14, g - 4, b - 14] : [r, g, b];
    });
    const witness = measureRemovalDraftDefects({ before: sweepBefore, draft, matte: sweepMatte });
    expect(witness.kinds).toContain('seam');
  });

  it('flags a dark smear in the middle of a textured fill whose edges blend in (interior smear)', () => {
    const rw = (x: number, y: number) => Math.hypot(x - 100, y - 70);
    const before = makeRaster(WOOD_W, WOOD_H, (x, y) => (rw(x, y) <= 26 ? [40, 140, 210] : woodAt(x, y)));
    const matte = matteOf(WOOD_W, WOOD_H, (x, y) => rw(x, y) <= 28);
    const draft = makeRaster(WOOD_W, WOOD_H, (x, y) => {
      const [r, g, b] = woodAt(x, y);
      const depth = 28 - rw(x, y);
      if (depth <= 0) return [r, g, b];
      const t = Math.min(1, depth / 10);
      const k = 30 * t * t * (3 - 2 * t);
      return [r - k, g - k, b - k];
    });
    const witness = measureRemovalDraftDefects({ before, draft, matte });
    expect(witness.kinds).toContain('interior-smear');
    const clean = measureRemovalDraftDefects({ before, draft: makeRaster(WOOD_W, WOOD_H, woodAt), matte });
    expect(clean.kinds).toEqual([]);
  });

  it('flags a dark cast shadow left outside the matte after the object is gone', () => {
    // A soft shadow hugging the lower-right of the removed object, up to ~10 px out.
    const shadowDepth = (x: number, y: number) => {
      const d = Math.hypot(x - 76, y - 76) - 18;
      if (d >= 3) return 0;
      return d <= -3 ? 1 : (3 - d) / 6;
    };
    const shade = (x: number, y: number): Rgb => {
      const [r, g, b] = boardAt(x, y);
      const k = 1 - 0.4 * shadowDepth(x, y);
      return [r * k, g * k, b * k];
    };
    const before = makeRaster(W, H, (x, y) => (r0(x, y) <= 18 ? [222, 34, 38] : shade(x, y)));
    const matte = matteOf(W, H, (x, y) => r0(x, y) <= 19);
    const draft = makeRaster(W, H, (x, y) => (r0(x, y) <= 19 ? boardAt(x, y) : shade(x, y)));
    const witness = measureRemovalDraftDefects({ before, draft, matte });
    expect(witness.kinds).toContain('cast-shadow');
    const noShadowBefore = makeRaster(W, H, (x, y) => (r0(x, y) <= 18 ? [222, 34, 38] : boardAt(x, y)));
    expect(measureRemovalDraftDefects({ before: noShadowBefore, draft: cleanBoard, matte }).kinds).toEqual([]);
  });

  it('keeps clean controls clean: a dark product edge beside the mark is not a shadow', () => {
    // A near-black product occupies the right of the frame, touching the removed sticker's surround.
    const before = makeRaster(W, H, (x, y) => (r0(x, y) <= 18 ? [222, 34, 38] : x >= 96 ? [22, 22, 26] : boardAt(x, y)));
    const matte = matteOf(W, H, (x, y) => r0(x, y) <= 19);
    const draft = makeRaster(W, H, (x, y) => (r0(x, y) <= 19 ? boardAt(x, y) : pixelOf(before, x, y)));
    expect(measureRemovalDraftDefects({ before, draft, matte }).kinds).toEqual([]);
  });

  it('keeps clean controls clean: a black product rim hugging the mark is not a shadow', () => {
    // The same geometry as the cast shadow, but near-black: an object, not a partial darkening.
    const rim = (x: number, y: number) => { const d = Math.hypot(x - 76, y - 76) - 18; return d < 0 && r0(x, y) > 19; };
    const before = makeRaster(W, H, (x, y) => (r0(x, y) <= 18 ? [222, 34, 38] : rim(x, y) ? [20, 19, 18] : boardAt(x, y)));
    const matte = matteOf(W, H, (x, y) => r0(x, y) <= 19);
    const draft = makeRaster(W, H, (x, y) => (r0(x, y) <= 19 ? boardAt(x, y) : pixelOf(before, x, y)));
    expect(measureRemovalDraftDefects({ before, draft, matte }).kinds).not.toContain('cast-shadow');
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

describe('tonal ring on the mark outline', () => {
  // Cardboard with a vertical light sweep, grain, and a box edge (bright crease, darker panel below) that crosses
  // the disk's outline twice: natural structure the ring test must not read as a ring.
  const S = 180;
  const grain = rng(41);
  const board: Rgb[] = [];
  for (let y = 0; y < S; y += 1) {
    for (let x = 0; x < S; x += 1) {
      const n = (grain() - 0.5) * 12;
      const panel = y >= 72 ? -14 : 0;
      const crease = y === 70 || y === 71 ? 18 : 0;
      const v = 104 + 0.25 * y + panel + crease + n;
      board.push([v + 22, v, v - 26]);
    }
  }
  const boardAt = (x: number, y: number): Rgb => board[y * S + x]!;
  const radius = (x: number, y: number) => Math.hypot(x - 90, y - 98);
  const before = makeRaster(S, S, (x, y) => (radius(x, y) <= 45 ? [205, 34, 36] : boardAt(x, y)));
  const matte = matteOf(S, S, (x, y) => radius(x, y) <= 50);
  const core = matteOf(S, S, (x, y) => radius(x, y) <= 45).alpha;
  /** Board everywhere, with a brightness-only (equal RGB) offset on a 3 px band just outside the old outline. */
  const ringed = (offset: number) => makeRaster(S, S, (x, y) => {
    const [r, g, b] = boardAt(x, y);
    const r0 = radius(x, y);
    const o = r0 > 45 && r0 <= 48 ? offset : 0;
    return [r + o, g + o, b + o];
  });

  it('flags a faint dark brightness-only ring left on the sticker outline', () => {
    const witness = measureRemovalDraftDefects({ before, draft: ringed(-6), matte, core });
    expect(witness.kinds).toContain('tonal-ring');
    expect(witness.scores.tonalRingFraction).toBeGreaterThan(2 * witness.scores.tonalRingNullFraction);
    expect(shouldEscalateRemoval(witness).reason).toMatch(/tonal ring/);
  });

  it('flags a faint bright ring the same way', () => {
    expect(measureRemovalDraftDefects({ before, draft: ringed(6), matte, core }).kinds).toContain('tonal-ring');
  });

  it('keeps the clean fill clean although a box edge and crease cross the outline', () => {
    const witness = measureRemovalDraftDefects({ before, draft: ringed(0), matte, core });
    expect(witness.kinds).not.toContain('tonal-ring');
    expect(witness.scores.tonalRingFraction).toBeLessThan(0.15);
  });

  it('keeps a clean fill clean when a crease runs diagonally through the old sticker', () => {
    const creased = makeRaster(S, S, (x, y) => {
      const [r, g, b] = boardAt(x, y);
      const o = Math.abs(x - y - 4) <= 1 ? -20 : 0;
      return [r + o, g + o, b + o];
    });
    const creasedBefore = makeRaster(S, S, (x, y) => (radius(x, y) <= 45 ? [205, 34, 36] : pixelOf(creased, x, y)));
    expect(measureRemovalDraftDefects({ before: creasedBefore, draft: creased, matte, core }).kinds).not.toContain('tonal-ring');
  });
});
