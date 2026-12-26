/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import type { GradientFillSpec } from '@/engine/gl/gradientFill';
import type { RawTextureTileSnapshot } from '@/engine/gl/rasterTileRects';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { useHistoryBrushStore } from '@/state/historyBrushStore';
import { gradientFillPaintAt } from '@/tools/paint/gradientRamp';
import { applyLiquifyPath as applyLiquifyFieldPath } from '@/tools/paint/liquify';
import type { CloneSession, ConvolveSession, LiquifySession, SmudgeSession } from '@/ui/canvas/hooks/interactionTypes';
import type { PaintFrameFlushPort } from '@/ui/canvas/hooks/layerSessionMachines';
import { toolPressBlockCopy } from '@/ui/canvas/hooks/toolPressBlockCopy';
import { useCanvasInteraction, useCanvasInteractionState, type CanvasInteractionPorts } from '@/ui/canvas/hooks/useCanvasInteraction';
import { copyDrawableTarget, restoreDrawableTarget, useDrawableTarget } from '@/ui/canvas/hooks/useDrawableTarget';
import { useGradientEdit } from '@/ui/canvas/hooks/useGradientEdit';
import type { StraightPaintGesturePort } from '@/ui/canvas/hooks/useStraightPaintGesture';
import {
  cloneSessionMachine,
  convolveSessionMachine,
  liquifySessionMachine,
  loadCanvasEditing,
  smudgeSessionMachine,
} from '@/ui/canvas/lazyCanvasEditing';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { planRegionTileHistoryFromRects } from '@/ui/canvas/pixelOps/regionTileHistory';

import { keepTileCoverage } from './keepCoverage';

const W = 128;
const H = 128;

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

function toHalf(value: number): number {
  f32[0] = value;
  const bits = u32[0]!;
  const sign = (bits >>> 16) & 0x8000;
  const exp = (bits >>> 23) & 0xff;
  const man = bits & 0x7f_ffff;
  if (exp === 0xff) return sign | 0x7c00 | (man === 0 ? 0 : (man >>> 13) || 0x200);
  const hExp = exp - 112;
  if (hExp >= 31) return sign | 0x7c00;
  if (hExp <= 0) {
    if (hExp < -10) return sign;
    const full = man | 0x80_0000;
    const shift = 14 - hExp;
    let hMan = full >>> shift;
    const rem = full & ((1 << shift) - 1);
    const mid = 1 << (shift - 1);
    if (rem > mid || (rem === mid && (hMan & 1) === 1)) hMan += 1;
    return sign | hMan;
  }
  let hMan = man >>> 13;
  const rem = man & 0x1fff;
  if (rem > 0x1000 || (rem === 0x1000 && (hMan & 1) === 1)) hMan += 1;
  let rExp = hExp;
  if (hMan === 0x400) { hMan = 0; rExp += 1; if (rExp >= 31) return sign | 0x7c00; }
  return sign | (rExp << 10) | hMan;
}

function fromHalf(bits: number): number {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exp = (bits >>> 10) & 0x1f;
  const man = bits & 0x3ff;
  if (exp === 0) return sign * man * 2 ** -24;
  if (exp === 0x1f) return man === 0 ? sign * Infinity : Number.NaN;
  return sign * (1 + man / 1024) * 2 ** (exp - 15);
}

const tile = (storage: RawTextureTileSnapshot['storage'], data: RawTextureTileSnapshot['data']): RawTextureTileSnapshot => ({
  role: 'resource-color', storage, x: 0, y: 0, width: data.length / 4, height: 1, glY: 0, data,
});
const alphas = (data: RawTextureTileSnapshot['data']) => Array.from(data).filter((_, i) => i % 4 === 3);

/** Soft-edged light-gray RGBA16F disc with non-8-bit half-float alpha bits at the edge and sentinel hidden RGB outside. */
function makeSoftDiscHalf(blemish = false): Uint16Array {
  const buf = new Uint16Array(W * H * 4);
  const gray = toHalf(0.8496);
  const dark = toHalf(0.05);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const dist = Math.hypot(x + 0.5 - W / 2, y + 0.5 - H / 2);
      if (dist >= 44) {
        buf[i] = 0x1111; buf[i + 1] = 0x2222; buf[i + 2] = 0x3333; buf[i + 3] = 0;
      } else {
        const isDarkSpot = blemish && Math.hypot(x - 34, y - 64) <= 5;
        const c = isDarkSpot ? dark : gray;
        // Odd LSB on half-transparent edge guarantees 8-bit quantization cannot accidentally match the original bits.
        const alpha = dist <= 24 ? 0x3c00 : (toHalf((44 - dist) / 20) | 1);
        buf[i] = c; buf[i + 1] = c; buf[i + 2] = c; buf[i + 3] = alpha;
      }
    }
  }
  return buf;
}

/**
 * In-memory RGBA16F GPU bridge + compositor double that faithfully reproduces raw engine shader semantics
 * (plain srcOver without paintedUnder on Gradient/CPU Clone, 8-bit replace quantization on CPU Convolve/Smudge/Heal,
 * and premultiplied bilinear warp on Liquify) so any missing Lock Transparent Pixels guard fails immediately.
 */
function createRgba16fEnv(initial: Uint16Array) {
  const textures = new Map<string, Uint16Array>();
  const pendingFlushes: Array<() => void> = [];
  const doc = createBlankDocument(W, H, 'locked-rgba16f');
  const layerId = doc.activeLayerId!;
  const lockedDoc = {
    ...doc,
    layers: doc.layers.map((l) => (l.id === layerId ? { ...l, transparencyLocked: true } : l)),
  };
  textures.set(layerId, initial.slice());

  const getBuf = (id: string) => {
    const buf = textures.get(id);
    if (!buf) throw new Error(`Missing texture ${id}`);
    return buf;
  };

  const readHalfRect = (id: string, rect: { x: number; y: number; width: number; height: number }): RawTextureTileSnapshot => {
    const src = getBuf(id);
    const data = new Uint16Array(rect.width * rect.height * 4);
    for (let row = 0; row < rect.height; row += 1) {
      const srcRow = (rect.y + row) * W + rect.x;
      data.set(src.subarray(srcRow * 4, (srcRow + rect.width) * 4), row * rect.width * 4);
    }
    return {
      role: 'resource-color', storage: 'rgba16f-half',
      x: rect.x, y: rect.y, width: rect.width, height: rect.height, glY: H - (rect.y + rect.height), data,
    };
  };

  const writeHalfTiles = (id: string, tiles: readonly RawTextureTileSnapshot[]) => {
    const dst = getBuf(id);
    for (const t of tiles) {
      const src = t.data as Uint16Array;
      for (let row = 0; row < t.height; row += 1) {
        const dstRow = (t.y + row) * W + t.x;
        dst.set(src.subarray(row * t.width * 4, (row + 1) * t.width * 4), dstRow * 4);
      }
    }
  };

  const readSrgbRegion = (id: string, rect: { x: number; y: number; w: number; h: number }) => {
    const src = getBuf(id);
    const data = new Uint8Array(rect.w * rect.h * 4);
    for (let row = 0; row < rect.h; row += 1) {
      for (let col = 0; col < rect.w; col += 1) {
        const si = ((rect.y + row) * W + rect.x + col) * 4;
        const di = (row * rect.w + col) * 4;
        for (let c = 0; c < 3; c += 1) {
          data[di + c] = Math.round(linearToSrgbChannel(Math.min(1, Math.max(0, fromHalf(src[si + c]!)))) * 255);
        }
        data[di + 3] = Math.round(Math.min(1, Math.max(0, fromHalf(src[si + 3]!))) * 255);
      }
    }
    return { width: rect.w, height: rect.h, data };
  };

  const compositeImage = (
    targetId: string,
    sourceId: string,
    rect: { x: number; y: number; w: number; h: number },
    pixels: Uint8Array,
    opacity: number,
    replace: boolean,
    encoding: 'linear' | 'srgb',
  ) => {
    const dst = getBuf(targetId);
    const srcBase = replace ? dst : getBuf(sourceId);
    for (let row = 0; row < rect.h; row += 1) {
      for (let col = 0; col < rect.w; col += 1) {
        const pi = (row * rect.w + col) * 4;
        const di = ((rect.y + row) * W + rect.x + col) * 4;
        const pr = encoding === 'srgb' ? srgbToLinearChannel(pixels[pi]! / 255) : pixels[pi]! / 255;
        const pg = encoding === 'srgb' ? srgbToLinearChannel(pixels[pi + 1]! / 255) : pixels[pi + 1]! / 255;
        const pb = encoding === 'srgb' ? srgbToLinearChannel(pixels[pi + 2]! / 255) : pixels[pi + 2]! / 255;
        const pa = pixels[pi + 3]! / 255;
        if (replace) {
          dst[di] = toHalf(pr); dst[di + 1] = toHalf(pg); dst[di + 2] = toHalf(pb); dst[di + 3] = toHalf(pa);
        } else {
          const sA = Math.min(1, Math.max(0, pa * opacity));
          if (sA <= 0) {
            dst[di] = srcBase[di]!; dst[di + 1] = srcBase[di + 1]!; dst[di + 2] = srcBase[di + 2]!; dst[di + 3] = srcBase[di + 3]!;
            continue;
          }
          const dR = fromHalf(srcBase[di]!);
          const dG = fromHalf(srcBase[di + 1]!);
          const dB = fromHalf(srcBase[di + 2]!);
          const dA = fromHalf(srcBase[di + 3]!);
          const outA = sA + dA * (1 - sA);
          dst[di] = toHalf(outA > 1e-6 ? (pr * sA + dR * dA * (1 - sA)) / outA : 0);
          dst[di + 1] = toHalf(outA > 1e-6 ? (pg * sA + dG * dA * (1 - sA)) / outA : 0);
          dst[di + 2] = toHalf(outA > 1e-6 ? (pb * sA + dB * dA * (1 - sA)) / outA : 0);
          dst[di + 3] = toHalf(outA);
        }
      }
    }
  };

  const bridge = {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(), replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn(), resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(),
    captureHistogram: vi.fn(() => null), captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
    copyLayer: (from: string, to: string) => { textures.set(to, getBuf(from).slice()); },
    restoreLayer: (from: string, to: string) => { textures.set(to, getBuf(from).slice()); },
    disposeBackup: (id: string) => { textures.delete(id); },
    captureDrawableTiles: (id: string, _kind: 'layer' | 'mask', sourceId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) =>
      rects.map((r) => readHalfRect(sourceId || id, r)),
    captureDrawableTilePair: (_id: string, _kind: 'layer' | 'mask', beforeId: string, afterId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => ({
      before: rects.map((r) => readHalfRect(beforeId, r)),
      after: rects.map((r) => readHalfRect(afterId, r)),
    }),
    restoreDrawableTiles: (id: string, _kind: 'layer' | 'mask', tiles: readonly RawTextureTileSnapshot[]) => { writeHalfTiles(id, tiles); },
    restoreDrawableTilesChecked: (id: string, _kind: 'layer' | 'mask', desired: readonly RawTextureTileSnapshot[]) => { writeHalfTiles(id, desired); },
    applyImage: (id: string, _kind: 'layer' | 'mask', w: number, h: number, pixels: Uint8Array, opacity: number, replace = false, encoding: 'linear' | 'srgb' = 'linear') => {
      compositeImage(id, id, { x: 0, y: 0, w, h }, pixels, opacity, replace, replace ? 'srgb' : encoding);
    },
    applyImageRegion: (id: string, _kind: 'layer' | 'mask', sourceId: string, _w: number, _h: number, rect: { x: number; y: number; w: number; h: number }, pixels: Uint8Array, opacity: number, replace = false, encoding: 'linear' | 'srgb' = 'linear') => {
      compositeImage(id, sourceId, rect, pixels, opacity, replace, replace ? 'srgb' : encoding);
      return true;
    },
    applyGradient: (id: string, _kind: 'layer' | 'mask', w: number, h: number, spec: GradientFillSpec, opacity: number) => {
      const dst = getBuf(id);
      const out = [0, 0, 0, 0];
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          gradientFillPaintAt(spec, x, y, out);
          const sA = Math.min(1, Math.max(0, out[3]! * opacity));
          if (sA <= 0) continue;
          const di = (y * w + x) * 4;
          const dR = fromHalf(dst[di]!);
          const dG = fromHalf(dst[di + 1]!);
          const dB = fromHalf(dst[di + 2]!);
          const dA = fromHalf(dst[di + 3]!);
          const outA = sA + dA * (1 - sA);
          dst[di] = toHalf(outA > 1e-6 ? (out[0]! * sA + dR * dA * (1 - sA)) / outA : 0);
          dst[di + 1] = toHalf(outA > 1e-6 ? (out[1]! * sA + dG * dA * (1 - sA)) / outA : 0);
          dst[di + 2] = toHalf(outA > 1e-6 ? (out[2]! * sA + dB * dA * (1 - sA)) / outA : 0);
          dst[di + 3] = toHalf(outA);
        }
      }
      return true;
    },
    applyDisplacementWarp: (id: string, backupId: string, gw: number, gh: number, disp: Float32Array) => {
      const src = getBuf(backupId);
      const dst = getBuf(id);
      const sampleGrid = (u: number, v: number) => {
        const gx = u * gw - 0.5;
        const gy = v * gh - 0.5;
        const x0 = Math.max(0, Math.min(gw - 1, Math.floor(gx)));
        const y0 = Math.max(0, Math.min(gh - 1, Math.floor(gy)));
        const x1 = Math.max(0, Math.min(gw - 1, x0 + 1));
        const y1 = Math.max(0, Math.min(gh - 1, y0 + 1));
        const fx = gx - Math.floor(gx);
        const fy = gy - Math.floor(gy);
        const at = (cx: number, cy: number, c: number) => disp[(cy * gw + cx) * 2 + c]!;
        const ox = (at(x0, y0, 0) * (1 - fx) + at(x1, y0, 0) * fx) * (1 - fy) + (at(x0, y1, 0) * (1 - fx) + at(x1, y1, 0) * fx) * fy;
        const oy = (at(x0, y0, 1) * (1 - fx) + at(x1, y0, 1) * fx) * (1 - fy) + (at(x0, y1, 1) * (1 - fx) + at(x1, y1, 1) * fx) * fy;
        return [ox, oy] as const;
      };
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W; x += 1) {
          const [ox, oy] = sampleGrid((x + 0.5) / W, (y + 0.5) / H);
          const di = (y * W + x) * 4;
          if (ox === 0 && oy === 0) {
            dst[di] = src[di]!; dst[di + 1] = src[di + 1]!; dst[di + 2] = src[di + 2]!; dst[di + 3] = src[di + 3]!;
            continue;
          }
          const sx = Math.max(0, Math.min(W - 1, x + (ox / gw) * W));
          const sy = Math.max(0, Math.min(H - 1, y + (oy / gh) * H));
          const x0 = Math.floor(sx), y0 = Math.floor(sy);
          const x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
          const fx = sx - x0, fy = sy - y0;
          const taps = [
            [x0, y0, (1 - fx) * (1 - fy)], [x1, y0, fx * (1 - fy)],
            [x0, y1, (1 - fx) * fy], [x1, y1, fx * fy],
          ] as const;
          let pr = 0, pg = 0, pb = 0, pa = 0;
          for (const [tx, ty, w] of taps) {
            const si = (ty * W + tx) * 4;
            const a = fromHalf(src[si + 3]!);
            pr += fromHalf(src[si]!) * a * w;
            pg += fromHalf(src[si + 1]!) * a * w;
            pb += fromHalf(src[si + 2]!) * a * w;
            pa += a * w;
          }
          if (pa > 1e-6) {
            dst[di] = toHalf(pr / pa); dst[di + 1] = toHalf(pg / pa); dst[di + 2] = toHalf(pb / pa); dst[di + 3] = toHalf(pa);
          } else {
            dst[di] = 0; dst[di + 1] = 0; dst[di + 2] = 0; dst[di + 3] = 0;
          }
        }
      }
    },
  } satisfies LayerResourceBridge;

  const compositor = {
    readLayerPixelsSrgb: () => readSrgbRegion(layerId, { x: 0, y: 0, w: W, h: H }),
    readLayerRegionPixelsSrgb: (_layer: unknown, rect: { x: number; y: number; w: number; h: number }) => readSrgbRegion(layerId, rect),
    readCompositeRegionPixelsSrgb: (_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => readSrgbRegion(layerId, rect),
    createRasterStrokeSource: (_doc: unknown, _layer: unknown, _merged: boolean, sourceId: string) => ({
      width: W, height: H,
      readRegion: (rect: { x: number; y: number; w: number; h: number }) => readSrgbRegion(sourceId, rect),
      dispose: () => undefined,
    }),
    adoptCachedCompositeRevision: vi.fn(),
  } as unknown as Compositor;

  const target: DrawableTarget = {
    layer: lockedDoc.layers[0]!, kind: 'layer', width: W, height: H, offset: { x: 0, y: 0 },
  };
  const flushPortRef = {
    current: {
      dirtyRef: { current: false },
      schedulePaintFrameFlush: (run: () => void) => { pendingFlushes.push(run); },
      pendingAsyncCommitRef: { current: null },
    } satisfies PaintFrameFlushPort,
  };
  const planTileHistory = (t: DrawableTarget, beforeId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) =>
    planRegionTileHistoryFromRects(
      {
        captureTiles: (srcId, r) => bridge.captureDrawableTiles(t.layer.id, 'layer', srcId, r),
        captureTilePair: (bId, aId, r) => bridge.captureDrawableTilePair(t.layer.id, 'layer', bId, aId, r),
      },
      beforeId, t.layer.id, rects, t.width, t.height,
    );
  const applyImageRegion = (
    t: DrawableTarget, sourceId: string, rect: { x: number; y: number; w: number; h: number }, pixels: Uint8Array,
    opacity: number, replace = false, encoding: 'linear' | 'srgb' = 'linear',
  ) => bridge.applyImageRegion(t.layer.id, 'layer', sourceId, t.width, t.height, rect, pixels, opacity, replace, encoding);
  const applyImageReplaceScoped = (t: DrawableTarget, sourceId: string, rect: { x: number; y: number; w: number; h: number } | null, pixels: Uint8Array) =>
    rect ? applyImageRegion(t, sourceId, rect, pixels, 1, true) : true;
  const commitRegionTileCommand = vi.fn((label: string, t: DrawableTarget, diff: { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] }) => {
    useEditorStore.getState().commitCompletedResourceCommand(
      label,
      () => writeHalfTiles(t.layer.id, diff.after),
      () => writeHalfTiles(t.layer.id, diff.before),
    );
  });

  useEditorStore.setState({ hubOpen: false, resourceBridge: bridge });
  useEditorStore.getState().setDocument(lockedDoc);

  const assertExactCoverage = (baseline: Uint16Array, label: string) => {
    const now = getBuf(layerId);
    let alphaDiffs = 0;
    let emptyDiffs = 0;
    for (let i = 0; i < baseline.length; i += 4) {
      if (now[i + 3] !== baseline[i + 3]) alphaDiffs += 1;
      if (baseline[i + 3] === 0 && (now[i] !== baseline[i] || now[i + 1] !== baseline[i + 1] || now[i + 2] !== baseline[i + 2])) {
        emptyDiffs += 1;
      }
    }
    expect(alphaDiffs, `${label}: alpha bit diffs`).toBe(0);
    expect(emptyDiffs, `${label}: empty-pixel RGB diffs`).toBe(0);
  };

  const minCoveredChannel = () => {
    const now = getBuf(layerId);
    let min = Infinity;
    for (let i = 0; i < now.length; i += 4) {
      if (now[i + 3] === 0) continue;
      min = Math.min(min, fromHalf(now[i]!), fromHalf(now[i + 1]!), fromHalf(now[i + 2]!));
    }
    return min;
  };

  return {
    bridge, compositor, layerId, target, getBuf, pendingFlushes, flushPortRef,
    planTileHistory, applyImageRegion, applyImageReplaceScoped, commitRegionTileCommand,
    assertExactCoverage, minCoveredChannel,
    copyTarget: (t: DrawableTarget, id: string) => copyDrawableTarget(bridge, t, id),
    restoreTarget: (t: DrawableTarget, id: string) => restoreDrawableTarget(bridge, t, id),
    resetPixels: (pixels: Uint16Array) => { textures.set(layerId, pixels.slice()); },
  };
}

const pointer = (pointerId: number, x = 0, y = 0) =>
  ({ pointerId, button: 0, clientX: x, clientY: y, pressure: 0.5, pointerType: 'mouse', shiftKey: false, altKey: false }) as unknown as PointerEvent<HTMLElement>;

afterEach(() => {
  cleanup();
  useHistoryBrushStore.setState({ refusal: null, pixels: null });
  useEditorStore.getState().setResourceBridge(null);
});

describe('keepTileCoverage', () => {
  const cases = [
    ['rgba16f-half', new Uint16Array([0x3c00, 0x3800, 0x3400, 0x3c00, 0x3c00, 0x3c00, 0x3c00, 0x3801, 0x1111, 0x2222, 0x3333, 0, 0x3a00, 0x3a00, 0x3a00, 0x2e66]),
      new Uint16Array([0x3000, 0x3000, 0x3000, 0x3a00, 0x3500, 0x3500, 0x3500, 0x3c00, 0x3c00, 0, 0, 0x3555, 0, 0, 0, 0x8000])],
    ['rgba8', new Uint8Array([255, 128, 64, 255, 200, 200, 200, 129, 1, 2, 3, 0, 90, 90, 90, 31]),
      new Uint8Array([10, 20, 30, 140, 50, 50, 50, 255, 9, 9, 9, 77, 0, 0, 0, 0])],
  ] as const;

  it.each(cases)('keeps %s coverage to the last bit and the tool’s color where it painted', (storage, before, after) => {
    const kept = keepTileCoverage(tile(storage, before), tile(storage, after))!;
    expect(alphas(kept.data)).toEqual(alphas(before));
    expect(Array.from(kept.data.slice(0, 3))).toEqual(Array.from(after.slice(0, 3)));
    expect(Array.from(kept.data.slice(4, 7))).toEqual(Array.from(after.slice(4, 7)));
    expect(Array.from(kept.data.slice(8))).toEqual(Array.from(before.slice(8)));
  });

  it('removes plain srcOver darkening and lightening rims on half-transparent edges', () => {
    const dstRgb = 0.8496;
    const srcA = 0.59;
    const expected = dstRgb * (1 - srcA);
    for (const dstA of [0.5, 0.25, 0.083, 0.025]) {
      const outA = srcA + dstA * (1 - srcA);
      const rimmedRgb = (dstRgb * dstA * (1 - srcA)) / outA;
      const before = new Uint16Array([toHalf(dstRgb), toHalf(dstRgb), toHalf(dstRgb), toHalf(dstA)]);
      const after = new Uint16Array([toHalf(rimmedRgb), toHalf(rimmedRgb), toHalf(rimmedRgb), toHalf(outA)]);
      const kept = keepTileCoverage(tile('rgba16f-half', before), tile('rgba16f-half', after), { undoSrcOver: true })!;
      expect(kept.data[3]).toBe(before[3]);
      expect(fromHalf(kept.data[0]!)).toBeCloseTo(expected, 2);
    }
  });

  it('changes nothing when the tool kept the coverage', () => {
    const before = new Uint16Array([0x3c00, 0, 0, 0x3800]);
    expect(keepTileCoverage(tile('rgba16f-half', before), tile('rgba16f-half', new Uint16Array([0, 0x3c00, 0, 0x3800])))?.data)
      .toBeUndefined();
  });
});

describe('Lock Transparent Pixels keeps bit-exact RGBA16F coverage across all eight tools', () => {
  it('keeps exact coverage, zero edge rim, and zero empty-surroundings creep across Gradient, Spot/Sampled Healing, Clone, Blur, Sharpen, Smudge, and Liquify', async () => {
    await loadCanvasEditing();
    const flatDisc = makeSoftDiscHalf(false);
    const spottedDisc = makeSoftDiscHalf(true);
    const env = createRgba16fEnv(flatDisc);
    const getTarget = () => env.target;

    // 1. Gradient (live preview + commit) — no edge rim on soft edge, bit-exact alpha.
    useEditorStore.getState().setActiveTool('gradient');
    useEditorStore.getState().setForegroundColor('#000000');
    useEditorStore.getState().updateToolOptions({
      fillOpacity: 100, gradientShape: 'linear', gradientColorMode: 'fg-transparent',
      gradientBlendSpace: 'linear', gradientReverse: false, gradientDither: false,
    });
    const gradHook = renderHook(() => {
      const s = useEditorStore();
      return useGradientEdit({
        activeTool: s.activeTool,
        applyImage: (t, px, op) => env.bridge.applyImage(t.layer.id, 'layer', t.width, t.height, px, op),
        backgroundColor: s.backgroundColor, blocked: false,
        commitCompletedResourceCommand: s.commitCompletedResourceCommand,
        copyTarget: env.copyTarget, dirtyRef: { current: false }, discardUnchanged: () => false,
        document: s.document, foregroundColor: s.foregroundColor,
        getDrawableTarget: useDrawableTarget({ document: s.document, activeEditTarget: s.activeEditTarget }),
        restoreTarget: env.restoreTarget, showToast: vi.fn(), toolOptions: s.toolOptions,
      });
    });
    const gradLine = { start: { x: 64, y: 20 }, end: { x: 64, y: 108 } };
    act(() => gradHook.result.current.previewLine(gradLine, 1));
    env.assertExactCoverage(flatDisc, 'Gradient mid-drag preview');
    act(() => gradHook.result.current.commitLine(gradLine, { expectedDocument: useEditorStore.getState().document!, layerId: env.layerId, targetKind: 'layer' }));
    env.assertExactCoverage(flatDisc, 'Gradient commit');
    const gradRow = 64;
    const interiorR = fromHalf(env.getBuf(env.layerId)[(gradRow * W + 64) * 4]!);
    expect(interiorR).toBeLessThan(0.5);
    for (const edgeX of [26, 32, 38, 42]) {
      const edgeR = fromHalf(env.getBuf(env.layerId)[(gradRow * W + edgeX) * 4]!);
      expect(edgeR, `Gradient edge x=${edgeX}`).toBeCloseTo(interiorR, 2);
    }
    gradHook.unmount();

    // 2. Smudge: (a) flat disc dragged from empty space -> zero creep, (b) spotted disc with deferred rAF flush -> RGB smears, exact RGBA16F alpha kept.
    const smudgeOpts = () => ({ size: 22, hardness: 50, spacing: 10, rate: 70 });
    for (const [label, base, points] of [
      ['Smudge flat creep', flatDisc, [{ x: 10, y: 64 }, { x: 48, y: 64 }, { x: 118, y: 64 }]],
      ['Smudge deferred-flush', spottedDisc, [{ x: 34, y: 64 }, { x: 48, y: 64 }, { x: 20, y: 64 }]],
    ] as const) {
      env.resetPixels(base);
      env.pendingFlushes.length = 0;
      const smudgeRef = { current: null as SmudgeSession | null };
      const smudgeBeginPorts = { applyImageReplaceScoped: env.applyImageReplaceScoped, compositorRef: { current: env.compositor }, copyTarget: env.copyTarget, options: smudgeOpts, paintFrameFlushPortRef: env.flushPortRef };
      smudgeSessionMachine.begin(smudgeRef, getTarget, smudgeBeginPorts, pointer(2), points[0]);
      smudgeSessionMachine.continue(smudgeRef, getTarget, { applyImageReplaceScoped: env.applyImageReplaceScoped, options: smudgeOpts, smoothing: 40 }, pointer(2), points[1]);
      smudgeSessionMachine.continue(smudgeRef, getTarget, { applyImageReplaceScoped: env.applyImageReplaceScoped, options: smudgeOpts, smoothing: 40 }, pointer(2), points[2]);
      if (label === 'Smudge deferred-flush') {
        expect(env.pendingFlushes.length, 'Smudge deferred rAF flush stayed queued until finish').toBeGreaterThan(0);
      }
      // Mid-drag preview skips empty pixels and never alters empty-pixel RGBA.
      for (let i = 0; i < base.length; i += 4) {
        if (base[i + 3] === 0) expect(env.getBuf(env.layerId)[i + 3], `${label} mid-drag empty alpha`).toBe(0);
      }
      smudgeSessionMachine.finish(smudgeRef, getTarget, {
        applyImageReplaceScoped: env.applyImageReplaceScoped, options: smudgeOpts,
        copyTarget: env.copyTarget, restoreTarget: env.restoreTarget,
        commitCompletedResourceCommand: useEditorStore.getState().commitCompletedResourceCommand,
        commitRegionTileCommand: env.commitRegionTileCommand, planTileHistory: env.planTileHistory,
      }, 2);
      env.assertExactCoverage(base, label);
      if (label === 'Smudge flat creep') expect(env.minCoveredChannel(), 'Smudge empty-surroundings creep').toBeGreaterThan(0.84);
      else expect(fromHalf(env.getBuf(env.layerId)[(64 * W + 44) * 4]!), 'Smudge actually smeared dark spot').toBeLessThan(0.84);
    }

    // 3 & 4. Blur & Sharpen (CPU deferred-flush path across soft edge and empty surroundings).
    for (const mode of ['blur', 'sharpen'] as const) {
      env.resetPixels(flatDisc);
      env.pendingFlushes.length = 0;
      const convRef = { current: null as ConvolveSession | null };
      const brushOpts = () => ({ size: 24, hardness: 50, opacity: 100, flow: 100, spacing: 10, kind: 'brush' as const });
      convolveSessionMachine.begin(convRef, getTarget, {
        applyImageReplaceScoped: env.applyImageReplaceScoped, brushOptions: brushOpts,
        compositorRef: { current: env.compositor }, copyTarget: env.copyTarget, mode, paintFrameFlushPortRef: env.flushPortRef, rate: 80,
      }, pointer(3), { x: 14, y: 64 });
      convolveSessionMachine.continue(convRef, getTarget, {
        applyImageReplaceScoped: env.applyImageReplaceScoped, brushOptions: brushOpts,
        document: useEditorStore.getState().document, smoothing: 40,
      }, pointer(3), { x: 54, y: 64 });
      expect(env.pendingFlushes.length).toBeGreaterThan(0);
      convolveSessionMachine.finish(convRef, getTarget, {
        applyImageReplaceScoped: env.applyImageReplaceScoped, brushOptions: brushOpts,
        document: useEditorStore.getState().document, copyTarget: env.copyTarget, restoreTarget: env.restoreTarget,
        commitCompletedResourceCommand: useEditorStore.getState().commitCompletedResourceCommand,
        commitRegionTileCommand: env.commitRegionTileCommand, planTileHistory: env.planTileHistory, showToast: vi.fn(),
      }, 3);
      env.assertExactCoverage(flatDisc, `${mode} deferred-flush finish`);
      expect(env.minCoveredChannel(), `${mode} empty-surroundings creep`).toBeGreaterThan(0.84);
    }

    // 5. Clone (CPU deferred-flush path at 50% opacity from an opaque dark interior strip onto opaque interior AND faint soft edge).
    const cloneDisc = flatDisc.slice();
    const darkHalf = toHalf(0.05);
    for (let y = 52; y <= 76; y += 1) {
      for (let x = 44; x <= 74; x += 1) {
        const i = (y * W + x) * 4;
        cloneDisc[i] = darkHalf; cloneDisc[i + 1] = darkHalf; cloneDisc[i + 2] = darkHalf;
      }
    }
    env.resetPixels(cloneDisc);
    env.pendingFlushes.length = 0;
    useEditorStore.getState().setCloneSource({ documentId: useEditorStore.getState().document!.id, point: { x: 46, y: 64 } });
    useEditorStore.getState().updateToolOptions({ brushSize: 16, brushHardness: 100, brushOpacity: 50, brushFlow: 100, brushSpacing: 10, brushSmoothing: 40, cloneSampleMerged: false, cloneAligned: true });
    const cloneRef = { current: null as CloneSession | null };
    const clonePorts = {
      applyImage: (t: DrawableTarget, px: Uint8Array, op: number, rep?: boolean, enc?: 'linear' | 'srgb') =>
        env.bridge.applyImage(t.layer.id, 'layer', t.width, t.height, px, op, rep, enc),
      applyImageRegion: env.applyImageRegion,
      cloneAlignedOffsetRef: { current: null },
      compositorRef: { current: env.compositor },
      copyTarget: env.copyTarget,
      document: useEditorStore.getState().document,
      paintFrameFlushPortRef: env.flushPortRef,
      restoreTarget: env.restoreTarget,
      showToast: vi.fn(),
      toolOptions: useEditorStore.getState().toolOptions,
      commitCompletedResourceCommand: useEditorStore.getState().commitCompletedResourceCommand,
      commitRegionTileCommand: env.commitRegionTileCommand,
      planTileHistory: env.planTileHistory,
    };
    cloneSessionMachine.begin(cloneRef, getTarget, clonePorts, pointer(4), { x: 78, y: 64 }, 'clone');
    cloneSessionMachine.continue(cloneRef, getTarget, clonePorts, pointer(4), { x: 104, y: 64 });
    expect(env.pendingFlushes.length).toBeGreaterThan(0);
    cloneSessionMachine.finish(cloneRef, getTarget, clonePorts, 4);
    env.assertExactCoverage(cloneDisc, 'CPU Clone deferred-flush finish');
    const clonedInterior = fromHalf(env.getBuf(env.layerId)[(64 * W + 78) * 4]!);
    const clonedEdge = fromHalf(env.getBuf(env.layerId)[(64 * W + 104) * 4]!);
    expect(clonedInterior).toBeLessThan(0.5);
    expect(clonedEdge, 'CPU Clone edge matches interior (no dark rim)').toBeCloseTo(clonedInterior, 2);

    // 6. Liquify (pushing out across edge and in from empty surroundings) — live locked, no creep, finish returns true when restoring.
    env.resetPixels(flatDisc);
    useEditorStore.getState().updateToolOptions({ liquifyMode: 'push', liquifySize: 28, liquifyStrength: 90 });
    const liqRef = { current: null as LiquifySession | null };
    const applyPath = (session: LiquifySession, from: { x: number; y: number }, to: { x: number; y: number }) =>
      applyLiquifyFieldPath(session.field, {
        fromX: from.x, fromY: from.y, toX: to.x, toY: to.y,
        layerWidth: W, layerHeight: H, gridScale: session.gridScale, brushSize: 28, strength: 0.9, mode: 'push',
      });
    liquifySessionMachine.begin(liqRef, getTarget, { applyPath, dirtyRef: { current: false } }, pointer(5), { x: 34, y: 64 });
    liquifySessionMachine.continue(liqRef, getTarget, { applyPath, dirtyRef: { current: false } }, pointer(5), { x: 10, y: 64 });
    env.assertExactCoverage(flatDisc, 'Liquify mid-drag outward');
    liquifySessionMachine.continue(liqRef, getTarget, { applyPath, dirtyRef: { current: false } }, pointer(5), { x: 52, y: 64 });
    env.assertExactCoverage(flatDisc, 'Liquify mid-drag inward');
    // Simulate a warp whose alpha wasn't restored mid-drag (e.g. >2 MP stroke): finish must restore and return true so canvas redraws.
    env.bridge.applyDisplacementWarp(env.layerId, liqRef.current!.backupId, liqRef.current!.field.width, liqRef.current!.field.height, liqRef.current!.field.data);
    const liqNeedsRedraw = liquifySessionMachine.finish(liqRef, getTarget, {
      copyTarget: env.copyTarget, restoreTarget: env.restoreTarget,
      commitCompletedResourceCommand: useEditorStore.getState().commitCompletedResourceCommand,
      commitRegionTileCommand: env.commitRegionTileCommand, planTileHistory: env.planTileHistory,
    }, 5);
    expect(liqNeedsRedraw, 'Liquify finish requests redraw after restoring coverage').toBe(true);
    env.assertExactCoverage(flatDisc, 'Liquify finish');
    expect(env.minCoveredChannel(), 'Liquify empty-surroundings creep').toBeGreaterThan(0.84);

    // 7 & 8. Spot Healing and Sampled Healing (with Sample All Layers) through real useCanvasInteraction.
    const hostEl = document.createElement('div');
    hostEl.getBoundingClientRect = () => new DOMRect(0, 0, W, H);
    hostEl.setPointerCapture = vi.fn();
    hostEl.releasePointerCapture = vi.fn();
    hostEl.hasPointerCapture = vi.fn(() => true);
    const straight: StraightPaintGesturePort = {
      prepare: vi.fn(() => null), move: vi.fn(), publishing: vi.fn(), settle: vi.fn(), retire: vi.fn(() => false), leave: vi.fn(), shift: vi.fn(),
    };
    const interactionHook = renderHook(() => {
      const state = useCanvasInteractionState();
      const s = useEditorStore();
      const ports: CanvasInteractionPorts = {
        state, containerRef: useRef(hostEl), compositorRef: useRef(env.compositor), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
        document: s.document, viewport: s.viewport, activeTool: s.activeTool, activeEditTarget: s.activeEditTarget, toolOptions: s.toolOptions,
        foregroundColor: s.foregroundColor, backgroundColor: s.backgroundColor, showRulers: false, showGuides: false, snapToGuides: false,
        openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: s.setCursor, beginInlineTextEdit: vi.fn(() => false), commitInlineTextEdit: vi.fn(), inlineTextEdit: null,
        showZoomReadout: vi.fn(), setViewport: s.setViewport, zoomAtPoint: s.zoomAtPoint, addGuide: s.addGuide, moveGuide: s.moveGuide, deleteGuide: s.deleteGuide,
        applySelection: s.applySelection, previewDocument: s.previewDocument, commitDocumentChange: s.commitDocumentChange, executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: s.commitCompletedResourceCommand,
        setForegroundColor: s.setForegroundColor, setBackgroundColor: s.setBackgroundColor, recordPickedColor: s.recordPickedColor, activeRasterLayer: (d) => activeLayerOf(d),
        straightPaintGesture: straight,
      };
      return useCanvasInteraction(ports);
    });
    const healEvent = (type: 'pointerdown' | 'pointerup', id: number, x: number, y: number) => ({
      type, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, currentTarget: hostEl,
      pointerId: id, pointerType: 'mouse', pressure: 1, preventDefault: vi.fn(),
    } as unknown as PointerEvent<HTMLElement>);
    for (const mode of ['spot', 'sampled-merged'] as const) {
      env.resetPixels(spottedDisc);
      act(() => {
        useEditorStore.setState({ viewport: { zoom: 1, panX: 0, panY: 0 } });
        useEditorStore.getState().setActiveTool('heal');
        useEditorStore.getState().setCloneSource({ documentId: useEditorStore.getState().document!.id, point: { x: 64, y: 64 } });
        useEditorStore.getState().updateToolOptions({
          brushSize: 16, brushOpacity: 50, healHardness: 80,
          healAutomatic: mode === 'spot', cloneSampleMerged: mode === 'sampled-merged', cloneAligned: true,
        });
      });
      const blemishBefore = fromHalf(env.getBuf(env.layerId)[(64 * W + 34) * 4]!);
      const id = mode === 'spot' ? 6 : 7;
      act(() => { interactionHook.result.current.onPointerDown(healEvent('pointerdown', id, 34, 64)); });
      act(() => { interactionHook.result.current.endPointer(healEvent('pointerup', id, 34, 64)); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      env.assertExactCoverage(spottedDisc, `Healing (${mode})`);
      const blemishAfter = fromHalf(env.getBuf(env.layerId)[(64 * W + 34) * 4]!);
      expect(blemishAfter, `Healing (${mode}) lightened blemish`).toBeGreaterThan(blemishBefore);
      // Sample All Layers must blend at straight weight 0.5 (~0.45 linear), not srcOver's alpha-inflated weight (~0.56).
      if (mode === 'sampled-merged') {
        expect(blemishAfter, 'Sample All Layers Healing has no alpha-weighted rim').toBeLessThan(0.5);
      }
    }
    interactionHook.unmount();
  });

  it('offers a one-press Unlock action when History Brush refuses a blank-origin locked layer', () => {
    const env = createRgba16fEnv(makeSoftDiscHalf(false));
    const showToast = vi.fn();
    useHistoryBrushStore.setState({ refusal: toolPressBlockCopy['transparency-locked'], pixels: null });
    const cloneRef = { current: null as CloneSession | null };
    const started = cloneSessionMachine.begin(
      cloneRef, () => env.target,
      {
        applyImage: vi.fn(), applyImageRegion: vi.fn(() => true), cloneAlignedOffsetRef: { current: null },
        compositorRef: { current: env.compositor }, copyTarget: env.copyTarget, restoreTarget: env.restoreTarget,
        showToast, toolOptions: useEditorStore.getState().toolOptions,
      },
      pointer(9), { x: 64, y: 64 }, 'history',
    );
    expect(started).toBe(false);
    expect(showToast).toHaveBeenCalledWith(
      expect.stringMatching(/transparent pixels.*locked\.$/i),
      'refused',
      expect.objectContaining({ label: 'Unlock', run: expect.any(Function) }),
    );
    const action = showToast.mock.calls[0]?.[2] as { run: () => void };
    action.run();
    expect(useEditorStore.getState().document?.layers[0]?.transparencyLocked).toBeFalsy();
  });
});
