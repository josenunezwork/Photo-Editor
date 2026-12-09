import { describe, expect, it, vi } from 'vitest';
import type { LayerEdgeReplay, PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { copyLayerEdgeReplay } from '@/lib/automation/generalImage/matteEdge';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch, type GeneralImageMaskedPatchStep } from '@/lib/automation/generalImage/operationPlanRunner';
import { fillMatchRing } from '@/lib/automation/generalImage/sources/fillSource';
import { renderLayerSource } from '@/lib/automation/generalImage/sources/layerSourceComposite';

const calls = vi.hoisted(() => ({ native: 0 }));
vi.mock('./sources/componentLocalFill', async importOriginal => {
  const original = await importOriginal<typeof import('./sources/componentLocalFill')>();
  return {
    ...original,
    componentLocalFill: (...args: Parameters<typeof original.componentLocalFill>) => {
      if ((args[3]?.scale ?? 1) > 1) calls.native++;
      return original.componentLocalFill(...args);
    },
  };
});

const { componentLocalFill } = await import('./sources/componentLocalFill');

type Surface = 'wood' | 'fabric';
interface Image { width: number; height: number; data: Uint8Array }

const PREVIEW = { width: 120, height: 90 } as const;
const MAGENTA = [255, 0, 255] as const;

function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return ((seed >>> 16) & 255) / 255 - 0.5;
  };
}

/** Native-resolution surface: wavy wood grain or a two-tone weave, with fine noise at native scale. */
function surface(kind: Surface, width: number, height: number, scale: number): Image {
  const data = new Uint8Array(width * height * 4);
  const noise = rng(kind === 'wood' ? 4242 : 9191);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / scale, v = y / scale;
      let base: readonly number[], detail: number;
      if (kind === 'wood') {
        base = [128, 86, 52];
        detail = Math.sin(v * 0.55 + 2.5 * Math.sin(u * 0.045)) * 20 + Math.sin(y * 0.9 + x * 0.05) * 6;
      } else {
        base = [72, 96, 132];
        const warp = Math.floor(x / Math.max(1, scale)) % 2, weft = Math.floor(y / Math.max(1, scale)) % 2;
        detail = (warp ^ weft ? 14 : -14) + Math.sin(u * 0.3) * 8;
      }
      const n = noise() * 8;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[o + c] = Math.max(0, Math.min(255, Math.round(base[c]! + detail + n)));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function downsample(image: Image, scale: number): Image {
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

/** Preview-grid specks [x, y, radius]; the second sits beside a protected magenta part that touches it. */
const SPECKS = [
  [12, 14, 2], [40, 12, 3], [70, 18, 2], [100, 14, 3], [20, 44, 3], [52, 46, 2],
  [84, 40, 3], [108, 50, 2], [14, 74, 2], [46, 76, 3], [78, 72, 2], [104, 78, 3],
] as const;

function scene(kind: Surface, scale: number) {
  const width = PREVIEW.width * scale, height = PREVIEW.height * scale;
  const truth = surface(kind, width, height, scale);
  const marked = { ...truth, data: truth.data.slice() };
  const speck = new Uint8Array(width * height);
  const protect = new Uint8Array(width * height);
  SPECKS.forEach(([px, py, pr], k) => {
    const cx = (px + 0.5) * scale, cy = (py + 0.5) * scale, r = pr * scale * 0.85;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > r * r) continue;
        speck[y * width + x] = 1;
        marked.data.set(k % 2 ? [242, 238, 230] : [30, 24, 18], (y * width + x) * 4);
      }
    }
  });
  // Protected part: touches the second speck's right edge on the native grid, sharing preview cells with it.
  const [qx, qy, qr] = SPECKS[1];
  let right = 0;
  for (let i = 0; i < speck.length; i++) {
    const x = i % width, y = Math.floor(i / width);
    if (speck[i] && Math.abs(y - (qy + 0.5) * scale) < qr * scale && x < (qx + qr + 2) * scale) right = Math.max(right, x);
  }
  const cx = (qx + 0.5) * scale;
  const paint = (x: number, y: number) => {
    protect[y * width + x] = 1;
    truth.data.set(MAGENTA, (y * width + x) * 4);
    marked.data.set(MAGENTA, (y * width + x) * 4);
  };
  for (let y = Math.round((qy - 6) * scale); y < Math.round((qy + 6) * scale); y++) {
    for (let x = right + 1; x < right + 1 + 8 * scale; x++) paint(x, y);
    // A one-pixel rim hugging the speck's right side: inside cells the working mask claims.
    for (let x = Math.ceil(cx); x <= right; x++) {
      const i = y * width + x;
      if (speck[i]) continue;
      if (speck[i - 1] || speck[i - width] || speck[i + width]) paint(x, y);
    }
  }
  const preview = downsample(marked, scale);
  const previewTruth = downsample(truth, scale);
  // The working mask claims any preview cell a speck touches; the working protection only cells it mostly covers, so
  // native Keep meets protected pixels inside the projected mask (the rounding neighbour).
  const mask = new Uint8Array(PREVIEW.width * PREVIEW.height);
  const protectedShare = new Uint8Array(mask.length);
  for (let i = 0; i < speck.length; i++) {
    const p = Math.floor(Math.floor(i / width) / scale) * PREVIEW.width + Math.floor((i % width) / scale);
    if (speck[i]) mask[p] = 255;
    if (protect[i]) protectedShare[p]++;
  }
  const previewProtect = protectedShare.map(n => n * 2 > scale * scale ? 1 : 0);
  return { scale, truth, marked, speck, protect, preview, previewTruth, mask, previewProtect };
}

type Scene = ReturnType<typeof scene>;
const fullRoi: PixelRect = { x: 0, y: 0, width: PREVIEW.width, height: PREVIEW.height };

function mae(truth: Uint8Array, out: Uint8Array, pixels: (i: number) => boolean, count: number) {
  let sum = 0, n = 0;
  for (let i = 0; i < count; i++) {
    if (!pixels(i)) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(truth[i * 4 + c]! - out[i * 4 + c]!);
    n += 3;
  }
  return sum / n;
}

/** The preview path compete takes: per-speck heal, handed to renderLayerSource as a pre-rendered match-ring crop. */
async function preview(s: Scene) {
  const allowed = s.mask.map((value, i) => s.previewProtect[i] ? 0 : value);
  const excludedFrame = s.mask.map((value, i) => value || s.previewProtect[i] ? 1 : 0);
  const fill = componentLocalFill(s.preview, fullRoi, allowed, { excludedFrame })!;
  expect(fill).not.toBeNull();
  const band = computeRing(allowed, PREVIEW.width, PREVIEW.height, 6);
  const crop = { ...s.preview, roi: fullRoi, data: s.preview.data.slice() };
  const composited = await renderLayerSource({ fill: 'match-ring' }, crop,
    { roi: fullRoi, alpha: allowed, band, reliable: true }, undefined, () => fill.crop, s.preview, 'none');
  const flat = fillMatchRing(crop, allowed, band);
  return { allowed, band, composited, flat };
}

function keep(s: Scene, run: Awaited<ReturnType<typeof preview>>, nativeReplay: LayerEdgeReplay | undefined) {
  const { width } = s.marked;
  const slice = (roi: PixelRect, value: (p: number) => number) => {
    const out = new Uint8Array(roi.width * roi.height);
    for (let i = 0; i < out.length; i++) out[i] = value((roi.y + Math.floor(i / roi.width)) * width + roi.x + i % roi.width);
    return out;
  };
  const step: GeneralImageMaskedPatchStep = {
    sourceSize: PREVIEW, roi: fullRoi, patch: run.composited.patch, mask: run.composited.alpha, band: run.band,
    featherPx: 0, detail: 'none', ...(nativeReplay ? { nativeReplay } : {}),
    nativeWriteLimit: roi => slice(roi, p => s.protect[p] ? 0 : 255),
    nativeProtection: roi => slice(roi, p => s.protect[p]!),
  };
  return applyRetainedMaskedPatch(s.marked, step);
}

/** Native speck pixels whose preview cell the write scope admitted. */
const healable = (s: Scene, allowed: Uint8Array) => (i: number) => {
  const { width } = s.marked;
  return s.speck[i] === 1 && allowed[Math.floor(Math.floor(i / width) / s.scale) * PREVIEW.width + Math.floor((i % width) / s.scale)]! > 0;
};

describe('component-local native Keep replay', () => {
  for (const kind of ['wood', 'fabric'] as const) {
    for (const scale of [2, 4]) {
      it(`heals ${kind} specks again on a ${scale}x native grid inside matte and limit`, async () => {
        const s = scene(kind, scale);
        const run = await preview(s);
        const replay = run.composited.nativeReplay;
        expect(replay?.kind).toBe('component-local');
        const previewMae = mae(s.previewTruth.data, run.composited.raster.data, i => run.allowed[i]! > 0, run.allowed.length);
        const flatMae = mae(s.previewTruth.data, run.flat.data, i => run.allowed[i]! > 0, run.allowed.length);
        // What Keep did before the replay: the upsampled preview patch.
        const before = keep(s, run, undefined);
        calls.native = 0;
        const after = keep(s, run, replay);
        expect(calls.native).toBe(1);
        const pixels = healable(s, run.allowed);
        const count = s.speck.length;
        const beforeMae = mae(s.truth.data, before.data, pixels, count);
        const afterMae = mae(s.truth.data, after.data, pixels, count);
        console.info(`[componentKeep] ${kind} ${scale}x truthMAE preview=${previewMae.toFixed(2)} preview-flat=${flatMae.toFixed(2)}`
          + ` keep-upsampled=${beforeMae.toFixed(2)} keep-native=${afterMae.toFixed(2)}`);
        // Preview MAE is against the box-averaged truth, so native fine noise alone keeps the native figure above it.
        expect(afterMae).toBeLessThan(beforeMae * 0.5);
        expect(afterMae).toBeLessThan(previewMae * 2);
        // Preview and native: nothing outside matte and limit, nothing on the protected part.
        for (let i = 0; i < run.allowed.length; i++) {
          if (run.allowed[i]) continue;
          for (let c = 0; c < 4; c++) expect(run.composited.raster.data[i * 4 + c]).toBe(s.preview.data[i * 4 + c]);
        }
        let outside = 0, onProtected = 0, magenta = 0;
        const { width } = s.marked;
        for (let i = 0; i < count; i++) {
          const o = i * 4;
          const changed = [0, 1, 2, 3].some(c => after.data[o + c] !== s.marked.data[o + c]);
          const cell = Math.floor(Math.floor(i / width) / scale) * PREVIEW.width + Math.floor((i % width) / scale);
          if (changed && (s.protect[i] || !run.allowed[cell])) outside++;
          if (changed && s.protect[i]) onProtected++;
          if (changed && after.data[o]! > 200 && after.data[o + 1]! < 80 && after.data[o + 2]! > 200) magenta++;
        }
        let exposed = 0;
        for (let i = 0; i < count; i++) {
          if (s.protect[i] && run.allowed[Math.floor(Math.floor(i / width) / scale) * PREVIEW.width + Math.floor((i % width) / scale)]) exposed++;
        }
        expect(exposed).toBeGreaterThan(0);
        expect({ outside, onProtected, magenta }).toEqual({ outside: 0, onProtected: 0, magenta: 0 });
      });
    }
  }

  it('keeps the upsampled preview patch byte for byte when the native fill declines', async () => {
    const s = scene('wood', 2);
    const run = await preview(s);
    const replay = run.composited.nativeReplay as Extract<LayerEdgeReplay, { kind: 'component-local' }>;
    // Every native pixel is excluded as a source, so no cluster can heal.
    const starved = { ...replay, excluded: { ...replay.excluded, mask: replay.excluded.mask.map(() => 1) } };
    calls.native = 0;
    expect(keep(s, run, starved).data).toEqual(keep(s, run, undefined).data);
    expect(calls.native).toBe(1);
  });

  it('does nothing new on the working grid and clones independently', async () => {
    const s = scene('wood', 2);
    const run = await preview(s);
    const replay = run.composited.nativeReplay!;
    const step: GeneralImageMaskedPatchStep = {
      sourceSize: PREVIEW, roi: fullRoi, patch: run.composited.patch, mask: run.composited.alpha, band: run.band,
      featherPx: 0, detail: 'none',
    };
    calls.native = 0;
    expect(applyRetainedMaskedPatch(s.preview, { ...step, nativeReplay: replay }).data)
      .toEqual(applyRetainedMaskedPatch(s.preview, step).data);
    expect(calls.native).toBe(0);
    const copy = copyLayerEdgeReplay(replay) as typeof replay & { kind: 'component-local' };
    expect(copy).toEqual(replay);
    copy.excluded.mask[0] = 7;
    expect((replay as typeof copy).excluded.mask[0]).not.toBe(7);
  });
});
