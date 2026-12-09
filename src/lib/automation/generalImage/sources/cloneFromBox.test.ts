import { describe, expect, it } from 'vitest';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import type { NormRect, PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { CLONE_FROM_BOX, cloneFromBox, type CloneFromBoxMode } from './cloneFromBox';
import { fillMatchRing } from './fillSource';

interface Scene {
  readonly frame: { width: number; height: number; data: Uint8Array };
  readonly truth: Uint8Array;
  readonly roi: PixelRect;
  /** ROI-sized. */
  readonly alpha: Uint8Array;
  /** Frame-sized protected parts. */
  readonly excluded: Uint8Array;
  readonly clean: NormRect;
}

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return ((s >>> 16) & 255) / 255 - 0.5;
  };
}

const W = 240, H = 160;
const norm = (x0: number, y0: number, x1: number, y1: number): NormRect =>
  ({ left: Math.round(x0 * 10000 / W), top: Math.round(y0 * 10000 / H), right: Math.round(x1 * 10000 / W), bottom: Math.round(y1 * 10000 / H) });

function put(data: Uint8Array, i: number, rgb: readonly number[]) {
  for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.max(0, Math.min(255, Math.round(rgb[c]!)));
  data[i * 4 + 3] = 255;
}

function sceneFrom(truth: Uint8Array, excluded: Uint8Array, roi: PixelRect, inMark: (x: number, y: number) => boolean,
  markColour: (x: number, y: number, under: readonly number[]) => readonly number[], clean: NormRect): Scene {
  const data = truth.slice();
  const alpha = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const fx = roi.x + x, fy = roi.y + y;
      if (!inMark(fx, fy)) continue;
      alpha[y * roi.width + x] = 255;
      const f = fy * W + fx;
      put(data, f, markColour(fx, fy, [truth[f * 4]!, truth[f * 4 + 1]!, truth[f * 4 + 2]!]));
    }
  }
  return { frame: { width: W, height: H, data }, truth, roi, alpha, excluded, clean };
}

/**
 * Grained wood with a dark watch body and a dark strap (both protected). A white plug sits in the narrow wood gap
 * between them, so every ring around the plug is mostly dark product; clean grain fills the right third of the photo.
 */
function woodScene(): Scene {
  const truth = new Uint8Array(W * H * 4);
  const excluded = new Uint8Array(W * H);
  const noise = lcg(91);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const grain = 16 * Math.sin(y * 0.45 + 2.2 * Math.sin(x * 0.035)) + 5 * Math.sin(y * 1.7 + x * 0.05);
      const n = noise() * 8;
      const i = y * W + x;
      if (x >= 60 && x < 108 && y >= 30 && y < 130) {
        put(truth, i, [38 + n, 38 + n, 44 + n]);
        excluded[i] = 1;
      } else if (x >= 132 && x < 142) {
        put(truth, i, [22 + n, 20 + n, 18 + n]);
        excluded[i] = 1;
      } else {
        put(truth, i, [150 + grain + n, 104 + grain * 0.8 + n, 64 + grain * 0.5 + n]);
      }
    }
  }
  const roi = { x: 96, y: 56, width: 48, height: 48 };
  return sceneFrom(truth, excluded, roi, (x, y) => ((x - 120) / 7.5) ** 2 + ((y - 80) / 10) ** 2 <= 1,
    () => [232, 230, 224], norm(160, 16, 236, 148));
}

/**
 * Two cardboard faces meeting at a sharp box edge. A pale ghost sits on the darker front face against the edge, so
 * the ring is half lighter top face; the clean front face continues to the right, beside a printed label (protected).
 */
function cardboardScene(): Scene {
  const truth = new Uint8Array(W * H * 4);
  const excluded = new Uint8Array(W * H);
  const noise = lcg(17);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const fibre = noise() * 6 + 11 * Math.sin(x * 0.7 + y * 0.03);
      const i = y * W + x;
      if (x >= 150 && x < 200 && y >= 104 && y < 136) {
        put(truth, i, [246, 246, 240]);
        if ((x + y) % 7 < 2) put(truth, i, [20, 20, 30]);
        excluded[i] = 1;
      } else if (y < 70) {
        put(truth, i, [206 + fibre, 170 + fibre, 122 + fibre]);
      } else {
        put(truth, i, [150 + fibre, 116 + fibre * 0.9, 78 + fibre * 0.8]);
      }
    }
  }
  const roi = { x: 56, y: 56, width: 52, height: 46 };
  return sceneFrom(truth, excluded, roi, (x, y) => y >= 71 && ((x - 82) / 12) ** 2 + ((y - 78) / 9) ** 2 <= 1,
    (_x, _y, under) => under.map(v => v * 0.35 + 236 * 0.65), norm(112, 74, 236, 152));
}

/** LaMa-like smoothing: a harmonic fill of the mask from every unmasked crop pixel, protected or not. */
function smoothFill(scene: Scene): Uint8Array {
  const { roi, alpha, frame } = scene;
  const w = roi.width, h = roi.height;
  const planes = [0, 1, 2].map(c => {
    const p = new Float64Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = frame.data[((roi.y + y) * W + roi.x + x) * 4 + c]!;
    return p;
  });
  for (let it = 0; it < 1500; it++) {
    for (const p of planes) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (!alpha[i]) continue;
          let s = 0, n = 0;
          if (x > 0) { s += p[i - 1]!; n++; }
          if (x < w - 1) { s += p[i + 1]!; n++; }
          if (y > 0) { s += p[i - w]!; n++; }
          if (y < h - 1) { s += p[i + w]!; n++; }
          p[i] = s / n;
        }
      }
    }
  }
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(planes[c]![i]!);
    out[i * 4 + 3] = 255;
  }
  return out;
}

function matchRing(scene: Scene): Uint8Array {
  const { roi, alpha, frame } = scene;
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const s = ((roi.y + y) * W + roi.x) * 4;
    data.set(frame.data.subarray(s, s + roi.width * 4), y * roi.width * 4);
  }
  const ring = computeRing(alpha, roi.width, roi.height, 8);
  return fillMatchRing({ width: roi.width, height: roi.height, roi, data }, alpha, ring).data;
}

function truthMae(scene: Scene, out: Uint8Array): number {
  const { roi, alpha, truth } = scene;
  let sum = 0, n = 0;
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const i = y * roi.width + x;
      if (!alpha[i]) continue;
      const f = ((roi.y + y) * W + roi.x + x) * 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(out[i * 4 + c]! - truth[f + c]!);
      n += 3;
    }
  }
  return sum / n;
}

/** Mean absolute 4-neighbour Laplacian of luma over mask pixels whose neighbours are all masked. */
function highFrequency(width: number, alpha: Uint8Array, at: (i: number) => number): number {
  let sum = 0, n = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i] || !alpha[i - 1] || !alpha[i + 1] || !alpha[i - width] || !alpha[i + width]) continue;
    sum += Math.abs(4 * at(i) - at(i - 1) - at(i + 1) - at(i - width) - at(i + width));
    n++;
  }
  return n ? sum / n : 0;
}

const luma = (data: Uint8Array, o: number) => 0.299 * data[o]! + 0.587 * data[o + 1]! + 0.114 * data[o + 2]!;

function hfRatio(scene: Scene, out: Uint8Array): number {
  const { roi, alpha, truth } = scene;
  const truthHf = highFrequency(roi.width, alpha, i => {
    const x = i % roi.width, y = Math.floor(i / roi.width);
    return luma(truth, ((roi.y + y) * W + roi.x + x) * 4);
  });
  return highFrequency(roi.width, alpha, i => luma(out, i * 4)) / truthHf;
}

function writtenOutsideMask(scene: Scene, out: Uint8Array): number {
  const { roi, alpha, frame } = scene;
  let written = 0;
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const i = y * roi.width + x;
      if (alpha[i]) continue;
      const f = ((roi.y + y) * W + roi.x + x) * 4;
      if ([0, 1, 2, 3].some(c => out[i * 4 + c] !== frame.data[f + c])) written++;
    }
  }
  return written;
}

describe('cloneFromBox', () => {
  const scenes = { wood: woodScene(), cardboard: cardboardScene() } as const;

  for (const [name, scene] of Object.entries(scenes)) {
    for (const mode of ['texture', 'patch'] as const satisfies readonly CloneFromBoxMode[]) {
      it(`${name} ${mode}: beats lama-like smoothing and match-ring on truth error and keeps the grain`, () => {
        const result = cloneFromBox(scene.frame, scene.roi, scene.alpha, scene.clean,
          { mode, excludedFrame: scene.excluded, seed: 7 });
        if (!result.ok) throw new Error(`refused: ${result.reason}`);
        const out = result.crop.data;
        const lama = smoothFill(scene), ring = matchRing(scene);
        const row = {
          scene: name,
          cloneMae: +truthMae(scene, out).toFixed(2), lamaLikeMae: +truthMae(scene, lama).toFixed(2),
          matchRingMae: +truthMae(scene, ring).toFixed(2),
          cloneHf: +hfRatio(scene, out).toFixed(2), lamaLikeHf: +hfRatio(scene, lama).toFixed(2),
          matchRingHf: +hfRatio(scene, ring).toFixed(2),
          ...result.telemetry,
        };
        console.log(`cloneFromBox proof ${JSON.stringify(row)}`);
        expect(row.cloneMae).toBeLessThan(row.lamaLikeMae);
        expect(row.cloneMae).toBeLessThan(row.matchRingMae);
        expect(row.cloneHf).toBeGreaterThan(0.5);
        expect(row.cloneHf).toBeGreaterThan(row.lamaLikeHf + 0.3);
        expect(row.cloneHf).toBeGreaterThan(row.matchRingHf + 0.3);
        expect(writtenOutsideMask(scene, out)).toBe(0);
        expect(result.telemetry.validSourcePx).toBeGreaterThanOrEqual(CLONE_FROM_BOX.minCleanSourcePx);
        expect(result.replay).toMatchObject({ fromBox: scene.clean, mode, seed: 7 });
        if (mode === 'patch') expect(result.replay.offset).toBeDefined();
      });
    }
  }

  it('is deterministic for a fixed seed', () => {
    const s = scenes.wood;
    const run = () => cloneFromBox(s.frame, s.roi, s.alpha, s.clean, { mode: 'texture', excludedFrame: s.excluded, seed: 3 });
    const a = run(), b = run();
    if (!a.ok || !b.ok) throw new Error('refused');
    expect(Buffer.from(a.crop.data).equals(Buffer.from(b.crop.data))).toBe(true);
    expect(a.telemetry).toEqual(b.telemetry);
  });

  it('refuses a box over the printed label with no crop', () => {
    const s = scenes.cardboard;
    for (const mode of ['texture', 'patch'] as const) {
      const result = cloneFromBox(s.frame, s.roi, s.alpha, norm(146, 100, 204, 140), { mode, excludedFrame: s.excluded, seed: 7 });
      expect(result).toMatchObject({ ok: false, reason: 'source-box-protected' });
      expect('crop' in result).toBe(false);
    }
  });

  it('refuses a box over the protected watch body and one inside the plug itself', () => {
    const s = scenes.wood;
    const product = cloneFromBox(s.frame, s.roi, s.alpha, norm(58, 28, 110, 132), { mode: 'texture', excludedFrame: s.excluded });
    expect(product).toMatchObject({ ok: false, reason: 'source-box-protected' });
    const self = cloneFromBox(s.frame, s.roi, s.alpha, norm(112, 70, 128, 90), { mode: 'patch', excludedFrame: s.excluded });
    expect(self).toMatchObject({ ok: false, reason: 'too-few-clean-source' });
    expect('crop' in product || 'crop' in self).toBe(false);
  });

  it('never copies a protected pixel from a box that grazes the product', () => {
    const s = scenes.wood;
    // About a fifth of this box is watch body: its clean remainder is enough, the dark pixels must never arrive.
    for (const mode of ['texture', 'patch'] as const) {
      const result = cloneFromBox(s.frame, s.roi, s.alpha, norm(92, 20, 160, 150), { mode, excludedFrame: s.excluded, seed: 5 });
      if (!result.ok) throw new Error(`refused: ${result.reason}`);
      let dark = 0;
      for (let i = 0; i < s.alpha.length; i++) if (s.alpha[i] && luma(result.crop.data, i * 4) < 70) dark++;
      expect(dark).toBe(0);
      expect(writtenOutsideMask(s, result.crop.data)).toBe(0);
      expect(result.telemetry.excludedSourcePx).toBeGreaterThan(0);
    }
  });

  it('refuses malformed input and a box outside the frame', () => {
    const s = scenes.wood;
    expect(cloneFromBox(s.frame, s.roi, s.alpha.subarray(1), s.clean, { mode: 'texture' }))
      .toMatchObject({ ok: false, reason: 'invalid-input' });
    expect(cloneFromBox(s.frame, s.roi, s.alpha, { left: 10000, top: 0, right: 10000, bottom: 500 }, { mode: 'texture' }))
      .toMatchObject({ ok: false, reason: 'source-box-empty' });
    expect(cloneFromBox(s.frame, s.roi, new Uint8Array(s.alpha.length), s.clean, { mode: 'texture' }))
      .toMatchObject({ ok: false, reason: 'empty-target' });
  });

  it('replays patch mode on a 2x native grid from the preview offset without searching', () => {
    const s = scenes.cardboard;
    const up = (src: Uint8Array, w: number, h: number, ch: number) => {
      const out = new Uint8Array(w * h * 4 * ch);
      for (let y = 0; y < 2 * h; y++) for (let x = 0; x < 2 * w; x++) {
        for (let c = 0; c < ch; c++) out[(y * 2 * w + x) * ch + c] = src[((y >> 1) * w + (x >> 1)) * ch + c]!;
      }
      return out;
    };
    const preview = cloneFromBox(s.frame, s.roi, s.alpha, s.clean, { mode: 'patch', excludedFrame: s.excluded });
    if (!preview.ok) throw new Error('refused');
    const roi2 = { x: 2 * s.roi.x, y: 2 * s.roi.y, width: 2 * s.roi.width, height: 2 * s.roi.height };
    const alpha2 = up(s.alpha, s.roi.width, s.roi.height, 1);
    const native = cloneFromBox({ width: 2 * W, height: 2 * H, data: up(s.frame.data, W, H, 4) }, roi2, alpha2,
      preview.replay.fromBox, { mode: 'patch', excludedFrame: up(s.excluded, W, H, 1), offset: preview.replay.offset });
    if (!native.ok) throw new Error(`refused: ${native.reason}`);
    expect(native.replay.offset).toEqual(preview.replay.offset);
    // Before the seam solve, every native mask pixel is the 2x copy of the preview's source pixel.
    let sum = 0, n = 0;
    for (let y = 0; y < roi2.height; y++) for (let x = 0; x < roi2.width; x++) {
      const i = y * roi2.width + x;
      if (!alpha2[i]) continue;
      const p = ((y >> 1) * s.roi.width + (x >> 1)) * 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(native.crop.data[i * 4 + c]! - preview.crop.data[p + c]!);
      n += 3;
    }
    expect(sum / n).toBeLessThan(6);
    // A replayed offset that lands on the label is refused, not clipped.
    const onLabel = cloneFromBox(s.frame, s.roi, s.alpha, norm(56, 56, 236, 150),
      { mode: 'patch', excludedFrame: s.excluded, offset: { dx: 105 * 10000 / W, dy: 40 * 10000 / H } });
    expect(onLabel).toMatchObject({ ok: false, reason: 'no-clean-window' });
  });
});
