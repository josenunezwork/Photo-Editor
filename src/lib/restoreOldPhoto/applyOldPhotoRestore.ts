import { createNewAdjustmentNode, defaultLevelsChannel, defaultLevelsMap } from '@/engine/ops/registry';
import { applyHomography, type Homography } from '@/lib/homography';
import type { AdjustmentNode, LevelsMap } from '@/model/AdjustmentNode';
import { replaceLayers, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createId, createRasterLayer, type Layer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';

import {
  angledPrintOutputQuad,
  pixelToPrintHomography,
  warpPrintQuad,
} from './detectAngledPrint';
import type { RestoreFaultId, RestorePhotoAnalysis, RestoreSettings } from './restoreTypes';

/**
 * Renders live Restore Old Photo previews (exact match to the WebGL2 adjustment shaders) and builds the
 * non-destructive `"Restore Old Photo"` group layer stack for Keep (one Undo step, each repair a layer of its own).
 */

export interface PreviewRepairLayers {
  readonly width: number;
  readonly height: number;
  /** Dimensions of the print-space sparse repair caches (matches `angle.aspectRatio` when angled, else `width × height`). */
  readonly printWidth: number;
  readonly printHeight: number;
  /** Straightened copy when `analysis.angle` is present (preserving `aspectRatio`); otherwise the base preview image. */
  readonly baseRectified: Uint8Array;
  /** Unwarped preview image (used when angle strength < 1 or angle is switched off). */
  readonly baseRaw: Uint8Array;
  readonly dustLayer: Uint8Array | null;
  readonly scratchesLayer: Uint8Array | null;
  readonly stainsLayer: Uint8Array | null;
}

export interface RestoreLayerNames {
  readonly group: string;
  readonly angle: string;
  readonly dust: string;
  readonly scratches: string;
  readonly stains: string;
  readonly yellowing: string;
  readonly faded: string;
  readonly contrast: string;
  readonly soft: string;
  readonly toning: string;
}

export const RESTORE_LAYER_NAMES: RestoreLayerNames = {
  group: 'Restore Old Photo',
  angle: 'Print angle',
  dust: 'Dust and specks',
  scratches: 'Scratches and folds',
  stains: 'Stains',
  yellowing: 'Yellowing',
  faded: 'Faded colors',
  contrast: 'Low contrast',
  soft: 'Soft picture',
  toning: 'Warm toning',
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function applyLevelsChannel(v: number, lowIn: number, highIn: number, gamma: number): number {
  const denom = Math.max(1e-4, highIn - lowIn);
  const t = clamp01((v - lowIn) / denom);
  return Math.pow(t, 1 / Math.max(0.1, gamma));
}

function blendSparseOver(dst: Uint8Array, layer: Uint8Array, opacity: number): void {
  const s = clamp01(opacity);
  if (s <= 0) return;
  for (let i = 0; i < dst.length; i += 4) {
    const la = layer[i + 3]!;
    if (la === 0) continue;
    const a = (la / 255) * s;
    const inv = 1 - a;
    dst[i] = clampByte(dst[i]! * inv + layer[i]! * a);
    dst[i + 1] = clampByte(dst[i + 1]! * inv + layer[i + 1]! * a);
    dst[i + 2] = clampByte(dst[i + 2]! * inv + layer[i + 2]! * a);
  }
}

/**
 * Composite a print-space sparse repair layer `(layerW × layerH)` onto output canvas `(outW × outH)` through
 * `outPxToPrint` so dust, scratches, and stains track the print cleanly at EVERY `angleStrength` (including 0 = OFF).
 */
function blendWarpedSparseOver(
  dst: Uint8Array,
  outW: number,
  outH: number,
  layer: Uint8Array,
  layerW: number,
  layerH: number,
  outPxToPrint: Homography,
  bbox: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number },
  opacity: number,
): void {
  const s = clamp01(opacity);
  if (s <= 0) return;
  const maxX = layerW - 1;
  const maxY = layerH - 1;
  const pt = { x: 0, y: 0 };
  for (let y = bbox.y0; y < bbox.y1; y += 1) {
    pt.y = y + 0.5;
    for (let x = bbox.x0; x < bbox.x1; x += 1) {
      pt.x = x + 0.5;
      const uv = applyHomography(outPxToPrint, pt);
      if (!uv || uv.x < 0 || uv.x > 1 || uv.y < 0 || uv.y > 1) continue;
      const sx = uv.x * layerW - 0.5;
      const sy = uv.y * layerH - 0.5;
      const x0 = Math.max(0, Math.min(maxX, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(maxY, Math.floor(sy)));
      const x1 = Math.min(maxX, x0 + 1);
      const y1 = Math.min(maxY, y0 + 1);
      const i00 = (y0 * layerW + x0) * 4;
      const i10 = (y0 * layerW + x1) * 4;
      const i01 = (y1 * layerW + x0) * 4;
      const i11 = (y1 * layerW + x1) * 4;
      const a00 = layer[i00 + 3]!;
      const a10 = layer[i10 + 3]!;
      const a01 = layer[i01 + 3]!;
      const a11 = layer[i11 + 3]!;
      if ((a00 | a10 | a01 | a11) === 0) continue;

      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const alphaSum = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
      if (alphaSum <= 0.5) continue;

      // Premultiplied bilinear interpolation so transparent neighbors never bleed black fringes into repair patches!
      const p00 = w00 * a00;
      const p10 = w10 * a10;
      const p01 = w01 * a01;
      const p11 = w11 * a11;
      const r = (layer[i00]! * p00 + layer[i10]! * p10 + layer[i01]! * p01 + layer[i11]! * p11) / alphaSum;
      const g = (layer[i00 + 1]! * p00 + layer[i10 + 1]! * p10 + layer[i01 + 1]! * p01 + layer[i11 + 1]! * p11) / alphaSum;
      const b = (layer[i00 + 2]! * p00 + layer[i10 + 2]! * p10 + layer[i01 + 2]! * p01 + layer[i11 + 2]! * p11) / alphaSum;
      const a = (alphaSum / 255) * s;
      const inv = 1 - a;
      const d = (y * outW + x) * 4;
      dst[d] = clampByte(dst[d]! * inv + r * a);
      dst[d + 1] = clampByte(dst[d + 1]! * inv + g * a);
      dst[d + 2] = clampByte(dst[d + 2]! * inv + b * a);
    }
  }
}

/** Edge-safe perceptual luminance unsharp mask with threshold (matches WebGL2 `sharpen` with `edgeSafe: 1` cleanly). */
function applySoftSharpen(pixels: Uint8Array, width: number, height: number, stdDev: number, scale: number, threshold: number, opacity: number): void {
  const strength = clamp01(opacity) * scale;
  if (strength <= 0.005) return;
  const total = width * height;
  const luma = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const at = i * 4;
    luma[i] = (0.2126 * pixels[at]! + 0.7152 * pixels[at + 1]! + 0.0722 * pixels[at + 2]!) / 255;
  }
  const r = Math.max(1, Math.min(6, Math.ceil(stdDev * 2.2)));
  const k = new Float32Array(r * 2 + 1);
  let sum = 0;
  for (let i = -r; i <= r; i += 1) {
    k[i + r] = Math.exp(-(i * i) / (2 * stdDev * stdDev));
    sum += k[i + r]!;
  }
  for (let i = 0; i < k.length; i += 1) k[i] = k[i]! / sum;
  const tmp = new Float32Array(total);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let i = -r; i <= r; i += 1) acc += luma[row + Math.max(0, Math.min(width - 1, x + i))]! * k[i + r]!;
      tmp[row + x] = acc;
    }
  }
  const blur = new Float32Array(total);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let i = -r; i <= r; i += 1) acc += tmp[Math.max(0, Math.min(height - 1, y + i)) * width + x]! * k[i + r]!;
      blur[y * width + x] = acc;
    }
  }
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = row + x;
      const yVal = luma[idx]!;
      const diff = yVal - blur[idx]!;
      const absD = Math.abs(diff);
      if (absD <= threshold) continue;
      const softDiff = Math.sign(diff) * (absD - threshold);
      const nMin = Math.min(luma[idx - 1]!, luma[idx + 1]!, luma[idx - width]!, luma[idx + width]!, yVal);
      const nMax = Math.max(luma[idx - 1]!, luma[idx + 1]!, luma[idx - width]!, luma[idx + width]!, yVal);
      const targetY = clamp01(Math.max(nMin - 0.04, Math.min(nMax + 0.04, yVal + softDiff * strength)));
      const delta = (targetY - yVal) * 255;
      const at = idx * 4;
      pixels[at] = clampByte(pixels[at]! + delta);
      pixels[at + 1] = clampByte(pixels[at + 1]! + delta);
      pixels[at + 2] = clampByte(pixels[at + 2]! + delta);
    }
  }
}

/**
 * Render the restored preview image (fast — under 25 ms on a 1000 px preview!) from precomputed pixel-repair layers
 * and current switch/strength settings. Exact same order, homography, and formulas as the Keep layer stack!
 */
export function renderRestorePreview(
  analysis: RestorePhotoAnalysis,
  settings: RestoreSettings,
  cache: PreviewRepairLayers,
): Uint8Array {
  const { width, height } = cache;
  const angleOn = settings.enabled.angle && analysis.angle !== null && settings.strength.angle > 0.005;
  const effectiveAngleStrength = angleOn ? settings.strength.angle : 0;

  let out: Uint8Array;
  if (angleOn && analysis.angle) {
    if (effectiveAngleStrength >= 0.995) {
      out = new Uint8Array(cache.baseRectified);
    } else {
      out = warpPrintQuad({ width, height, data: cache.baseRaw }, analysis.angle, effectiveAngleStrength, width, height);
    }
  } else {
    out = new Uint8Array(cache.baseRaw);
  }

  // Pixel repair layers always map cleanly through the active angle homography (even when Print angle is OFF or partial!).
  if (analysis.angle) {
    const outToPrint = pixelToPrintHomography(analysis.angle, width, height, effectiveAngleStrength);
    if (outToPrint) {
      const quad = angledPrintOutputQuad(analysis.angle, width, height, effectiveAngleStrength);
      const x0 = Math.max(0, Math.floor(Math.min(quad[0].x, quad[1].x, quad[2].x, quad[3].x) * width));
      const y0 = Math.max(0, Math.floor(Math.min(quad[0].y, quad[1].y, quad[2].y, quad[3].y) * height));
      const x1 = Math.min(width, Math.ceil(Math.max(quad[0].x, quad[1].x, quad[2].x, quad[3].x) * width));
      const y1 = Math.min(height, Math.ceil(Math.max(quad[0].y, quad[1].y, quad[2].y, quad[3].y) * height));
      const bbox = { x0, y0, x1, y1 };
      if (settings.enabled.dust && cache.dustLayer && settings.strength.dust > 0) {
        blendWarpedSparseOver(out, width, height, cache.dustLayer, cache.printWidth, cache.printHeight, outToPrint, bbox, settings.strength.dust);
      }
      if (settings.enabled.scratches && cache.scratchesLayer && settings.strength.scratches > 0) {
        blendWarpedSparseOver(out, width, height, cache.scratchesLayer, cache.printWidth, cache.printHeight, outToPrint, bbox, settings.strength.scratches);
      }
      if (settings.enabled.stains && cache.stainsLayer && settings.strength.stains > 0) {
        blendWarpedSparseOver(out, width, height, cache.stainsLayer, cache.printWidth, cache.printHeight, outToPrint, bbox, settings.strength.stains);
      }
    }
  } else {
    if (settings.enabled.dust && cache.dustLayer && settings.strength.dust > 0) {
      blendSparseOver(out, cache.dustLayer, settings.strength.dust);
    }
    if (settings.enabled.scratches && cache.scratchesLayer && settings.strength.scratches > 0) {
      blendSparseOver(out, cache.scratchesLayer, settings.strength.scratches);
    }
    if (settings.enabled.stains && cache.stainsLayer && settings.strength.stains > 0) {
      blendSparseOver(out, cache.stainsLayer, settings.strength.stains);
    }
  }

  // Per-pixel non-destructive tonal & color adjustment passes (exact match to WebGL2 shaders in sRGB!)
  const yOn = settings.enabled.yellowing && analysis.yellowing !== null && settings.strength.yellowing > 0;
  const fOn = !analysis.isMonochrome && settings.enabled.faded && analysis.faded !== null && settings.strength.faded > 0;
  const cOn = settings.enabled.contrast && analysis.contrast !== null && settings.strength.contrast > 0;
  const tOn = analysis.isMonochrome && settings.toningEnabled && settings.toningStrength > 0;

  if (yOn || fOn || cOn || tOn) {
    const yStr = yOn ? clamp01(settings.strength.yellowing) : 0;
    const fStr = fOn ? clamp01(settings.strength.faded) : 0;
    const cStr = cOn ? clamp01(settings.strength.contrast) : 0;
    const tStr = tOn ? clamp01(settings.toningStrength) : 0;
    const yParams = analysis.yellowing;
    const fParams = analysis.faded;
    const cParams = analysis.contrast;

    for (let i = 0; i < out.length; i += 4) {
      let r = out[i]! / 255;
      let g = out[i + 1]! / 255;
      let b = out[i + 2]! / 255;

      // 1. Yellowing (matches `channel-mixer`)
      if (yOn && yParams) {
        if (yParams.monochrome) {
          const gray = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b);
          r = r + (gray - r) * yStr;
          g = g + (gray - g) * yStr;
          b = b + (gray - b) * yStr;
        } else {
          const [rr, gg, bb] = yParams.gains;
          const nr = clamp01(r * rr);
          const ng = clamp01(g * gg);
          const nb = clamp01(b * bb);
          r = r + (nr - r) * yStr;
          g = g + (ng - g) * yStr;
          b = b + (nb - b) * yStr;
        }
      }

      // 2. Faded or shifted colors (matches `levels` per-channel + `vibrance`)
      if (fOn && fParams) {
        const lr = applyLevelsChannel(r, fParams.red[0], fParams.red[1], fParams.red[2]);
        const lg = applyLevelsChannel(g, fParams.green[0], fParams.green[1], fParams.green[2]);
        const lb = applyLevelsChannel(b, fParams.blue[0], fParams.blue[1], fParams.blue[2]);
        const luma = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
        const sat = Math.max(lr, lg, lb) - Math.min(lr, lg, lb);
        const amt = 1 + fParams.vibrance * (1 - clamp01(sat));
        const vr = clamp01(luma + (lr - luma) * amt);
        const vg = clamp01(luma + (lg - luma) * amt);
        const vb = clamp01(luma + (lb - luma) * amt);
        r = r + (vr - r) * fStr;
        g = g + (vg - g) * fStr;
        b = b + (vb - b) * fStr;
      }

      // 3. Low contrast (matches `levels` value channel)
      if (cOn && cParams) {
        const cr = applyLevelsChannel(r, cParams.lowInput, cParams.highInput, cParams.gamma);
        const cg = applyLevelsChannel(g, cParams.lowInput, cParams.highInput, cParams.gamma);
        const cb = applyLevelsChannel(b, cParams.lowInput, cParams.highInput, cParams.gamma);
        r = r + (cr - r) * cStr;
        g = g + (cg - g) * cStr;
        b = b + (cb - b) * cStr;
      }

      // 4. Optional B&W warm toning (off by default, matches `sepia` shader)
      if (tOn) {
        const sr = clamp01(0.393 * r + 0.769 * g + 0.189 * b);
        const sg = clamp01(0.349 * r + 0.686 * g + 0.168 * b);
        const sb = clamp01(0.272 * r + 0.534 * g + 0.131 * b);
        const amt = 0.48 * tStr;
        r = r + (sr - r) * amt;
        g = g + (sg - g) * amt;
        b = b + (sb - b) * amt;
      }

      out[i] = clampByte(r * 255);
      out[i + 1] = clampByte(g * 255);
      out[i + 2] = clampByte(b * 255);
    }
  }

  // 5. Soft picture sharpening (scaled stdDev for preview resolution)
  if (settings.enabled.soft && analysis.soft && settings.strength.soft > 0) {
    const scaleRadius = Math.max(0.6, analysis.soft.stdDev * (Math.max(width, height) / 1600));
    applySoftSharpen(out, width, height, scaleRadius, analysis.soft.scale, analysis.soft.threshold, settings.strength.soft);
  }

  return out;
}

/** Build the non-destructive AdjustmentNode list for a single tonal/color/detail repair layer. */
export function buildAdjustmentNodesForFault(
  fault: 'yellowing' | 'faded' | 'contrast' | 'soft' | 'toning',
  analysis: RestorePhotoAnalysis,
  documentLongEdge: number,
): AdjustmentNode[] {
  if (fault === 'yellowing' && analysis.yellowing) {
    const node = createNewAdjustmentNode('channel-mixer');
    if (analysis.yellowing.monochrome) {
      node.params.monochrome = true;
      node.params.rr = 0.2126;
      node.params.rg = 0.7152;
      node.params.rb = 0.0722;
    } else {
      const [rr, gg, bb] = analysis.yellowing.gains;
      node.params.rr = rr;
      node.params.gg = gg;
      node.params.bb = bb;
    }
    return [node];
  }

  if (fault === 'faded' && analysis.faded && !analysis.isMonochrome) {
    const levelsNode = createNewAdjustmentNode('levels');
    const map: LevelsMap = defaultLevelsMap();
    map.red = { ...defaultLevelsChannel(), lowInput: analysis.faded.red[0], highInput: analysis.faded.red[1], gamma: analysis.faded.red[2] };
    map.green = { ...defaultLevelsChannel(), lowInput: analysis.faded.green[0], highInput: analysis.faded.green[1], gamma: analysis.faded.green[2] };
    map.blue = { ...defaultLevelsChannel(), lowInput: analysis.faded.blue[0], highInput: analysis.faded.blue[1], gamma: analysis.faded.blue[2] };
    levelsNode.params.levels = map;
    const nodes: AdjustmentNode[] = [levelsNode];
    if (analysis.faded.vibrance > 0.01) {
      const vibNode = createNewAdjustmentNode('vibrance');
      vibNode.params.vibrance = analysis.faded.vibrance;
      vibNode.params.saturation = 0;
      nodes.push(vibNode);
    }
    return nodes;
  }

  if (fault === 'contrast' && analysis.contrast) {
    const levelsNode = createNewAdjustmentNode('levels');
    const map: LevelsMap = defaultLevelsMap();
    map.value = {
      ...defaultLevelsChannel(),
      lowInput: analysis.contrast.lowInput,
      highInput: analysis.contrast.highInput,
      gamma: analysis.contrast.gamma,
    };
    levelsNode.params.levels = map;
    return [levelsNode];
  }

  if (fault === 'soft' && analysis.soft) {
    const sharpenNode = createNewAdjustmentNode('sharpen');
    const scaledStdDev = Math.max(0.5, Math.min(3.5, analysis.soft.stdDev * Math.max(1, documentLongEdge / 1600)));
    sharpenNode.params.stdDev = Math.round(scaledStdDev * 100) / 100;
    sharpenNode.params.scale = analysis.soft.scale;
    sharpenNode.params.threshold = analysis.soft.threshold;
    return [sharpenNode];
  }

  if (fault === 'toning' && analysis.isMonochrome) {
    const sepiaNode = createNewAdjustmentNode('sepia');
    sepiaNode.params.amount = 0.48;
    return [sepiaNode];
  }

  return [];
}

/**
 * Crop a sparse RGBA repair layer `(fullW × fullH)` to its tight non-transparent bounding box.
 * Returns null if the buffer is completely transparent (nothing to add).
 */
export function cropSparseLayer(
  pixels: Uint8Array,
  fullW: number,
  fullH: number,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly pixels: Uint8Array } | null {
  let minX = fullW;
  let minY = fullH;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < fullH; y += 1) {
    const row = y * fullW;
    for (let x = 0; x < fullW; x += 1) {
      if (pixels[(row + x) * 4 + 3]! === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  if (minX === 0 && minY === 0 && width === fullW && height === fullH) {
    return { x: 0, y: 0, width, height, pixels };
  }
  const cropped = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const from = ((minY + y) * fullW + minX) * 4;
    cropped.set(pixels.subarray(from, from + width * 4), y * width * 4);
  }
  return { x: minX, y: minY, width, height, pixels: cropped };
}

export interface FullResPixelLayerSpec {
  readonly id: 'angle' | 'dust' | 'scratches' | 'stains';
  /** Top-left source-pixel offset inside the target layer (0, 0 for uncropped layers). */
  readonly x?: number;
  readonly y?: number;
  readonly pixels: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface RestoreKeepPlan {
  readonly after: Document;
  readonly groupId: string;
  readonly rasterLayers: readonly { readonly id: 'angle' | 'dust' | 'scratches' | 'stains'; readonly layer: Layer; readonly pixels: Uint8Array; readonly width: number; readonly height: number }[];
}

function uniqueLayerName(document: Document, base: string): string {
  const taken = new Set(document.layers.map((l) => l.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i += 1) {
    const next = `${base} ${String(i)}`;
    if (!taken.has(next)) return next;
  }
}

export function enabledRestoreFaults(analysis: RestorePhotoAnalysis, settings: RestoreSettings): RestoreFaultId[] {
  return analysis.faults
    .map((f) => f.id)
    .filter((id) => settings.enabled[id] && settings.strength[id] > 0.005);
}

/**
 * Construct the exact next Document for Keep:
 * - Original photo layer stays completely untouched underneath.
 * - One `"Restore Old Photo"` pass-through group is inserted above `targetLayer` (and above any clipping run
 *   attached to `targetLayer`, so clipped overlays stay clipped to the photo).
 * - Each enabled repair is its own named layer inside the group (pixel repairs at bottom, adjustment layers above).
 */
export function buildRestoreKeepPlan(
  before: Document,
  targetLayer: Layer,
  analysis: RestorePhotoAnalysis,
  settings: RestoreSettings,
  pixelLayers: readonly FullResPixelLayerSpec[],
): RestoreKeepPlan | null {
  const active = enabledRestoreFaults(analysis, settings);
  const hasToning = analysis.isMonochrome && settings.toningEnabled && settings.toningStrength > 0.005;
  if (active.length === 0 && !hasToning) return null;

  const groupId = createId('group');
  const group = createGroupLayer({
    id: groupId,
    name: uniqueLayerName(before, RESTORE_LAYER_NAMES.group),
    width: before.width,
    height: before.height,
    blendMode: 'pass-through',
    parentId: targetLayer.parentId,
    collapsed: false,
  });

  const children: Layer[] = [];
  const rasterLayers: { readonly id: 'angle' | 'dust' | 'scratches' | 'stains'; readonly layer: Layer; readonly pixels: Uint8Array; readonly width: number; readonly height: number }[] = [];
  const byId = new Map(pixelLayers.map((entry) => [entry.id, entry]));
  const srcW = Math.max(1, targetLayer.sourceSize?.w ?? targetLayer.size.w);
  const srcH = Math.max(1, targetLayer.sourceSize?.h ?? targetLayer.size.h);
  const scaleX = targetLayer.size.w / srcW;
  const scaleY = targetLayer.size.h / srcH;

  // Pixel repair layers sit at the bottom of the group, directly above the untouched photo.
  const pixelOrder = ['angle', 'dust', 'scratches', 'stains'] as const;
  for (const kind of pixelOrder) {
    if (!active.includes(kind)) continue;
    const spec = byId.get(kind);
    if (!spec) continue;
    const ox = spec.x ?? 0;
    const oy = spec.y ?? 0;
    const cropped = ox !== 0 || oy !== 0 || spec.width !== srcW || spec.height !== srcH;
    const layer = createRasterLayer({
      name: RESTORE_LAYER_NAMES[kind],
      width: cropped ? spec.width * scaleX : targetLayer.size.w,
      height: cropped ? spec.height * scaleY : targetLayer.size.h,
      sourceSize: { w: spec.width, h: spec.height },
      offset: cropped
        ? { x: targetLayer.offset.x + ox * scaleX, y: targetLayer.offset.y + oy * scaleY }
        : { ...targetLayer.offset },
      rotation: targetLayer.rotation,
      opacity: kind === 'angle' ? 1 : clamp01(settings.strength[kind]),
      parentId: groupId,
    });
    if (!cropped && targetLayer.quad) {
      layer.quad = { corners: targetLayer.quad.corners.map((p) => ({ ...p })) as unknown as NonNullable<Layer['quad']>['corners'] };
    }
    children.push(layer);
    rasterLayers.push({ id: kind, layer, pixels: spec.pixels, width: spec.width, height: spec.height });
  }

  // Non-destructive adjustment layers sit above the pixel repairs inside the pass-through group.
  const longEdge = Math.max(before.width, before.height);
  const adjOrder = ['yellowing', 'faded', 'contrast', 'soft'] as const;
  for (const kind of adjOrder) {
    if (!active.includes(kind)) continue;
    const nodes = buildAdjustmentNodesForFault(kind, analysis, longEdge);
    if (nodes.length === 0) continue;
    children.push(createAdjustmentLayer({
      name: RESTORE_LAYER_NAMES[kind],
      width: before.width,
      height: before.height,
      effects: nodes,
      opacity: clamp01(settings.strength[kind]),
      parentId: groupId,
    }));
  }

  if (hasToning) {
    const nodes = buildAdjustmentNodesForFault('toning', analysis, longEdge);
    if (nodes.length > 0) {
      children.push(createAdjustmentLayer({
        name: RESTORE_LAYER_NAMES.toning,
        width: before.width,
        height: before.height,
        effects: nodes,
        opacity: clamp01(settings.toningStrength),
        parentId: groupId,
      }));
    }
  }

  if (children.length === 0) return null;

  // Insert the group above any clipped layers anchored to `targetLayer` so they remain clipped to the photo.
  const insertAt = insertionIndexAboveClippingRun(before.layers, targetLayer.id, targetLayer.parentId);
  const nextLayers = [...before.layers];
  nextLayers.splice(insertAt, 0, group, ...children);

  return {
    after: replaceLayers(before, nextLayers, groupId),
    groupId,
    rasterLayers,
  };
}
