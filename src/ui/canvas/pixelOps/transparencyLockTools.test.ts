// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Compositor } from '@/engine/Compositor';
import type { GradientFillSpec } from '@/engine/gl/gradientFill';
import type { RawTextureTileSnapshot } from '@/engine/gl/rasterTileRects';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { createBlankDocument, type Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { ALL_CHANNELS_TARGETED, type ChannelTarget } from '@/model/EditorValueTypes';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { useHistoryBrushStore } from '@/state/historyBrushStore';
import { paintPastTransparencyLock, paintWithinTransparencyLock } from '@/state/transparencyLock';
import { gradientFillPaintAt } from '@/tools/paint/gradientRamp';
import { applyLiquifyPath, createLiquifyField, liquifyGridSize } from '@/tools/paint/liquify';
import { beginSmudgeStroke, extendSmudgeStroke } from '@/tools/paint/smudge';
import { blendHealChannel, healRegion } from '@/tools/paint/heal';
import { cloneSessionMachine, convolveSessionMachine, discardUnchangedFullDrawable, liquifySessionMachine, smudgeSessionMachine } from '@/ui/canvas/hooks/layerSessionMachines';
import type { CloneSession, ConvolveSession, LiquifySession, SmudgeSession } from '@/ui/canvas/hooks/interactionTypes';
import { toolPressBlockCopy } from '@/ui/canvas/hooks/toolPressBlockCopy';
import { useDrawableTarget } from '@/ui/canvas/hooks/useDrawableTarget';
import { useGradientEdit } from '@/ui/canvas/hooks/useGradientEdit';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { uploadHealedRect } from '@/ui/canvas/pixelOps/healScratchStroke';
import { HealStrokeDabs, HealStrokeSpacing, HealStrokeTiles } from '@/ui/canvas/pixelOps/healStroke';
import { HealStrokePixels } from '@/ui/canvas/pixelOps/healStrokePixels';
import { planRegionTileHistoryFromRects } from '@/ui/canvas/pixelOps/regionTileHistory';

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

function floatToHalf(value: number): number {
  f32[0] = value;
  const bits = u32[0]!;
  const sign = (bits >>> 16) & 0x8000;
  const exp = (bits >>> 23) & 0xff;
  const man = bits & 0x7f_ffff;
  if (exp === 0xff) return sign | 0x7c00 | (man ? 0x200 : 0);
  const hExp = exp - 112;
  if (hExp >= 31) return sign | 0x7c00;
  if (hExp <= 0) {
    if (hExp < -10) return sign;
    const full = man | 0x80_0000;
    const shift = 14 - hExp;
    let hm = full >>> shift;
    const rem = full & ((1 << shift) - 1);
    const half = 1 << (shift - 1);
    if (rem > half || (rem === half && (hm & 1) === 1)) hm += 1;
    return sign | hm;
  }
  let hm = man >>> 13;
  const rem = man & 0x1fff;
  let re = hExp;
  if (rem > 0x1000 || (rem === 0x1000 && (hm & 1) === 1)) hm += 1;
  if (hm === 0x400) { hm = 0; re += 1; if (re >= 31) return sign | 0x7c00; }
  return sign | (re << 10) | hm;
}

function halfToFloat(bits: number): number {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exp = (bits >>> 10) & 0x1f;
  const man = bits & 0x3ff;
  if (exp === 0) return sign * man * 2 ** -24;
  if (exp === 0x1f) return man === 0 ? sign * Infinity : Number.NaN;
  return sign * (1 + man / 1024) * 2 ** (exp - 15);
}

const W = 48;
const H = 48;
const GRAY_SRGB = 180;
const GRAY_HEX = '#b4b4b4';
const GRAY_LINEAR = srgbToLinearChannel(GRAY_SRGB / 255);

/** Soft-edged flat-gray disc in RGBA16F, with non-zero hidden RGB in empty pixels to expose leaks. */
function makeSoftGrayDisc(): Uint16Array {
  const data = new Uint16Array(W * H * 4);
  const gHalf = floatToHalf(GRAY_LINEAR);
  const hiddenR = floatToHalf(0.9);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const dist = Math.hypot(x + 0.5 - W / 2, y + 0.5 - H / 2);
      const a = dist <= 10 ? 1 : dist >= 20 ? 0 : (20 - dist) / 10;
      if (a > 0) {
        data[i] = gHalf;
        data[i + 1] = gHalf;
        data[i + 2] = gHalf;
        data[i + 3] = floatToHalf(a);
      } else {
        // Hidden RGB in transparent pixels must stay untouched when locked and must not bleed into edges.
        data[i] = hiddenR;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 0;
      }
    }
  }
  return data;
}

function halfBufferToSrgb(buf: Uint16Array, rect = { x: 0, y: 0, w: W, h: H }): Uint8Array {
  const out = new Uint8Array(rect.w * rect.h * 4);
  for (let row = 0; row < rect.h; row += 1) {
    for (let col = 0; col < rect.w; col += 1) {
      const s = ((rect.y + row) * W + rect.x + col) * 4;
      const d = (row * rect.w + col) * 4;
      out[d] = Math.round(linearToSrgbChannel(Math.min(1, Math.max(0, halfToFloat(buf[s]!)))) * 255);
      out[d + 1] = Math.round(linearToSrgbChannel(Math.min(1, Math.max(0, halfToFloat(buf[s + 1]!)))) * 255);
      out[d + 2] = Math.round(linearToSrgbChannel(Math.min(1, Math.max(0, halfToFloat(buf[s + 2]!)))) * 255);
      out[d + 3] = Math.round(Math.min(1, Math.max(0, halfToFloat(buf[s + 3]!))) * 255);
    }
  }
  return out;
}

/**
 * Software twin of the updated GPU shaders (`gradientFillFragmentShader`, `paintImageFragmentShader`,
 * `warpFragmentShader`, `paintCloneCoverageFragmentShader`, `gpuPaintCoverageFragmentShader`) in RGBA16F,
 * wired through the real `paintWithinTransparencyLock`.
 */
function createLockedToolHarness(locked: boolean) {
  const textures = new Map<string, Uint16Array>();
  const masks = new Map<string, Uint16Array>();
  let channelTarget: ChannelTarget = ALL_CHANNELS_TARGETED;

  const doc0 = createBlankDocument(W, H, 'lock-tools');
  const layerId = doc0.activeLayerId!;
  const doc: EditorDocument = {
    ...doc0,
    layers: doc0.layers.map((layer) => (layer.id === layerId ? { ...layer, transparencyLocked: locked || undefined, hasMask: true } : layer)),
  };
  const initial = makeSoftGrayDisc();
  textures.set(layerId, initial.slice());
  masks.set(layerId, new Uint16Array(W * H * 4).fill(floatToHalf(1)));

  const readHalf = (id: string, kind: 'layer' | 'mask' = 'layer') => (kind === 'mask' ? masks.get(id)! : textures.get(id)!);
  const keepAlphaFor = (kind: 'layer' | 'mask') => kind === 'layer' && channelTarget.keepAlpha === true;

  const srcOver = (dr: number, dg: number, db: number, da: number, sr: number, sg: number, sb: number, sa: number, op: number) => {
    const srcA = Math.min(1, Math.max(0, sa * op));
    const outA = srcA + da * (1 - srcA);
    if (outA <= 1e-6) return [0, 0, 0, 0] as const;
    return [
      (sr * srcA + dr * da * (1 - srcA)) / outA,
      (sg * srcA + dg * da * (1 - srcA)) / outA,
      (sb * srcA + db * da * (1 - srcA)) / outA,
      outA,
    ] as const;
  };

  const applyPaintImageRect = (
    id: string, kind: 'layer' | 'mask', sourceId: string,
    rect: { x: number; y: number; w: number; h: number },
    pixels: Uint8Array, opacity: number, replace = false, encoding: 'linear' | 'srgb' = 'linear',
  ) => {
    const dst = readHalf(id, kind);
    const keepAlpha = keepAlphaFor(kind);
    const src = replace && !keepAlpha ? dst : readHalf(sourceId, kind).slice();
    const op = Math.min(1, Math.max(0, opacity));
    for (let row = 0; row < rect.h; row += 1) {
      for (let col = 0; col < rect.w; col += 1) {
        const pi = (row * rect.w + col) * 4;
        const di = ((rect.y + row) * W + rect.x + col) * 4;
        const pr = pixels[pi]! / 255;
        const pg = pixels[pi + 1]! / 255;
        const pb = pixels[pi + 2]! / 255;
        const pa = pixels[pi + 3]! / 255;
        const dr = halfToFloat(src[di]!);
        const dg = halfToFloat(src[di + 1]!);
        const db = halfToFloat(src[di + 2]!);
        const da = halfToFloat(src[di + 3]!);
        if (replace) {
          if (keepAlpha) {
            if (da > 0 && pa > 0) {
              dst[di] = floatToHalf(srgbToLinearChannel(pr));
              dst[di + 1] = floatToHalf(srgbToLinearChannel(pg));
              dst[di + 2] = floatToHalf(srgbToLinearChannel(pb));
              dst[di + 3] = src[di + 3]!;
            } else {
              dst.set(src.subarray(di, di + 4), di);
            }
          } else {
            dst[di] = floatToHalf(srgbToLinearChannel(pr));
            dst[di + 1] = floatToHalf(srgbToLinearChannel(pg));
            dst[di + 2] = floatToHalf(srgbToLinearChannel(pb));
            dst[di + 3] = floatToHalf(pa);
          }
        } else if (kind === 'mask') {
          const a = pa * op;
          if (a <= 0) { dst.set(src.subarray(di, di + 4), di); continue; }
          const luma = pr * 0.2126 + pg * 0.7152 + pb * 0.0722;
          const v = floatToHalf(dr + (luma - dr) * a);
          dst[di] = v; dst[di + 1] = v; dst[di + 2] = v; dst[di + 3] = floatToHalf(1);
        } else {
          if (pa * op <= 0) { dst.set(src.subarray(di, di + 4), di); continue; }
          const lr = encoding === 'srgb' ? srgbToLinearChannel(pr) : pr;
          const lg = encoding === 'srgb' ? srgbToLinearChannel(pg) : pg;
          const lb = encoding === 'srgb' ? srgbToLinearChannel(pb) : pb;
          if (keepAlpha) {
            if (da > 0) {
              const k = Math.min(1, Math.max(0, pa * op));
              dst[di] = floatToHalf(dr + (lr - dr) * k);
              dst[di + 1] = floatToHalf(dg + (lg - dg) * k);
              dst[di + 2] = floatToHalf(db + (lb - db) * k);
              dst[di + 3] = src[di + 3]!;
            } else {
              dst.set(src.subarray(di, di + 4), di);
            }
          } else {
            const [or, og, ob, oa] = srcOver(dr, dg, db, da, lr, lg, lb, pa, op);
            dst[di] = floatToHalf(or); dst[di + 1] = floatToHalf(og); dst[di + 2] = floatToHalf(ob); dst[di + 3] = floatToHalf(oa);
          }
        }
      }
    }
    return true;
  };

  const rawBridge = {
    copyLayer: (from: string, to: string) => { textures.set(to, textures.get(from)!.slice()); },
    restoreLayer: (from: string, to: string) => { textures.set(to, textures.get(from)!.slice()); },
    copyMask: (layer: string, to: string) => { masks.set(to, masks.get(layer)!.slice()); },
    restoreMask: (from: string, layer: string) => { masks.set(layer, masks.get(from)!.slice()); },
    disposeBackup: (id: string) => { textures.delete(id); masks.delete(id); },
    captureDrawableTiles: (id: string, kind: 'layer' | 'mask', sourceId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => {
      const buf = readHalf(sourceId === id ? id : sourceId, kind);
      return rects.map((r): RawTextureTileSnapshot => {
        const data = new Uint16Array(r.width * r.height * 4);
        for (let row = 0; row < r.height; row += 1) {
          const s = ((r.y + row) * W + r.x) * 4;
          data.set(buf.subarray(s, s + r.width * 4), row * r.width * 4);
        }
        return { role: kind === 'mask' ? 'resource-mask' : 'resource-color', x: r.x, y: r.y, glY: H - (r.y + r.height), width: r.width, height: r.height, storage: 'rgba16f-half', data };
      });
    },
    captureDrawableTilePair: (id: string, kind: 'layer' | 'mask', beforeId: string, afterId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => ({
      before: rawBridge.captureDrawableTiles(id, kind, beforeId, rects),
      after: rawBridge.captureDrawableTiles(id, kind, afterId, rects),
    }),
    restoreDrawableTiles: (id: string, kind: 'layer' | 'mask', tiles: readonly RawTextureTileSnapshot[]) => {
      const buf = readHalf(id, kind);
      for (const tile of tiles) {
        const src = tile.data as Uint16Array;
        for (let row = 0; row < tile.height; row += 1) {
          buf.set(src.subarray(row * tile.width * 4, (row + 1) * tile.width * 4), ((tile.y + row) * W + tile.x) * 4);
        }
      }
    },
    restoreDrawableTilesChecked: (id: string, kind: 'layer' | 'mask', desired: readonly RawTextureTileSnapshot[]) => {
      rawBridge.restoreDrawableTiles(id, kind, desired);
    },
    ...paintWithinTransparencyLock({
      applyCoverage: vi.fn(),
      applyCoverageRegion: vi.fn(),
      applySelectionCoverage: vi.fn(() => true),
      applyGpuBrushDabs: vi.fn((
        id: string, kind: 'layer' | 'mask', backupId: string, _key: string, _w: number, _h: number,
        rect: { x: number; y: number; w: number; h: number }, _dabs: readonly unknown[], _restyle: boolean,
        _color: readonly [number, number, number, number], opacity: number, _erase: boolean, _blend: string,
        effect?: { type: string; gain?: number },
      ) => {
        if (effect?.type !== 'convolve') return false;
        const dst = readHalf(id, kind);
        const src = readHalf(backupId, kind);
        // Mirror gpuPaintCoverageFragmentShader uMode == 5 (alpha-weighted filter, dst.a kept verbatim).
        for (let y = rect.y; y < rect.y + rect.h; y += 1) {
          for (let x = rect.x; x < rect.x + rect.w; x += 1) {
            const i = (y * W + x) * 4;
            const da = halfToFloat(src[i + 3]!);
            if (da <= 0) { dst.set(src.subarray(i, i + 4), i); continue; }
            let sr = 0; let sg = 0; let sb = 0; let sa = 0; let n = 0;
            for (let oy = -1; oy <= 1; oy += 1) for (let ox = -1; ox <= 1; ox += 1) {
              const tx = Math.min(W - 1, Math.max(0, x + ox));
              const ty = Math.min(H - 1, Math.max(0, y + oy));
              const ti = (ty * W + tx) * 4;
              const ta = Math.min(1, Math.max(0, halfToFloat(src[ti + 3]!)));
              if (ta > 0) {
                sr += linearToSrgbChannel(halfToFloat(src[ti]!)) * ta;
                sg += linearToSrgbChannel(halfToFloat(src[ti + 1]!)) * ta;
                sb += linearToSrgbChannel(halfToFloat(src[ti + 2]!)) * ta;
                sa += ta;
              }
              n += 1;
            }
            const gain = effect.gain ?? 1;
            const mixChannel = (ch: number, sum: number) => {
              const own = linearToSrgbChannel(halfToFloat(src[i + ch]!));
              const conv = Math.min(1, Math.max(0, own + gain * (sum / n - own * (sa / n))));
              return floatToHalf(srgbToLinearChannel(own + (conv - own) * opacity));
            };
            dst[i] = mixChannel(0, sr);
            dst[i + 1] = mixChannel(1, sg);
            dst[i + 2] = mixChannel(2, sb);
            dst[i + 3] = src[i + 3]!;
          }
        }
        return true;
      }) as unknown as NonNullable<LayerResourceBridge['applyGpuBrushDabs']>,
      applyGpuCloneDabs: vi.fn((
        id: string, backupId: string, _key: string, _w: number, _h: number,
        rect: { x: number; y: number; w: number; h: number }, _dabs: readonly unknown[], _restyle: boolean,
        opacity: number, _sampleMerged: boolean, sampleOffset: { x: number; y: number },
      ) => {
        const dst = readHalf(id, 'layer');
        const src = readHalf(backupId, 'layer');
        const keepAlpha = keepAlphaFor('layer');
        for (let y = rect.y; y < rect.y + rect.h; y += 1) {
          for (let x = rect.x; x < rect.x + rect.w; x += 1) {
            const i = (y * W + x) * 4;
            const da = halfToFloat(src[i + 3]!);
            if (keepAlpha && da <= 0) { dst.set(src.subarray(i, i + 4), i); continue; }
            const sx = Math.floor(x + sampleOffset.x);
            const sy = Math.floor(y + sampleOffset.y);
            if (sx < 0 || sy < 0 || sx >= W || sy >= H) { dst.set(src.subarray(i, i + 4), i); continue; }
            const si = (sy * W + sx) * 4;
            const sa = halfToFloat(src[si + 3]!);
            if (sa * opacity <= 0) { dst.set(src.subarray(i, i + 4), i); continue; }
            const underA = keepAlpha && da > 0 ? 1 : da;
            const [or, og, ob, oa] = srcOver(
              halfToFloat(src[i]!), halfToFloat(src[i + 1]!), halfToFloat(src[i + 2]!), underA,
              halfToFloat(src[si]!), halfToFloat(src[si + 1]!), halfToFloat(src[si + 2]!), sa, opacity,
            );
            dst[i] = floatToHalf(or); dst[i + 1] = floatToHalf(og); dst[i + 2] = floatToHalf(ob);
            dst[i + 3] = keepAlpha ? src[i + 3]! : floatToHalf(oa);
          }
        }
        return true;
      }) as unknown as NonNullable<LayerResourceBridge['applyGpuCloneDabs']>,
      applyImage: (id, kind, _w, _h, pixels, opacity, replace = false, encoding = 'linear') => {
        applyPaintImageRect(id, kind, id, { x: 0, y: 0, w: W, h: H }, pixels, opacity, replace, encoding);
      },
      applyImageRegion: (id, kind, sourceId, _w, _h, rect, pixels, opacity, replace = false, encoding = 'linear') =>
        applyPaintImageRect(id, kind, sourceId, rect, pixels, opacity, replace, encoding),
      applyGradient: (id, kind, _w, _h, spec: GradientFillSpec, opacity: number, selection) => {
        const dst = readHalf(id, kind);
        const keepAlpha = keepAlphaFor(kind);
        const paint = [0, 0, 0, 0];
        const op = Math.min(1, Math.max(0, opacity));
        for (let y = 0; y < H; y += 1) {
          for (let x = 0; x < W; x += 1) {
            const sel = selection
              ? (selection.selection.data[(y + selection.shiftY) * selection.selection.width + (x + selection.shiftX)] ?? 0)
              : 1;
            if (sel <= 0) continue;
            gradientFillPaintAt(spec, x, y, paint);
            const pa = Math.min(1, Math.max(0, paint[3]!)) * sel;
            if (pa * op <= 0) continue;
            const i = (y * W + x) * 4;
            const dr = halfToFloat(dst[i]!);
            const dg = halfToFloat(dst[i + 1]!);
            const db = halfToFloat(dst[i + 2]!);
            const da = halfToFloat(dst[i + 3]!);
            if (kind === 'mask') {
              const sR = linearToSrgbChannel(Math.min(1, Math.max(0, paint[0]!)));
              const sG = linearToSrgbChannel(Math.min(1, Math.max(0, paint[1]!)));
              const sB = linearToSrgbChannel(Math.min(1, Math.max(0, paint[2]!)));
              let cov = sR * 0.2126 + sG * 0.7152 + sB * 0.0722;
              if (spec.maskInverted) cov = 1 - cov;
              const v = floatToHalf(dr + (cov - dr) * pa * op);
              dst[i] = v; dst[i + 1] = v; dst[i + 2] = v; dst[i + 3] = floatToHalf(1);
            } else if (keepAlpha) {
              if (da > 0) {
                const k = Math.min(1, Math.max(0, pa * op));
                dst[i] = floatToHalf(dr + (paint[0]! - dr) * k);
                dst[i + 1] = floatToHalf(dg + (paint[1]! - dg) * k);
                dst[i + 2] = floatToHalf(db + (paint[2]! - db) * k);
              }
            } else {
              const [or, og, ob, oa] = srcOver(dr, dg, db, da, paint[0]!, paint[1]!, paint[2]!, pa, op);
              dst[i] = floatToHalf(or); dst[i + 1] = floatToHalf(og); dst[i + 2] = floatToHalf(ob); dst[i + 3] = floatToHalf(oa);
            }
          }
        }
        return true;
      },
      applyDisplacementWarp: (id, backupId, gw, gh, displacement) => {
        const dst = readHalf(id, 'layer');
        const src = readHalf(backupId, 'layer');
        const keepAlpha = keepAlphaFor('layer');
        const samplePremul = (ux: number, uy: number) => {
          const cx = Math.min(W - 1, Math.max(0, ux * W - 0.5));
          const cy = Math.min(H - 1, Math.max(0, uy * H - 0.5));
          const x0 = Math.floor(cx); const y0 = Math.floor(cy);
          const x1 = Math.min(W - 1, x0 + 1); const y1 = Math.min(H - 1, y0 + 1);
          const fx = cx - x0; const fy = cy - y0;
          const taps = [
            [x0, y0, (1 - fx) * (1 - fy)], [x1, y0, fx * (1 - fy)],
            [x0, y1, (1 - fx) * fy], [x1, y1, fx * fy],
          ] as const;
          let r = 0; let g = 0; let b = 0; let a = 0;
          for (const [tx, ty, w] of taps) {
            const ti = (ty * W + tx) * 4;
            const ta = halfToFloat(src[ti + 3]!);
            r += halfToFloat(src[ti]!) * ta * w;
            g += halfToFloat(src[ti + 1]!) * ta * w;
            b += halfToFloat(src[ti + 2]!) * ta * w;
            a += ta * w;
          }
          return a > 1e-6 ? [r / a, g / a, b / a, a] as const : [0, 0, 0, 0] as const;
        };
        for (let y = 0; y < H; y += 1) {
          for (let x = 0; x < W; x += 1) {
            const i = (y * W + x) * 4;
            const gx = Math.min(gw - 1, Math.max(0, Math.floor(((x + 0.5) / W) * gw)));
            const gy = Math.min(gh - 1, Math.max(0, Math.floor(((y + 0.5) / H) * gh)));
            const ox = displacement[(gy * gw + gx) * 2]!;
            const oy = displacement[(gy * gw + gx) * 2 + 1]!;
            const da = halfToFloat(src[i + 3]!);
            if ((ox === 0 && oy === 0) || (keepAlpha && da <= 0)) {
              dst.set(src.subarray(i, i + 4), i);
              continue;
            }
            const moved = samplePremul(Math.min(1, Math.max(0, (x + 0.5) / W + ox / gw)), Math.min(1, Math.max(0, (y + 0.5) / H + oy / gh)));
            if (keepAlpha) {
              if (moved[3] > 0) {
                dst[i] = floatToHalf(moved[0]); dst[i + 1] = floatToHalf(moved[1]); dst[i + 2] = floatToHalf(moved[2]);
                dst[i + 3] = src[i + 3]!;
              } else {
                dst.set(src.subarray(i, i + 4), i);
              }
            } else {
              dst[i] = floatToHalf(moved[0]); dst[i + 1] = floatToHalf(moved[1]); dst[i + 2] = floatToHalf(moved[2]); dst[i + 3] = floatToHalf(moved[3]);
            }
          }
        }
      },
    }, (paint) => {
      const prev = channelTarget;
      channelTarget = { ...prev, keepAlpha: true };
      try { return paint(); } finally { channelTarget = prev; }
    }),
  };

  const bridge = rawBridge as unknown as LayerResourceBridge;
  useEditorStore.setState({ hubOpen: false, resourceBridge: bridge });
  useEditorStore.getState().setDocument(doc);
  const layer = useEditorStore.getState().document!.layers[0]!;
  const target = { kind: 'layer' as const, layer, width: W, height: H, offset: layer.offset };

  const compositor = {
    createRasterStrokeSource: (_d: EditorDocument, _l: Layer, _merged: boolean, sourceId?: string) => ({
      width: W,
      height: H,
      readRegion: (rect: { x: number; y: number; w: number; h: number }) => ({
        width: rect.w, height: rect.h, data: halfBufferToSrgb(readHalf(sourceId ?? layerId), rect),
      }),
      dispose: vi.fn(),
    }),
    readLayerPixelsSrgb: () => ({ width: W, height: H, data: halfBufferToSrgb(readHalf(layerId)) }),
    readLayerRegionPixelsSrgb: (_l: Layer, rect: { x: number; y: number; w: number; h: number }) => ({
      width: rect.w, height: rect.h, data: halfBufferToSrgb(readHalf(layerId), rect),
    }),
  } as unknown as Compositor;

  const assertLockedInvariants = (label: string, before: Uint16Array, checkFlatGray = false) => {
    const after = readHalf(layerId);
    let alphaDiff = 0;
    let emptyRgbDiff = 0;
    let maxGrayDelta = 0;
    for (let i = 0; i < after.length; i += 4) {
      if (after[i + 3] !== before[i + 3]) alphaDiff += 1;
      if ((before[i + 3]! & 0x7fff) === 0) {
        if (after[i] !== before[i] || after[i + 1] !== before[i + 1] || after[i + 2] !== before[i + 2]) emptyRgbDiff += 1;
      } else if (checkFlatGray) {
        for (let c = 0; c < 3; c += 1) {
          const srgb = Math.round(linearToSrgbChannel(Math.min(1, Math.max(0, halfToFloat(after[i + c]!)))) * 255);
          maxGrayDelta = Math.max(maxGrayDelta, Math.abs(srgb - GRAY_SRGB));
        }
      }
    }
    expect(alphaDiff, `${label}: alpha bit diff`).toBe(0);
    expect(emptyRgbDiff, `${label}: empty pixel RGB diff`).toBe(0);
    if (checkFlatGray) expect(maxGrayDelta, `${label}: flat-gray rim delta`).toBeLessThanOrEqual(1);
  };

  return {
    layerId, target, bridge, compositor, initial, readHalf, assertLockedInvariants,
    copyTarget: (t: { kind: 'layer' | 'mask'; layer: Layer }, backupId: string) => (
      t.kind === 'mask' ? rawBridge.copyMask(t.layer.id, backupId) : rawBridge.copyLayer(t.layer.id, backupId)
    ),
    restoreTarget: (t: { kind: 'layer' | 'mask'; layer: Layer }, backupId: string) => (
      t.kind === 'mask' ? rawBridge.restoreMask(backupId, t.layer.id) : rawBridge.restoreLayer(backupId, t.layer.id)
    ),
    planTileHistory: (t: { kind: 'layer' | 'mask'; layer: Layer; width: number; height: number }, beforeId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) =>
      planRegionTileHistoryFromRects({
        captureTiles: (srcId, rs) => rawBridge.captureDrawableTiles(t.layer.id, t.kind, srcId, rs),
        captureTilePair: (bId, aId, rs) => rawBridge.captureDrawableTilePair(t.layer.id, t.kind, bId, aId, rs),
      }, beforeId, t.layer.id, rects, t.width, t.height, t.kind),
    commitRegionTileCommand: (label: string, t: { kind: 'layer' | 'mask'; layer: Layer }, diff: { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[]; bytes: number }) =>
      useEditorStore.getState().commitCompletedResourceCommand(
        label,
        () => rawBridge.restoreDrawableTiles(t.layer.id, t.kind, diff.after),
        () => rawBridge.restoreDrawableTiles(t.layer.id, t.kind, diff.before),
        [],
        diff.bytes,
      ),
  };
}

describe('Lock Transparent Pixels shader switch and Compositor wiring', () => {
  it('sets uKeepAlpha = 1 on locked layers only, leaving unlocked and masks at 0', () => {
    const uniforms: Array<{ program: string; name: string; value: unknown }> = [];
    const makeProgram = (name: string) => ({
      use: vi.fn(),
      setUniform: vi.fn((u: string, value: unknown) => { uniforms.push({ program: name, name: u, value }); }),
    });
    const tex = (id: string) => ({ width: 4, height: 4, handle: { id }, bind: vi.fn(), setFilter: vi.fn(), destroy: vi.fn(), uploadPixels: vi.fn(), uploadSubPixels: vi.fn() });
    const destination = tex('dst');
    const backup = tex('bak');
    const paintTex = tex('paint');
    const scratchTex = tex('scratch');
    const tempFbo = { bind: vi.fn(), texture: scratchTex };
    const gl = {
      RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, NEAREST: 0x2600, SCISSOR_TEST: 0x0c11,
      FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6, COLOR_ATTACHMENT0: 0x8ce0, TEXTURE_2D: 0x0de1, FRAMEBUFFER_COMPLETE: 0x8cd5,
      getParameter: vi.fn(() => null), createFramebuffer: vi.fn(() => ({ id: 'fbo' })),
      bindFramebuffer: vi.fn(), framebufferTexture2D: vi.fn(), checkFramebufferStatus: vi.fn(() => 0x8cd5),
      viewport: vi.fn(), deleteFramebuffer: vi.fn(), enable: vi.fn(), disable: vi.fn(), scissor: vi.fn(),
    };
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      gl,
      channelTarget: ALL_CHANNELS_TARGETED,
      paintImageProgram: makeProgram('paintImage'),
      replaceImageProgram: makeProgram('replaceImage'),
      copyProgram: makeProgram('copy'),
      warpProgram: makeProgram('warp'),
      imageRegionTexture: paintTex,
      quad: { drawFullscreen: vi.fn() },
      pool: { acquire: vi.fn(() => tempFbo), release: vi.fn() },
      resources: { getTexture: vi.fn((id: string) => (id === 'layer-1' ? destination : backup)) },
      drawableTexture: vi.fn(() => destination),
      createRgba8Texture: vi.fn(() => paintTex),
      copyTexture: vi.fn(),
      materializeLazyBackupsForSource: vi.fn(),
      materializeLayerPreviewTexture: vi.fn(),
      ensureLazyBackupBeforeRegionWrite: vi.fn(),
      withGlState: vi.fn((op: () => void) => op()),
      bumpLayerSourceRevision: vi.fn(),
      bumpLayerSourceRevisionRegion: vi.fn(),
    }) as unknown as Compositor;

    const px = new Uint8Array(4 * 4 * 4).fill(200);
    const rect = { x: 1, y: 1, w: 2, h: 2 };
    const sub = new Uint8Array(2 * 2 * 4).fill(200);

    // Unlocked replace uses replaceImageProgram directly (off by default).
    expect(compositor.applyImageRegionToDrawable('layer-1', 'layer', 'layer-1', 4, 4, rect, sub, 1, true)).toBe(true);
    expect(uniforms.some((u) => u.name === 'uKeepAlpha')).toBe(false);

    // Locked self-replace (Healing path) shades through paintImageProgram with uMode = 3, uKeepAlpha = 1 into a scratch target.
    compositor.setChannelTarget({ ...ALL_CHANNELS_TARGETED, keepAlpha: true });
    uniforms.length = 0;
    expect(compositor.applyImageRegionToDrawable('layer-1', 'layer', 'layer-1', 4, 4, rect, sub, 1, true)).toBe(true);
    expect(uniforms.find((u) => u.name === 'uMode')?.value).toEqual({ kind: 'int', value: 3 });
    expect(uniforms.find((u) => u.name === 'uKeepAlpha')?.value).toEqual({ kind: 'int', value: 1 });
    expect(uniforms.find((u) => u.name === 'uSourceOffsetX')?.value).toEqual({ kind: 'int', value: 1 });

    // Locked separate-backup replace (Smudge / CPU Convolve) draws directly from backup without scratch.
    uniforms.length = 0;
    expect(compositor.applyImageRegionToDrawable('layer-1', 'layer', 'backup-1', 4, 4, rect, sub, 1, true)).toBe(true);
    expect(uniforms.find((u) => u.name === 'uMode')?.value).toEqual({ kind: 'int', value: 3 });
    expect(uniforms.find((u) => u.name === 'uKeepAlpha')?.value).toEqual({ kind: 'int', value: 1 });
    expect(uniforms.find((u) => u.name === 'uSourceOffsetX')?.value).toEqual({ kind: 'int', value: 0 });

    // Mask writes keep uKeepAlpha = 0 even while keepAlpha is set on channelTarget.
    uniforms.length = 0;
    compositor.applyImageToDrawable('layer-1', 'mask', 4, 4, px, 1, false);
    expect(uniforms.find((u) => u.name === 'uKeepAlpha')?.value).toEqual({ kind: 'int', value: 0 });
  });

  it('paintWithinTransparencyLock wraps image, gradient, and warp only on locked layers and honors paintPastTransparencyLock', () => {
    const doc0 = createBlankDocument(8, 8, 'wrap');
    const id = doc0.activeLayerId!;
    useEditorStore.setState({
      document: { ...doc0, layers: doc0.layers.map((l) => (l.id === id ? { ...l, transparencyLocked: true } : l)) },
    });
    let kept = 0;
    const keep = <T>(run: () => T): T => { kept += 1; return run(); };
    const noop = () => true;
    const wrapped = paintWithinTransparencyLock({
      applyCoverage: noop, applyCoverageRegion: noop, applySelectionCoverage: noop,
      applyGpuBrushDabs: noop, applyGpuCloneDabs: noop,
      applyImage: vi.fn() as unknown as LayerResourceBridge['applyImage'],
      applyGradient: vi.fn(() => true) as unknown as NonNullable<LayerResourceBridge['applyGradient']>,
      applyImageRegion: vi.fn(() => true) as unknown as NonNullable<LayerResourceBridge['applyImageRegion']>,
      applyDisplacementWarp: vi.fn() as unknown as LayerResourceBridge['applyDisplacementWarp'],
    }, keep);
    wrapped.applyImage!(id, 'layer', 8, 8, new Uint8Array(256), 1);
    wrapped.applyImage!(id, 'mask', 8, 8, new Uint8Array(256), 1);
    wrapped.applyGradient!(id, 'layer', 8, 8, {} as GradientFillSpec, 1, null);
    wrapped.applyGradient!(id, 'mask', 8, 8, {} as GradientFillSpec, 1, null);
    wrapped.applyImageRegion!(id, 'layer', id, 8, 8, { x: 0, y: 0, w: 2, h: 2 }, new Uint8Array(16), 1, true);
    wrapped.applyDisplacementWarp!(id, 'bak', 4, 4, new Float32Array(32));
    expect(kept).toBe(4);
    paintPastTransparencyLock(() => {
      wrapped.applyImageRegion!(id, 'layer', id, 8, 8, { x: 0, y: 0, w: 2, h: 2 }, new Uint8Array(16), 1, true);
    });
    expect(kept).toBe(4);
  });

  it('discardUnchangedFullDrawable uses beginSelectionEditDifference on the GPU before scanning tiles', () => {
    const doc0 = createBlankDocument(64, 64, 'diff');
    const layer = doc0.layers[0]!;
    const target: DrawableTarget = { kind: 'layer', layer, width: 64, height: 64, offset: layer.offset };
    const disposeBackup = vi.fn();
    const captureDrawableTiles = vi.fn();
    const finishSync = vi.fn<() => boolean | null>().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const beginSelectionEditDifference = vi.fn(() => ({ pollReady: () => true, finishSync, cancel: vi.fn() }));
    useEditorStore.setState({
      document: doc0,
      resourceBridge: { disposeBackup, captureDrawableTiles, beginSelectionEditDifference } as unknown as LayerResourceBridge,
    });
    expect(discardUnchangedFullDrawable(target, 'bak-1', null)).toBe(true);
    expect(disposeBackup).toHaveBeenCalledWith('bak-1');
    expect(discardUnchangedFullDrawable(target, 'bak-2', { x: 4, y: 4, w: 16, h: 16 })).toBe(false);
    expect(disposeBackup).toHaveBeenCalledTimes(1);
    expect(captureDrawableTiles).not.toHaveBeenCalled();
  });
});

describe('all eight tools preserve bit-exact RGBA16F coverage with Lock Transparent Pixels on', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    useEditorStore.getState().setResourceBridge(null);
  });

  it('keeps bit-exact alpha mid-drag and on release, with zero soft-edge rim, across Gradient, Healing, Clone, Blur, Sharpen, Smudge, and Liquify', () => {
    const env = createLockedToolHarness(true);
    const { layerId, target, bridge, compositor } = env;
    const state = () => useEditorStore.getState();

    // 1. Gradient (GPU + live preview + same-gray flat disc + black-to-transparent soft-edge rimlessness + Undo/Redo + mask)
    state().setActiveTool('gradient');
    state().setForegroundColor(GRAY_HEX);
    state().setBackgroundColor(GRAY_HEX);
    state().updateToolOptions({ fillOpacity: 100, gradientShape: 'linear', gradientColorMode: 'fg-transparent', gradientReverse: false, gradientDither: false });
    const gradBefore = env.readHalf(layerId).slice();
    const { result: grad } = renderHook(() => {
      const s = useEditorStore();
      return useGradientEdit({
        activeTool: s.activeTool, document: s.document, toolOptions: s.toolOptions,
        foregroundColor: s.foregroundColor, backgroundColor: s.backgroundColor,
        dirtyRef: { current: false }, blocked: false,
        getDrawableTarget: useDrawableTarget({ document: s.document, activeEditTarget: s.activeEditTarget }),
        copyTarget: env.copyTarget, restoreTarget: env.restoreTarget,
        applyImage: (t, px, op) => bridge.applyImage(t.layer.id, t.kind, t.width, t.height, px, op),
        discardUnchanged: () => false,
        commitCompletedResourceCommand: s.commitCompletedResourceCommand,
        showToast: vi.fn(),
      });
    });
    const line = { start: { x: 0, y: 0 }, end: { x: 0, y: H } };
    act(() => grad.current.previewLine(line, 1));
    env.assertLockedInvariants('Gradient mid-drag (same gray)', gradBefore, true);
    act(() => grad.current.commitLine(line, { expectedDocument: state().document!, layerId, targetKind: 'layer' }));
    env.assertLockedInvariants('Gradient release (same gray)', gradBefore, true);

    // Black fg-to-transparent gradient: soft edge pixel and opaque interior pixel at the same y must darken equally.
    act(() => { state().setForegroundColor('#000000'); });
    act(() => grad.current.commitLine(line, { expectedDocument: state().document!, layerId, targetKind: 'layer' }));
    env.assertLockedInvariants('Gradient release (black fg-to-transparent)', gradBefore, false);
    const afterBlackGrad = env.readHalf(layerId);
    const rowY = Math.floor(H / 2);
    const interiorR = halfToFloat(afterBlackGrad[(rowY * W + Math.floor(W / 2)) * 4]!);
    const edgeR = halfToFloat(afterBlackGrad[(rowY * W + (Math.floor(W / 2) + 15)) * 4]!);
    expect(Math.abs(edgeR - interiorR)).toBeLessThan(0.002);
    // Undo restores exact pre-gradient pixels.
    act(() => state().undo());
    expect(env.readHalf(layerId)).toEqual(gradBefore);

    // Gradient on the layer's MASK still paints coverage even while layer transparency is locked.
    const maskBefore = env.readHalf(layerId, 'mask').slice();
    act(() => state().setActiveEditTarget({ kind: 'mask', layerId }));
    act(() => grad.current.commitLine(line, { expectedDocument: state().document!, layerId, targetKind: 'mask' }));
    expect(env.readHalf(layerId, 'mask')).not.toEqual(maskBefore);
    act(() => { state().undo(); state().setActiveEditTarget({ kind: 'layer', layerId }); });

    // 2. Spot Healing & Sampled Healing (including Sample All Layers path: straight RGB only, exact RGBA16F alpha kept)
    const healBefore = env.readHalf(layerId).slice();
    const healRect = { x: 10, y: 10, w: 28, h: 28 };
    const origBytes = halfBufferToSrgb(healBefore, healRect);
    const holes = new Uint8Array(healRect.w * healRect.h);
    for (let i = 0; i < holes.length; i += 1) holes[i] = origBytes[i * 4 + 3]! > 0 ? 1 : 0;
    const solved = healRegion(origBytes, origBytes, holes, healRect.w, healRect.h, { linearLight: true, multigrid: true });
    const healedBytes = new Uint8Array(origBytes);
    for (let i = 0; i < holes.length; i += 1) {
      const o = i * 4;
      if (origBytes[o + 3] === 0) continue;
      for (let c = 0; c < 3; c += 1) healedBytes[o + c] = blendHealChannel(origBytes[o + c]!, Math.max(0, (solved[o + c]! - 20)), 0.5);
    }
    const healSession = {
      pointerId: 2, layerId, document: state().document!, target, bridge,
      cancel: vi.fn(),
      spacing: new HealStrokeSpacing({ x: 24, y: 24 }, 16),
      dabs: new HealStrokeDabs(() => undefined, vi.fn()),
      tiles: new HealStrokeTiles(), sourceOffset: null, endpoint: { x: 24, y: 24 },
      pixels: new HealStrokePixels(W, H, (r) => ({ width: r.w, height: r.h, data: halfBufferToSrgb(env.readHalf(layerId), r) })),
      options: state().toolOptions,
    };
    uploadHealedRect(healSession, compositor, healRect, origBytes, healedBytes);
    env.assertLockedInvariants('Healing dab (RGBA16F)', healBefore, false);

    // Restore clean flat gray disc before testing the remaining tools.
    env.readHalf(layerId).set(env.initial);

    // 3. Clone (both GPU and CPU paths, mid-drag + release)
    const pointerEvent = (pointerId: number) => ({ pointerId, shiftKey: false, altKey: false, pressure: 0.5 } as unknown as React.PointerEvent<HTMLElement>);
    state().setCloneSource({ documentId: state().document!.id, point: { x: 24, y: 24 } });
    state().updateToolOptions({ brushSize: 16, brushHardness: 50, brushOpacity: 60, brushFlow: 100, brushSpacing: 25, brushSmoothing: 0, cloneSampleMerged: false, cloneAligned: true });
    for (const [label, disableGpu] of [['Clone GPU', false], ['Clone CPU', true]] as const) {
      const cloneBefore = env.readHalf(layerId).slice();
      const savedGpu = bridge.applyGpuCloneDabs;
      if (disableGpu) (bridge as { applyGpuCloneDabs?: unknown }).applyGpuCloneDabs = undefined;
      const cloneRef = { current: null as CloneSession | null };
      const clonePorts = {
        applyImage: (t: DrawableTarget, px: Uint8Array, op: number, rep?: boolean, enc?: 'linear' | 'srgb') => bridge.applyImage(t.layer.id, t.kind, t.width, t.height, px, op, rep, enc),
        applyImageRegion: (t: DrawableTarget, srcId: string, r: { x: number; y: number; w: number; h: number }, px: Uint8Array, op: number, rep?: boolean, enc?: 'linear' | 'srgb') =>
          bridge.applyImageRegion!(t.layer.id, t.kind, srcId, t.width, t.height, r, px, op, rep, enc),
        cloneAlignedOffsetRef: { current: null },
        compositorRef: { current: compositor },
        copyTarget: env.copyTarget,
        restoreTarget: env.restoreTarget,
        showToast: vi.fn(),
        toolOptions: state().toolOptions,
        document: state().document,
        planTileHistory: env.planTileHistory,
        commitRegionTileCommand: env.commitRegionTileCommand,
        commitCompletedResourceCommand: state().commitCompletedResourceCommand,
      };
      cloneSessionMachine.begin(cloneRef, () => target, clonePorts, pointerEvent(3), { x: 36, y: 24 }, 'clone');
      cloneSessionMachine.continue(cloneRef, () => target, clonePorts, pointerEvent(3), { x: 42, y: 24 });
      env.assertLockedInvariants(`${label} mid-drag`, cloneBefore, true);
      cloneSessionMachine.finish(cloneRef, () => target, clonePorts, 3);
      env.assertLockedInvariants(`${label} release`, cloneBefore, true);
      if (disableGpu) (bridge as { applyGpuCloneDabs?: unknown }).applyGpuCloneDabs = savedGpu;
    }

    // 4 & 5. Blur and Sharpen (GPU + CPU paths)
    for (const mode of ['blur', 'sharpen'] as const) {
      for (const disableGpu of [false, true] as const) {
        const before = env.readHalf(layerId).slice();
        const savedGpu = bridge.applyGpuBrushDabs;
        if (disableGpu) (bridge as { applyGpuBrushDabs?: unknown }).applyGpuBrushDabs = undefined;
        const ref = { current: null as ConvolveSession | null };
        const ports = {
          applyImageReplaceScoped: (t: DrawableTarget, srcId: string, r: { x: number; y: number; w: number; h: number } | null, px: Uint8Array) =>
            r ? bridge.applyImageRegion!(t.layer.id, t.kind, srcId, t.width, t.height, r, px, 1, true) : true,
          brushOptions: () => ({ size: 16, hardness: 50, opacity: 100, flow: 100, spacing: 25, kind: 'brush' as const }),
          compositorRef: { current: compositor },
          copyTarget: env.copyTarget,
          restoreTarget: env.restoreTarget,
          mode,
          rate: 80,
          smoothing: 0,
          document: state().document,
          planTileHistory: env.planTileHistory,
          commitRegionTileCommand: env.commitRegionTileCommand,
          commitCompletedResourceCommand: state().commitCompletedResourceCommand,
          showToast: vi.fn(),
        };
        convolveSessionMachine.begin(ref, () => target, ports, pointerEvent(4), { x: 38, y: 24 });
        convolveSessionMachine.continue(ref, () => target, ports, pointerEvent(4), { x: 43, y: 24 });
        env.assertLockedInvariants(`${mode} (${disableGpu ? 'CPU' : 'GPU'}) mid-drag`, before, true);
        convolveSessionMachine.finish(ref, () => target, ports, 4);
        env.assertLockedInvariants(`${mode} (${disableGpu ? 'CPU' : 'GPU'}) release`, before, true);
        if (disableGpu) (bridge as { applyGpuBrushDabs?: unknown }).applyGpuBrushDabs = savedGpu;
      }
    }

    // 6. Smudge (dragging from empty outside across the soft edge into the disc, with deferred smoothing flush)
    const smudgeBefore = env.readHalf(layerId).slice();
    const smudgeRef = { current: null as SmudgeSession | null };
    const smudgePorts = {
      applyImageReplaceScoped: (t: DrawableTarget, srcId: string, r: { x: number; y: number; w: number; h: number } | null, px: Uint8Array) =>
        r ? bridge.applyImageRegion!(t.layer.id, t.kind, srcId, t.width, t.height, r, px, 1, true) : true,
      compositorRef: { current: compositor },
      copyTarget: env.copyTarget,
      restoreTarget: env.restoreTarget,
      options: () => ({ size: 16, hardness: 50, spacing: 15, rate: 80 }),
      smoothing: 50,
      planTileHistory: env.planTileHistory,
      commitRegionTileCommand: env.commitRegionTileCommand,
      commitCompletedResourceCommand: state().commitCompletedResourceCommand,
    };
    smudgeSessionMachine.begin(smudgeRef, () => target, smudgePorts, pointerEvent(5), { x: 2, y: 24 });
    smudgeSessionMachine.continue(smudgeRef, () => target, smudgePorts, pointerEvent(5), { x: 24, y: 24 });
    env.assertLockedInvariants('Smudge mid-drag (outside -> in)', smudgeBefore, true);
    smudgeSessionMachine.finish(smudgeRef, () => target, smudgePorts, 5);
    env.assertLockedInvariants('Smudge release (outside -> in)', smudgeBefore, true);

    // 7. Liquify (dragging from inside across soft edge AND from outside in)
    const liqBefore = env.readHalf(layerId).slice();
    const liqRef = { current: null as LiquifySession | null };
    const liqPorts = {
      applyPath: (session: LiquifySession, from: { x: number; y: number }, to: { x: number; y: number }) =>
        applyLiquifyPath(session.field, {
          fromX: from.x, fromY: from.y, toX: to.x, toY: to.y,
          layerWidth: W, layerHeight: H, gridScale: session.gridScale,
          brushSize: 20, strength: 0.9, mode: 'push',
        }),
      dirtyRef: { current: false },
      copyTarget: env.copyTarget,
      restoreTarget: env.restoreTarget,
      planTileHistory: env.planTileHistory,
      commitRegionTileCommand: env.commitRegionTileCommand,
      commitCompletedResourceCommand: state().commitCompletedResourceCommand,
    };
    liquifySessionMachine.begin(liqRef, () => target, liqPorts, pointerEvent(6), { x: 24, y: 24 });
    liquifySessionMachine.continue(liqRef, () => target, liqPorts, pointerEvent(6), { x: 42, y: 24 });
    env.assertLockedInvariants('Liquify mid-drag (outward)', liqBefore, true);
    liquifySessionMachine.continue(liqRef, () => target, liqPorts, pointerEvent(6), { x: 10, y: 24 });
    env.assertLockedInvariants('Liquify mid-drag (inward)', liqBefore, true);
    liquifySessionMachine.finish(liqRef, () => target, liqPorts, 6);
    env.assertLockedInvariants('Liquify release', liqBefore, true);

    // 8. History Brush on a blank-origin locked layer refuses in one sentence with a one-press Unlock button.
    useHistoryBrushStore.setState({ refusal: toolPressBlockCopy['transparency-locked'], pixels: null });
    const showToast = vi.fn();
    const hbRef = { current: null as CloneSession | null };
    const begun = cloneSessionMachine.begin(hbRef, () => target, {
      applyImage: vi.fn(), applyImageRegion: vi.fn(() => true), cloneAlignedOffsetRef: { current: null },
      compositorRef: { current: compositor }, copyTarget: env.copyTarget, restoreTarget: env.restoreTarget,
      showToast, toolOptions: state().toolOptions,
    }, pointerEvent(7), { x: 24, y: 24 }, 'history');
    expect(begun).toBe(false);
    expect(showToast).toHaveBeenCalledWith(
      expect.stringContaining('transparent pixels'),
      'refused',
      expect.objectContaining({ label: 'Unlock', run: expect.any(Function) }),
    );
    const unlockAction = showToast.mock.calls[0]?.[2] as { run: () => void };
    unlockAction.run();
    expect(state().document?.layers[0]?.transparencyLocked).toBeFalsy();
  });

  it('keeps unlocked Smudge and unlocked Liquify identical to unguarded behaviour', () => {
    const unlockedPixels = halfBufferToSrgb(makeSoftGrayDisc());
    const geom = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: W, h: H }, sourceSize: { w: W, h: H } };
    const sUnlocked = beginSmudgeStroke(unlockedPixels, W, H, geom, { x: 24, y: 24, pressure: 1 }, { size: 14, hardness: 50, spacing: 15, rate: 80 }, null);
    extendSmudgeStroke(sUnlocked, { x: 44, y: 24, pressure: 1 }, { size: 14, hardness: 50, spacing: 15, rate: 80 });
    // Unlocked smudge spills alpha into empty pixels past radius 20.
    expect(sUnlocked.pixels[(24 * W + 45) * 4 + 3]).toBeGreaterThan(0);

    const sLocked = beginSmudgeStroke(unlockedPixels, W, H, geom, { x: 24, y: 24, pressure: 1 }, { size: 14, hardness: 50, spacing: 15, rate: 80, transparencyLocked: true }, null);
    extendSmudgeStroke(sLocked, { x: 44, y: 24, pressure: 1 }, { size: 14, hardness: 50, spacing: 15, rate: 80, transparencyLocked: true });
    // Locked smudge never changes alpha anywhere.
    for (let i = 3; i < unlockedPixels.length; i += 4) expect(sLocked.pixels[i]).toBe(unlockedPixels[i]);

    // Liquify without lock stretches alpha into empty pixels; with lock, alpha stays bit-exact.
    const envUnlocked = createLockedToolHarness(false);
    const grid = liquifyGridSize(W, H);
    const field = createLiquifyField(grid.width, grid.height);
    applyLiquifyPath(field, {
      fromX: 24, fromY: 24, toX: 42, toY: 24,
      layerWidth: W, layerHeight: H, gridScale: grid.width / W,
      brushSize: 20, strength: 0.9, mode: 'push',
    });
    envUnlocked.bridge.copyLayer(envUnlocked.layerId, 'liq-bak');
    envUnlocked.bridge.applyDisplacementWarp(envUnlocked.layerId, 'liq-bak', field.width, field.height, field.data);
    const afterUnlocked = envUnlocked.readHalf(envUnlocked.layerId);
    let movedAlpha = 0;
    for (let i = 3; i < afterUnlocked.length; i += 4) if (afterUnlocked[i] !== envUnlocked.initial[i]) movedAlpha += 1;
    expect(movedAlpha).toBeGreaterThan(0);
  });
});
