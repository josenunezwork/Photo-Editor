import { describe, expect, it, vi } from 'vitest';
import type { GuidedPatchKeepOutcome, LayerEdgeReplay, PixelRect, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { copyLayerEdgeReplay } from '@/lib/automation/generalImage/matteEdge';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch, type GeneralImageMaskedPatchStep } from '@/lib/automation/generalImage/operationPlanRunner';
import { guidedPatchReplay } from '@/lib/automation/generalImage/sources/guidedPatchFill';
import { proposeLayerCandidates, runLayerCompetition, runSource } from '@/lib/automation/generalImage/sources/index';

const calls = vi.hoisted(() => ({ native: 0 }));
vi.mock('./sources/guidedPatchFill', async importOriginal => {
  const original = await importOriginal<typeof import('./sources/guidedPatchFill')>();
  return {
    ...original,
    guidedPatchFill: (...args: Parameters<typeof original.guidedPatchFill>) => {
      if ((args[4]?.scale ?? 1) > 1) calls.native++;
      return original.guidedPatchFill(...args);
    },
  };
});

type Surface = 'wood' | 'cardboard';
const PREVIEW = { width: 160, height: 120 } as const;
const roi: PixelRect = { x: 0, y: 0, width: PREVIEW.width, height: PREVIEW.height };
const MAGENTA = [255, 0, 255] as const;

function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return ((seed >>> 16) & 255) / 255 - 0.5;
  };
}

/** Native surface: grain laid out on the preview grid plus fine grain and noise that exist only at native scale. */
function surface(kind: Surface, scale: number): Raster {
  const width = PREVIEW.width * scale, height = PREVIEW.height * scale;
  const data = new Uint8Array(width * height * 4);
  const noise = rng(kind === 'wood' ? 4242 : 7373);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / scale, v = y / scale;
      let rgb: readonly number[];
      if (kind === 'wood') {
        const g = 20 * Math.sin(v * 0.6 + 2.2 * Math.sin(u * 0.05)) + 6 * Math.sin(y * 0.9 + x * 0.05) + 0.15 * u;
        rgb = [120 + g, 80 + g * 0.8, 48 + g * 0.5];
      } else {
        const g = 14 * Math.sin(u * 0.9) + 5 * Math.sin(v * 0.31 + u * 0.05) + 6 * Math.sin(x * 1.1 + y * 0.7) - 0.1 * v;
        rgb = [182 + g, 146 + g * 0.9, 100 + g * 0.7];
      }
      const n = noise() * 8;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[o + c] = Math.max(0, Math.min(255, Math.round(rgb[c]! + n)));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function downsample(image: Raster, scale: number): Raster {
  const width = image.width / scale, height = image.height / scale;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) sum += image.data[((y * scale + dy) * image.width + x * scale + dx) * 4 + c]!;
        }
        data[(y * width + x) * 4 + c] = Math.round(sum / (scale * scale));
      }
    }
  }
  return { width, height, data };
}

function gaussian(plane: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.ceil(3 * sigma);
  const k = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const tmp = new Float32Array(plane.length), out = new Float32Array(plane.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let j = -radius; j <= radius; j++) acc += k[j + radius]! * plane[y * width + Math.min(width - 1, Math.max(0, x + j))]!;
      tmp[y * width + x] = acc / sum;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let j = -radius; j <= radius; j++) acc += k[j + radius]! * tmp[Math.min(height - 1, Math.max(0, y + j)) * width + x]!;
      out[y * width + x] = acc / sum;
    }
  }
  return out;
}

function blurRgb(raster: Raster, sigma: number): Uint8Array {
  const out = raster.data.slice();
  const count = raster.width * raster.height;
  for (let c = 0; c < 3; c++) {
    const plane = Float32Array.from({ length: count }, (_, i) => raster.data[i * 4 + c]!);
    const blurred = gaussian(plane, raster.width, raster.height, sigma);
    for (let i = 0; i < count; i++) out[i * 4 + c] = Math.round(blurred[i]!);
  }
  return out;
}

/**
 * A planted dark plug on the native grid, and a protected magenta part touching its right side: a block beside the plug
 * plus a one-pixel rim hugging it inside preview cells the working mask claims (the native rounding neighbour).
 */
function scene(kind: Surface, scale: number, neighbour = true) {
  const truth = surface(kind, scale);
  const { width, height } = truth;
  const marked = { ...truth, data: truth.data.slice() };
  const plug = new Uint8Array(width * height);
  const protect = new Uint8Array(width * height);
  const cx = 80.5 * scale, cy = 60.5 * scale, r = 13.6 * scale;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > r * r) continue;
      plug[y * width + x] = 1;
      marked.data.set([24, 22, 26], (y * width + x) * 4);
    }
  }
  const paint = (x: number, y: number) => {
    protect[y * width + x] = 1;
    truth.data.set(MAGENTA, (y * width + x) * 4);
    marked.data.set(MAGENTA, (y * width + x) * 4);
  };
  for (let y = Math.round(cy - 5 * scale); y < (neighbour ? Math.round(cy + 5 * scale) : -1); y++) {
    let right = 0;
    for (let x = 0; x < width; x++) if (plug[y * width + x]) right = x;
    for (let x = right + 1 + scale; x < right + 1 + 10 * scale; x++) paint(x, y);
    paint(right + 1, y);
  }
  const preview = downsample(marked, scale);
  const previewTruth = downsample(truth, scale);
  const alpha = new Uint8Array(PREVIEW.width * PREVIEW.height);
  const protectedShare = new Uint8Array(alpha.length);
  for (let i = 0; i < plug.length; i++) {
    const p = Math.floor(Math.floor(i / width) / scale) * PREVIEW.width + Math.floor((i % width) / scale);
    if (plug[i]) alpha[p] = 255;
    if (protect[i]) protectedShare[p]++;
  }
  const previewProtect = protectedShare.map(n => n * 2 > scale * scale ? 255 : 0);
  for (let i = 0; i < alpha.length; i++) if (previewProtect[i]) alpha[i] = 0;
  return { scale, neighbour, truth, marked, plug, protect, preview, previewTruth, alpha, previewProtect };
}

type Scene = ReturnType<typeof scene>;

/** A LaMa stand-in: the smoothed preview truth (right shading, no grain) inside whatever alpha it is asked to fill. */
function lamaRunSource(previewTruth: Raster): RunSourceFn {
  const smooth = blurRgb(previewTruth, 4);
  return (source, crop, alpha, band, stage, signal) => {
    if (!('inpaint' in source) || source.inpaint !== 'lama') return runSource(source, crop, alpha, band, stage, signal);
    const data = crop.data.slice();
    for (let i = 0; i < alpha.length; i++) {
      if (!alpha[i]) continue;
      const f = ((crop.roi.y + Math.floor(i / crop.width)) * PREVIEW.width + crop.roi.x + i % crop.width) * 4;
      data.set(smooth.subarray(f, f + 3), i * 4);
      data[i * 4 + 3] = 255;
    }
    return { ...crop, data };
  };
}

async function competeGuided(s: Scene, reports?: GuidedPatchKeepOutcome[]) {
  const layer = { id: 'plug', kind: 'patch', where: { part: 'plug' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
  const matte = { roi, alpha: s.alpha, band: computeRing(s.alpha, PREVIEW.width, PREVIEW.height, 6), reliable: true };
  const result = (await runLayerCompetition({
    layer, intent: 'Remove the plug.', baseRaster: s.preview, matte,
    proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: true, markRemovalAvailable: false }),
    runSource: lamaRunSource(s.previewTruth), writeLimit: () => s.alpha, sharePreviews: false, personMask: s.previewProtect,
    ...(reports ? { guidedPatchKeep: (outcome: GuidedPatchKeepOutcome) => reports.push(outcome) } : {}),
  }))!;
  expect(result.winner.proposal.id).toBe('plug:guided-patch');
  return result.winner;
}

type Winner = Awaited<ReturnType<typeof competeGuided>>;

function keep(s: Scene, winner: Winner, nativeReplay: LayerEdgeReplay | undefined) {
  const { width } = s.marked;
  const slice = (rect: PixelRect, value: (p: number) => number) => {
    const out = new Uint8Array(rect.width * rect.height);
    for (let i = 0; i < out.length; i++) out[i] = value((rect.y + Math.floor(i / rect.width)) * width + rect.x + i % rect.width);
    return out;
  };
  const step: GeneralImageMaskedPatchStep = {
    sourceSize: PREVIEW, roi, patch: winner.crop, mask: winner.alpha, featherPx: 0, detail: 'none',
    ...(nativeReplay ? { nativeReplay } : {}),
    nativeWriteLimit: rect => slice(rect, p => s.protect[p] ? 0 : 255),
    nativeProtection: rect => slice(rect, p => s.protect[p]!),
  };
  return applyRetainedMaskedPatch(s.marked, step);
}

const cellOf = (s: Scene, i: number) => {
  const { width } = s.marked;
  return Math.floor(Math.floor(i / width) / s.scale) * PREVIEW.width + Math.floor((i % width) / s.scale);
};

/** Truth MAE over the native hole, and the hole's high-pass std relative to the clean native surround's. */
function measure(s: Scene, hole: Uint8Array, out: Raster) {
  const { width, height } = out;
  const count = width * height;
  const inHole = (i: number) => s.plug[i] === 1 && !s.protect[i] && hole[cellOf(s, i)]! > 0;
  const truthLow = blurRgb(s.truth, 2 * s.scale), outLow = blurRgb(out, 2 * s.scale);
  let sum = 0, lowSum = 0, n = 0;
  for (let i = 0; i < count; i++) {
    if (!inHole(i)) continue;
    for (let c = 0; c < 3; c++) {
      sum += Math.abs(s.truth.data[i * 4 + c]! - out.data[i * 4 + c]!);
      lowSum += Math.abs(truthLow[i * 4 + c]! - outLow[i * 4 + c]!);
    }
    n += 3;
  }
  const lum = Float32Array.from({ length: count }, (_, i) =>
    0.2126 * out.data[i * 4]! + 0.7152 * out.data[i * 4 + 1]! + 0.0722 * out.data[i * 4 + 2]!);
  const low = gaussian(lum, width, height, s.scale);
  const std = (select: (i: number) => boolean) => {
    let k = 0, a = 0, b = 0;
    for (let i = 0; i < count; i++) {
      if (!select(i)) continue;
      const v = lum[i]! - low[i]!;
      k++;
      a += v;
      b += v * v;
    }
    return Math.sqrt(Math.max(0, b / k - (a / k) ** 2));
  };
  const cx = 80.5 * s.scale, cy = 60.5 * s.scale;
  const surround = (i: number) => {
    const x = i % width, y = Math.floor(i / width);
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    return d > 18 * s.scale && d < 34 * s.scale && x < cx;
  };
  return { mae: sum / n, lowMae: lowSum / n, hf: std(inHole) / std(surround) };
}

describe('guided-patch native Keep replay', () => {
  for (const kind of ['wood', 'cardboard'] as const) {
    for (const scale of [2, 4]) {
      for (const neighbour of [true, false]) {
      it(`resynthesizes ${kind} grain on a ${scale}x native grid inside matte, limit and protection${neighbour ? ' beside a protected part' : ''}`, async () => {
        const s = scene(kind, scale, neighbour);
        const reports: GuidedPatchKeepOutcome[] = [];
        const winner = await competeGuided(s, reports);
        const replay = winner.nativeReplay;
        expect(replay?.kind).toBe('guided-patch');
        const hole = (replay as Extract<LayerEdgeReplay, { kind: 'guided-patch' }>).hole;
        const started = performance.now();
        const before = keep(s, winner, undefined);
        const resampleMs = performance.now() - started;
        calls.native = 0;
        const after = keep(s, winner, replay);
        expect(calls.native).toBe(1);
        expect(reports).toHaveLength(1);
        expect(reports[0]!.healed).toBe(true);
        const main = measure(s, hole, before);
        const branch = measure(s, hole, after);
        console.info(`[guidedKeep] ${kind} ${scale}x${neighbour ? ' protected' : ''} truthMAE main=${main.mae.toFixed(2)} branch=${branch.mae.toFixed(2)}`
          + ` lowMAE main=${main.lowMae.toFixed(2)} branch=${branch.lowMae.toFixed(2)}`
          + ` hfRatio main=${main.hf.toFixed(2)} branch=${branch.hf.toFixed(2)}`
          + ` keepMs resample=${resampleMs.toFixed(0)} native=${reports[0]!.milliseconds.toFixed(0)} holePx=${reports[0]!.holePixels}`);
        // Grain restored toward the native surround's amplitude, shading kept. Synthesized grain cannot know the hidden
        // phase, so total truth error is reported and only bounded.
        expect(Math.abs(1 - branch.hf)).toBeLessThan(Math.abs(1 - main.hf));
        expect(Math.abs(1 - branch.hf)).toBeLessThan(0.12);
        expect(branch.lowMae).toBeLessThan(main.lowMae + 1);
        expect(branch.mae).toBeLessThan(main.mae * 1.5);
        // Nothing outside the native matte ∩ limit, nothing on the protected neighbour, no magenta copied in.
        let outside = 0, onProtected = 0, magenta = 0, exposed = 0, outsideHoleDiffers = 0;
        for (let i = 0; i < s.plug.length; i++) {
          const o = i * 4;
          const changed = [0, 1, 2, 3].some(c => after.data[o + c] !== s.marked.data[o + c]);
          const cell = cellOf(s, i);
          if (changed && (s.protect[i] || !winner.alpha[cell])) outside++;
          if (changed && s.protect[i]) onProtected++;
          if (changed && after.data[o]! > 200 && after.data[o + 1]! < 80 && after.data[o + 2]! > 200) magenta++;
          if (s.protect[i] && winner.alpha[cell]) exposed++;
          if (!hole[cell] && [0, 1, 2, 3].some(c => after.data[o + c] !== before.data[o + c])) outsideHoleDiffers++;
        }
        if (s.neighbour) expect(exposed).toBeGreaterThan(0);
        expect({ outside, onProtected, magenta, outsideHoleDiffers }).toEqual({ outside: 0, onProtected: 0, magenta: 0, outsideHoleDiffers: 0 });
      });
      }
    }
  }

  it('keeps the resampled patch byte for byte, and says why, above the fill window cap', async () => {
    const s = scene('wood', 4);
    const reports: GuidedPatchKeepOutcome[] = [];
    const winner = await competeGuided(s, reports);
    const replay = winner.nativeReplay as Extract<LayerEdgeReplay, { kind: 'guided-patch' }>;
    // A hole the size of the whole preview: 16 x its working pixels exceed the fill's hole cap on the native grid.
    const hole = replay.hole.map((_, i) => (i % PREVIEW.width) > 10 && (i % PREVIEW.width) < 150 ? 255 : 0);
    const mark = hole.map((value, i) => value || winner.alpha[i]!);
    const huge = { kind: 'guided-patch' as const, ...guidedPatchReplay(s.preview, roi, hole, mark, undefined)!, report: replay.report! };
    calls.native = 0;
    const capped = keep(s, { ...winner, alpha: mark }, huge);
    expect(calls.native).toBe(1);
    expect(Buffer.from(capped.data).equals(Buffer.from(keep(s, { ...winner, alpha: mark }, undefined).data))).toBe(true);
    expect(reports.at(-1)).toMatchObject({ healed: false, reason: 'The hole is too large for a texture search.' });
  });

  it('keeps the resampled patch byte for byte when no native source is clean', async () => {
    const s = scene('cardboard', 2);
    const reports: GuidedPatchKeepOutcome[] = [];
    const winner = await competeGuided(s, reports);
    const replay = winner.nativeReplay as Extract<LayerEdgeReplay, { kind: 'guided-patch' }>;
    const starved = { ...replay, excluded: { ...replay.excluded, mask: replay.excluded.mask.map(() => 1) } };
    calls.native = 0;
    expect(Buffer.from(keep(s, winner, starved).data).equals(Buffer.from(keep(s, winner, undefined).data))).toBe(true);
    expect(calls.native).toBe(1);
    expect(reports.at(-1)?.healed).toBe(false);
  });

  it('does nothing new on the working grid and clones independently', async () => {
    const s = scene('wood', 2);
    const winner = await competeGuided(s);
    const replay = winner.nativeReplay!;
    const step: GeneralImageMaskedPatchStep = {
      sourceSize: PREVIEW, roi, patch: winner.crop, mask: winner.alpha, featherPx: 0, detail: 'none',
    };
    calls.native = 0;
    expect(applyRetainedMaskedPatch(s.preview, { ...step, nativeReplay: replay }).data)
      .toEqual(applyRetainedMaskedPatch(s.preview, step).data);
    expect(calls.native).toBe(0);
    const copy = copyLayerEdgeReplay(replay) as Extract<LayerEdgeReplay, { kind: 'guided-patch' }>;
    expect(copy).toEqual(replay);
    copy.hole[0] = 7;
    copy.excluded.mask[0] = 7;
    const original = replay as typeof copy;
    expect(original.hole[0]).not.toBe(7);
    expect(original.excluded.mask[0]).not.toBe(7);
  });
});
