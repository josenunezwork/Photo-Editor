import { describe, expect, it, vi } from 'vitest';
import type { LayerEdgeReplay, PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch, type GeneralImageMaskedPatchStep } from '@/lib/automation/generalImage/operationPlanRunner';
import { renderLayerSource } from '@/lib/automation/generalImage/sources/layerSourceComposite';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

/** Native calls of `componentLocalFill`: how many ran and whether each healed. `main` drops the limit, as main did. */
const native = vi.hoisted(() => ({ calls: 0, healed: 0, main: false }));
vi.mock('./sources/componentLocalFill', async importOriginal => {
  const original = await importOriginal<typeof import('./sources/componentLocalFill')>();
  return {
    ...original,
    componentLocalFill: (...args: Parameters<typeof original.componentLocalFill>) => {
      if ((args[3]?.scale ?? 1) <= 1) return original.componentLocalFill(...args);
      native.calls++;
      const options = native.main ? { ...args[3], maxComponentPx: undefined } : args[3];
      const fill = original.componentLocalFill(args[0], args[1], args[2], options);
      if (fill) native.healed++;
      return fill;
    },
  };
});

const { componentLocalFill, componentLocalMaxPx } = await import('./sources/componentLocalFill');

interface Image { width: number; height: number; data: Uint8Array }

const WORKING = { width: 1536, height: 1024 } as const;
const SCALE = 2;
const MAGENTA = [255, 0, 255] as const;

/** Native wood: grain at working scale plus fine noise at native scale. */
function wood(width: number, height: number): Image {
  const data = new Uint8Array(width * height * 4);
  let seed = 4242;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      const u = x / SCALE, v = y / SCALE;
      const detail = Math.sin(v * 0.55 + 2.5 * Math.sin(u * 0.045)) * 20 + Math.sin(y * 0.9 + x * 0.05) * 6
        + (((seed >>> 16) & 255) / 255 - 0.5) * 8;
      const o = (y * width + x) * 4;
      data[o] = Math.max(0, Math.min(255, Math.round(128 + detail)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(86 + detail)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(52 + detail)));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function downsample(image: Image): Image {
  const width = image.width / SCALE, height = image.height / SCALE;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let dy = 0; dy < SCALE; dy++) {
          for (let dx = 0; dx < SCALE; dx++) sum += image.data[((y * SCALE + dy) * image.width + x * SCALE + dx) * 4 + c]!;
        }
        data[(y * width + x) * 4 + c] = Math.round(sum / (SCALE * SCALE));
      }
    }
  }
  return { width, height, data };
}

/**
 * Two specks on a 1536x1024 working frame, planted at 2x native: a small one and one `across` working pixels wide.
 * A protected magenta part touches the large speck's right side on the native grid.
 */
function scene(small: number, across: number) {
  const width = WORKING.width * SCALE, height = WORKING.height * SCALE;
  const truth = wood(width, height);
  const marked = { ...truth, data: truth.data.slice() };
  const speck = new Uint8Array(width * height);
  const protect = new Uint8Array(width * height);
  const specks = [[420, 400, small], [700, 420, across]] as const;
  for (const [px, py, size] of specks) {
    // Native circle whose working cells span `size` pixels.
    const cx = px * SCALE, cy = py * SCALE, r = size * SCALE / 2 - 0.5;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > r * r) continue;
        speck[y * width + x] = 1;
        marked.data.set(size > 16 ? [30, 24, 18] : [242, 238, 230], (y * width + x) * 4);
      }
    }
  }
  const [bx, by, bs] = specks[1];
  const rightEdge = (y: number) => {
    let right = -1;
    for (let x = bx * SCALE; x < (bx + bs) * SCALE; x++) if (speck[y * width + x]) right = x;
    return right;
  };
  for (let y = (by - 8) * SCALE; y < (by + 8) * SCALE; y++) {
    const right = rightEdge(y);
    for (let x = right + 1; x < right + 1 + 12 * SCALE; x++) {
      protect[y * width + x] = 1;
      truth.data.set(MAGENTA, (y * width + x) * 4);
      marked.data.set(MAGENTA, (y * width + x) * 4);
    }
  }
  const preview = downsample(marked);
  const mask = new Uint8Array(WORKING.width * WORKING.height);
  const protectedShare = new Uint8Array(mask.length);
  for (let i = 0; i < speck.length; i++) {
    const p = Math.floor(Math.floor(i / width) / SCALE) * WORKING.width + Math.floor((i % width) / SCALE);
    if (speck[i]) mask[p] = 255;
    if (protect[i]) protectedShare[p]++;
  }
  const previewProtect = protectedShare.map(n => n * 2 > SCALE * SCALE ? 1 : 0);
  // The matte ROI: the specks' box with a margin, as a resolved matte has.
  let x0: number = WORKING.width, y0: number = WORKING.height, x1 = 0, y1 = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % WORKING.width, y = Math.floor(i / WORKING.width);
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  const roi: PixelRect = { x: x0 - 12, y: y0 - 12, width: x1 - x0 + 25, height: y1 - y0 + 25 };
  const crop = (frame: Uint8Array) => {
    const out = new Uint8Array(roi.width * roi.height);
    for (let i = 0; i < out.length; i++) out[i] = frame[(roi.y + Math.floor(i / roi.width)) * WORKING.width + roi.x + i % roi.width]!;
    return out;
  };
  return { truth, marked, speck, protect, preview, roi, mask: crop(mask), previewProtectFrame: previewProtect };
}

type Scene = ReturnType<typeof scene>;

/** The preview path compete takes at 1536 px: the frame-relative speck limit, then a pre-rendered match-ring crop. */
async function preview(s: Scene) {
  const { roi } = s;
  const allowed = s.mask.map((value, i) => {
    const p = (roi.y + Math.floor(i / roi.width)) * WORKING.width + roi.x + i % roi.width;
    return s.previewProtectFrame[p] ? 0 : value;
  });
  const excludedFrame = new Uint8Array(WORKING.width * WORKING.height);
  for (let i = 0; i < excludedFrame.length; i++) if (s.previewProtectFrame[i]) excludedFrame[i] = 1;
  for (let i = 0; i < allowed.length; i++) {
    if (s.mask[i]) excludedFrame[(roi.y + Math.floor(i / roi.width)) * WORKING.width + roi.x + i % roi.width] = 1;
  }
  const maxComponentPx = componentLocalMaxPx(WORKING.width, WORKING.height);
  const fill = componentLocalFill(s.preview, roi, allowed, { excludedFrame, maxComponentPx, partial: true })!;
  expect(fill).not.toBeNull();
  expect(fill.left).toBeNull();
  const band = computeRing(allowed, roi.width, roi.height, 6);
  const crop = { width: roi.width, height: roi.height, roi, data: new Uint8Array(roi.width * roi.height * 4) };
  for (let y = 0; y < roi.height; y++) {
    const o = ((roi.y + y) * WORKING.width + roi.x) * 4;
    crop.data.set(s.preview.data.subarray(o, o + roi.width * 4), y * roi.width * 4);
  }
  const composited = await renderLayerSource({ fill: 'match-ring' }, crop,
    { roi, alpha: allowed, band, reliable: true }, undefined, () => fill.crop, s.preview, 'none');
  return { allowed, band, composited, maxComponentPx };
}

function step(s: Scene, run: Awaited<ReturnType<typeof preview>>, nativeReplay: LayerEdgeReplay | undefined): GeneralImageMaskedPatchStep {
  const width = s.marked.width;
  const slice = (roi: PixelRect, value: (p: number) => number) => {
    const out = new Uint8Array(roi.width * roi.height);
    for (let i = 0; i < out.length; i++) out[i] = value((roi.y + Math.floor(i / roi.width)) * width + roi.x + i % roi.width);
    return out;
  };
  return {
    sourceSize: WORKING, roi: s.roi, patch: run.composited.patch, mask: run.composited.alpha, band: run.band,
    featherPx: 0, detail: 'none', ...(nativeReplay ? { nativeReplay } : {}),
    nativeWriteLimit: roi => slice(roi, p => s.protect[p] ? 0 : 255),
    nativeProtection: roi => slice(roi, p => s.protect[p]!),
  };
}

function keep(s: Scene, run: Awaited<ReturnType<typeof preview>>, nativeReplay: LayerEdgeReplay | undefined, main = false) {
  native.calls = 0;
  native.healed = 0;
  native.main = main;
  try {
    const kept = applyRetainedMaskedPatch(s.marked, step(s, run, nativeReplay));
    return { kept, calls: native.calls, healed: native.healed };
  } finally {
    native.main = false;
  }
}

/** Native pixels whose working cell lies in the step's mask (nearest projection, as Keep projects it). */
function projectedMatte(s: Scene, alpha: Uint8Array) {
  const { width } = s.marked;
  return (i: number) => {
    const wx = Math.floor((i % width) / SCALE) - s.roi.x, wy = Math.floor(Math.floor(i / width) / SCALE) - s.roi.y;
    return wx >= 0 && wy >= 0 && wx < s.roi.width && wy < s.roi.height && alpha[wy * s.roi.width + wx]! > 0;
  };
}

function mae(truth: Uint8Array, out: Uint8Array, pixels: (i: number) => boolean) {
  let sum = 0, n = 0;
  for (let i = 0; i < truth.length / 4; i++) {
    if (!pixels(i)) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(truth[i * 4 + c]! - out[i * 4 + c]!);
    n += 3;
  }
  return sum / n;
}

/** Largest working-grid component extent of the step mask. */
function extents(alpha: Uint8Array, roi: PixelRect) {
  return labelComponents(alpha, roi.width, roi.height, 8).components
    .map(({ box }) => Math.max(box.width, box.height)).sort((a, b) => a - b);
}

describe('component-local native Keep: the speck limit the preview used', () => {
  it('heals a 72 px speck again at 2x where main declined to the upsampled patch', async () => {
    const s = scene(10, 72);
    const run = await preview(s);
    const replay = run.composited.nativeReplay;
    expect(replay?.kind).toBe('component-local');
    const sizes = extents(run.allowed, s.roi);
    expect(run.maxComponentPx).toBe(87);
    expect(sizes[0]).toBeLessThanOrEqual(16);
    expect(sizes[1]).toBeGreaterThan(64);
    expect(sizes[1]).toBeLessThanOrEqual(run.maxComponentPx);

    const upsampled = keep(s, run, undefined);
    const main = keep(s, run, replay, true);
    const branch = keep(s, run, replay);
    console.info(`[keepReach.72] speck extents=${sizes.join(',')} limit=${run.maxComponentPx}`
      + ` main: native calls=${main.calls} healed=${main.healed}; branch: native calls=${branch.calls} healed=${branch.healed}`);
    // Main: the native fill ran and returned null, so Keep pasted the upsampled preview patch.
    expect({ calls: main.calls, healed: main.healed }).toEqual({ calls: 1, healed: 0 });
    expect(Buffer.compare(Buffer.from(main.kept.data), Buffer.from(upsampled.kept.data))).toBe(0);
    // Branch: the native fill heals.
    expect({ calls: branch.calls, healed: branch.healed }).toEqual({ calls: 1, healed: 1 });

    const inMatte = projectedMatte(s, run.composited.alpha);
    let outside = 0, onProtected = 0, written = 0;
    for (let i = 0; i < s.speck.length; i++) {
      const o = i * 4;
      if (![0, 1, 2, 3].some(c => branch.kept.data[o + c] !== s.marked.data[o + c])) continue;
      written++;
      if (!inMatte(i)) outside++;
      if (s.protect[i]) onProtected++;
    }
    // Per speck: the small one shares the mask with the large one, so on main it lost its native heal too.
    const W = s.marked.width;
    const speckMae = (data: Uint8Array, large: boolean) => mae(s.truth.data, data,
      i => s.speck[i] === 1 && inMatte(i) && !s.protect[i] && (i % W >= 600 * SCALE) === large);
    const [smallHeal, smallUp] = [branch.kept.data, upsampled.kept.data].map(data => speckMae(data, false));
    const [largeHeal, largeUp] = [branch.kept.data, upsampled.kept.data].map(data => speckMae(data, true));
    console.info(`[keepReach.72] native written=${written} outside projected matte=${outside} on protected=${onProtected}`
      + ` truthMAE 10 px speck native heal=${smallHeal.toFixed(2)} upsampled patch=${smallUp.toFixed(2)};`
      + ` 72 px speck native heal=${largeHeal.toFixed(2)} upsampled patch=${largeUp.toFixed(2)}`);
    expect(written).toBeGreaterThan(0);
    expect({ outside, onProtected }).toEqual({ outside: 0, onProtected: 0 });
    expect(smallHeal).toBeLessThan(smallUp);
    // The 72 px speck is not gated on truth MAE: a native heal of a speck this large loses to the upsampled patch on
    // MAE (misaligned grain), as main's own native heal of a 60 px speck does in the next test.
  }, 120_000);

  it('keeps specks of 64 px and under byte-identical to main, and leaves the working-grid Keep unchanged', async () => {
    const s = scene(10, 60);
    const run = await preview(s);
    const replay = run.composited.nativeReplay;
    expect(replay?.kind).toBe('component-local');
    expect(extents(run.allowed, s.roi)[1]).toBeLessThanOrEqual(64);
    const main = keep(s, run, replay, true);
    const branch = keep(s, run, replay);
    expect({ calls: main.calls, healed: main.healed }).toEqual({ calls: 1, healed: 1 });
    expect({ calls: branch.calls, healed: branch.healed }).toEqual({ calls: 1, healed: 1 });
    expect(Buffer.compare(Buffer.from(branch.kept.data), Buffer.from(main.kept.data))).toBe(0);
    const upsampled = keep(s, run, undefined);
    const inMatte = projectedMatte(s, run.composited.alpha);
    const W = s.marked.width;
    const large = (data: Uint8Array) => mae(s.truth.data, data, i => s.speck[i] === 1 && inMatte(i) && !s.protect[i] && i % W >= 600 * SCALE);
    console.info(`[keepReach.60] main 60 px speck truthMAE native heal=${large(main.kept.data).toFixed(2)}`
      + ` upsampled patch=${large(upsampled.kept.data).toFixed(2)}`);

    // Working grid: Keep on the preview raster never reruns the fill and matches main byte for byte.
    native.calls = 0;
    const workingStep = { ...step(s, run, replay), nativeWriteLimit: undefined, nativeProtection: undefined };
    const workingBranch = applyRetainedMaskedPatch(s.preview, workingStep);
    native.main = true;
    const workingMain = applyRetainedMaskedPatch(s.preview, workingStep);
    native.main = false;
    console.info(`[keepReach.60] native healed main=${main.healed} branch=${branch.healed} identical;`
      + ` working-grid native calls=${native.calls}`);
    expect(native.calls).toBe(0);
    expect(Buffer.compare(Buffer.from(workingBranch.data), Buffer.from(workingMain.data))).toBe(0);
  }, 120_000);
});
