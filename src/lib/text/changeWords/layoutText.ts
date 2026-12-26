import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { applyHomography, homographyFromRect, isRenderableQuad } from '@/lib/homography';
import { layerName } from '@/state/editorStateHelpers';
import { measureTextInkBounds, paintText } from '@/lib/text/text';
import { textLayerNameFromContent } from '@/lib/text/textLayerName';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import {
  createGroupLayer,
  createRasterLayer,
  createTextContent,
  type Layer,
  type LayerQuad,
  type TextContent,
} from '@/model/Layer';
import type { Point } from '@/model/types';
import { pointDist } from './strokeMask';
import type { FontMatchCandidate, PixelBox, Quad4, WordStyleReading } from './types';

export interface ReplacementTextSpec {
  readonly words: string;
  readonly font: FontMatchCandidate;
  readonly color: string;
  readonly allCaps: boolean;
  readonly quad: Quad4;
  readonly style: WordStyleReading;
  readonly blurSigmaPx: number;
  readonly grainIntensity: number;
  readonly grainSize: number;
  readonly grainMonochrome: boolean;
}

export interface PlannedReplacementText {
  readonly text: TextContent;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly pad: number;
  readonly boxWidth: number;
  readonly boxHeight: number;
  readonly offset: Point;
  readonly rotation: number;
  readonly quad?: LayerQuad;
  readonly effects: AdjustmentNode[];
}

export interface ReplacementLayerGroup {
  readonly group: Layer;
  readonly fillLayer: Layer;
  readonly textLayer: Layer;
  readonly fillPixels: Uint8Array;
}

/** True when the four corners stay rectangular (within 1.5 px), so the layer stores offset/size/rotation instead of a quad (ADR 0341). */
export function quadIsRectangular(quad: Quad4, tolerancePx = 1.5): boolean {
  const [tl, tr, br, bl] = quad;
  const topX = tr.x - tl.x, topY = tr.y - tl.y;
  const botX = br.x - bl.x, botY = br.y - bl.y;
  const leftX = bl.x - tl.x, leftY = bl.y - tl.y;
  const rightX = br.x - tr.x, rightY = br.y - tr.y;
  // Opposite edges must match in vector within tolerance.
  if (Math.hypot(topX - botX, topY - botY) > tolerancePx) return false;
  if (Math.hypot(leftX - rightX, leftY - rightY) > tolerancePx) return false;
  const topLen = Math.hypot(topX, topY);
  const leftLen = Math.hypot(leftX, leftY);
  if (topLen < 1 || leftLen < 1) return false;
  // Adjacent edges must meet at a right angle.
  const cosAngle = (topX * leftX + topY * leftY) / (topLen * leftLen);
  return Math.abs(cosAngle) * Math.min(topLen, leftLen) <= tolerancePx;
}

/** Average width, height, center and top-edge angle of a 4-corner quad. */
export function quadMetrics(quad: Quad4): { readonly width: number; readonly height: number; readonly center: Point; readonly angleRad: number } {
  const [tl, tr, br, bl] = quad;
  const width = Math.max(8, 0.5 * (pointDist(tl, tr) + pointDist(bl, br)));
  const height = Math.max(8, 0.5 * (pointDist(tl, bl) + pointDist(tr, br)));
  const center: Point = {
    x: (tl.x + tr.x + br.x + bl.x) * 0.25,
    y: (tl.y + tr.y + br.y + bl.y) * 0.25,
  };
  const angleRad = Math.atan2(tr.y - tl.y + (br.y - bl.y), tr.x - tl.x + (br.x - bl.x));
  return { width, height, center, angleRad };
}

interface FontCapMetrics {
  /** Painted height of capital 'H' divided by fontSize. */
  readonly capPerEm: number;
  /** Painted alphabetic baseline Y minus `text.y`, divided by fontSize, for `paintText`. */
  readonly baselinePerEm: number;
}

const capMetricCache = new Map<string, FontCapMetrics>();

/** Measures exact `paintText` cap height and baseline offset so the new words stand on the exact old baseline. */
function measureFontCapMetrics(fontFamily: string, fontWeight: number, italic: boolean, allCaps: boolean): FontCapMetrics {
  const key = `${fontFamily}|${fontWeight}|${italic ? 1 : 0}|${allCaps ? 1 : 0}`;
  const cached = capMetricCache.get(key);
  if (cached) return cached;

  const fallback: FontCapMetrics = { capPerEm: 0.72, baselinePerEm: 0.92 };
  if (typeof document === 'undefined') {
    capMetricCache.set(key, fallback);
    return fallback;
  }

  const refSize = 100;
  const sample: TextContent = {
    ...createTextContent(300, 200),
    content: 'H',
    fontFamily,
    fontSize: refSize,
    color: '#000000',
    align: 'left',
    bold: fontWeight >= 600,
    fontWeight,
    italic,
    caps: allCaps ? 'all' : 'none',
    letterSpacing: 0,
    lineHeight: 1.2,
    x: 20,
    y: 30,
    overflow: 'visible',
  };
  const ink = measureTextInkBounds(sample, 0);
  if (!ink || ink.bottom <= ink.top) {
    capMetricCache.set(key, fallback);
    return fallback;
  }
  const metrics: FontCapMetrics = {
    capPerEm: Math.max(0.45, Math.min(0.95, (ink.bottom - ink.top) / refSize)),
    baselinePerEm: Math.max(0.5, Math.min(1.4, (ink.bottom - sample.y) / refSize)),
  };
  capMetricCache.set(key, metrics);
  return metrics;
}

/** Deterministic seed from box position and words so grain matches cleanly without flickering between frames. */
function grainSeedFor(words: string, center: Point): number {
  let h = 2166136261;
  for (let i = 0; i < words.length; i += 1) h = Math.imul(h ^ words.charCodeAt(i), 16777619);
  h = Math.imul(h ^ Math.round(center.x), 16777619);
  h = Math.imul(h ^ Math.round(center.y), 16777619);
  return ((h >>> 0) % 997) + 1;
}

/**
 * Plans the replacement `TextContent`, layer bounds, optional 4-corner perspective `quad`, and
 * non-destructive `gaussian-blur` / `film-grain` effects.
 * Guarantees that longer words narrow or shrink to stay inside the box and stand on the measured baseline.
 */
export function planReplacementText(spec: ReplacementTextSpec): PlannedReplacementText {
  const { words, font, color, allCaps, quad, style, blurSigmaPx, grainIntensity, grainSize, grainMonochrome } = spec;
  const { width: boxWidth, height: boxHeight, center, angleRad } = quadMetrics(quad);
  const effectiveWords = words.length > 0 ? words : ' ';
  const metrics = measureFontCapMetrics(font.value, font.fontWeight, font.italic, allCaps);

  // Target cap height matches the old letters, scaling gently if the user pulls the box taller/shorter.
  const initialHeight = quadMetrics(style.tightQuad).height;
  const heightScale = initialHeight > 4 ? Math.max(0.4, Math.min(3.5, boxHeight / initialHeight)) : 1;
  const targetCapPx = Math.min(boxHeight * 0.84, Math.max(8, style.capHeightPx * heightScale));
  const targetFontSize = Math.max(8, Math.min(800, Math.round(targetCapPx / metrics.capPerEm)));

  // Pad the source texture so Gaussian blur never clips at the layer border.
  // Subtracting a tiny epsilon prevents +/-1 px rounding jitter when the box is translated without resizing.
  const pad = blurSigmaPx >= 0.35 ? Math.ceil(blurSigmaPx * 3) + 4 : 4;
  const sourceWidth = Math.max(8, Math.ceil(boxWidth - 1e-4) + pad * 2);
  const sourceHeight = Math.max(8, Math.ceil(boxHeight - 1e-4) + pad * 2);
  const maxInkWidth = Math.max(8, boxWidth * 0.96);
  const maxInkHeight = Math.max(8, boxHeight * 0.94);

  const buildCandidate = (fontSize: number, letterSpacing: number, fontStretch: number): TextContent => {
    const baselineY = pad + style.baselineFraction * boxHeight;
    const textY = baselineY - metrics.baselinePerEm * fontSize;
    return {
      ...createTextContent(sourceWidth, sourceHeight),
      content: effectiveWords,
      fontFamily: font.value,
      fontSize,
      color,
      align: 'center',
      bold: font.fontWeight >= 600,
      fontWeight: font.fontWeight,
      fontStretch,
      italic: font.italic,
      caps: allCaps ? 'all' : 'none',
      letterSpacing,
      lineHeight: 1.15,
      x: pad + boxWidth * 0.5,
      y: textY,
      overflow: 'visible',
    };
  };

  let chosenSize = targetFontSize;
  let chosenTracking = 0;
  let chosenStretch = font.fontStretch;
  let candidate = buildCandidate(chosenSize, chosenTracking, chosenStretch);
  let ink = measureTextInkBounds(candidate, 0);

  // Fit longer words cleanly inside the box: tighten tracking slightly first, then scale fontSize.
  if (ink && ink.right > ink.left && (ink.right - ink.left > maxInkWidth || ink.bottom - ink.top > maxInkHeight)) {
    const tightTracking = -Math.round(chosenSize * 0.024 * 10) / 10;
    const tighterStretch = Math.max(75, Math.min(chosenStretch, 90));
    const tightened = buildCandidate(chosenSize, tightTracking, tighterStretch);
    const tightenedInk = measureTextInkBounds(tightened, 0);
    if (tightenedInk && tightenedInk.right - tightenedInk.left <= maxInkWidth && tightenedInk.bottom - tightenedInk.top <= maxInkHeight) {
      chosenTracking = tightTracking;
      chosenStretch = tighterStretch;
      candidate = tightened;
      ink = tightenedInk;
    } else {
      // Binary search fontSize for an exact fit without ever overflowing the box.
      let lo = 8;
      let hi = chosenSize;
      let best = lo;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const probe = buildCandidate(mid, tightTracking, tighterStretch);
        const probeInk = measureTextInkBounds(probe, 0);
        const fits = !probeInk
          || (probeInk.right - probeInk.left <= maxInkWidth && probeInk.bottom - probeInk.top <= maxInkHeight);
        if (fits) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      chosenSize = best;
      chosenTracking = tightTracking;
      chosenStretch = tighterStretch;
      candidate = buildCandidate(chosenSize, chosenTracking, chosenStretch);
      ink = measureTextInkBounds(candidate, 0);
    }
  }

  // Keep painted ink vertically inside [pad, pad + boxHeight] if large descenders/ascenders protrude.
  if (ink && ink.bottom > ink.top) {
    let dy = 0;
    if (ink.top < pad) dy = pad - ink.top;
    else if (ink.bottom > pad + boxHeight) dy = pad + boxHeight - ink.bottom;
    let dx = 0;
    const inkCenterX = (ink.left + ink.right) * 0.5;
    const boxCenterX = pad + boxWidth * 0.5;
    if (Math.abs(inkCenterX - boxCenterX) > 1) dx = boxCenterX - inkCenterX;
    if (dx !== 0 || dy !== 0) {
      candidate = { ...candidate, x: candidate.x + dx, y: candidate.y + dy };
    }
  }

  const effects: AdjustmentNode[] = [];
  if (blurSigmaPx >= 0.35) {
    const blur = createNewAdjustmentNode('gaussian-blur');
    blur.params = { ...blur.params, stdDevX: blurSigmaPx, stdDevY: blurSigmaPx };
    effects.push(blur);
  }
  if (grainIntensity >= 0.015) {
    const grain = createNewAdjustmentNode('film-grain');
    grain.params = {
      ...grain.params,
      intensity: grainIntensity,
      size: grainSize,
      monochrome: grainMonochrome,
      // Anchor the seed to the original detected baseline so moving the box never re-renders grain.
      seed: grainSeedFor(effectiveWords, style.baselineCenter),
    };
    effects.push(grain);
  }

  const rectangular = quadIsRectangular(quad);
  let layerQuad: LayerQuad | undefined;
  let finalPad = pad;
  let finalSourceW = sourceWidth;
  let finalSourceH = sourceHeight;
  if (!rectangular) {
    const H = homographyFromRect(boxWidth, boxHeight, quad);
    if (H) {
      const paddedCorners = [
        applyHomography(H, { x: -pad, y: -pad }),
        applyHomography(H, { x: boxWidth + pad, y: -pad }),
        applyHomography(H, { x: boxWidth + pad, y: boxHeight + pad }),
        applyHomography(H, { x: -pad, y: boxHeight + pad }),
      ];
      if (paddedCorners.every((c): c is Point => c !== null) && isRenderableQuad(paddedCorners)) {
        layerQuad = { corners: paddedCorners as [Point, Point, Point, Point] };
      } else {
        // Extreme perspective near the horizon: fall back to the exact unpadded quad.
        finalPad = 0;
        finalSourceW = Math.max(8, Math.ceil(boxWidth));
        finalSourceH = Math.max(8, Math.ceil(boxHeight));
        candidate = { ...candidate, x: candidate.x - pad, y: candidate.y - pad };
        layerQuad = { corners: [quad[0], quad[1], quad[2], quad[3]] };
      }
    }
  }

  const offset: Point = {
    x: center.x - finalSourceW * 0.5,
    y: center.y - finalSourceH * 0.5,
  };

  return {
    text: candidate,
    sourceWidth: finalSourceW,
    sourceHeight: finalSourceH,
    pad: finalPad,
    boxWidth,
    boxHeight,
    offset,
    rotation: rectangular ? angleRad : 0,
    ...(layerQuad ? { quad: layerQuad } : {}),
    effects,
  };
}

/**
 * Builds the final committed group containing:
 *  1. `fillLayer`: compact patch raster layer containing ONLY the filled old letter strokes (transparent elsewhere).
 *  2. `textLayer`: ordinary editable text layer with matched typography, blur/grain effects, and optional 4-corner quad.
 */
export function buildReplacementLayerGroup(
  document: Document,
  plan: PlannedReplacementText,
  fillPatch: { readonly rect: PixelBox; readonly rgba: Uint8Array },
): ReplacementLayerGroup {
  const groupBaseName = textLayerNameFromContent(plan.text.content);
  const group = createGroupLayer({
    name: layerName(document, groupBaseName === 'Text' ? 'Changed words' : groupBaseName),
    width: document.width,
    height: document.height,
  });

  const fillLayer: Layer = {
    ...createRasterLayer({
      name: 'Removed words',
      width: fillPatch.rect.w,
      height: fillPatch.rect.h,
      offset: { x: fillPatch.rect.x, y: fillPatch.rect.y },
      parentId: group.id,
    }),
    size: { w: fillPatch.rect.w, h: fillPatch.rect.h },
    sourceSize: { w: fillPatch.rect.w, h: fillPatch.rect.h },
  };

  const textLayer: Layer = {
    ...createRasterLayer({
      name: textLayerNameFromContent(plan.text.content),
      width: plan.sourceWidth,
      height: plan.sourceHeight,
      offset: plan.offset,
      rotation: plan.rotation,
      parentId: group.id,
    }),
    size: { w: plan.sourceWidth, h: plan.sourceHeight },
    sourceSize: { w: plan.sourceWidth, h: plan.sourceHeight },
    text: plan.text,
    effects: plan.effects,
    ...(plan.quad ? { quad: plan.quad } : {}),
  };

  return { group, fillLayer, textLayer, fillPixels: fillPatch.rgba };
}

const MAX_OPTICS_PREVIEW_PIXELS = 180_000;
const MAX_PLAIN_PREVIEW_PIXELS = 480_000;
const MAX_PREVIEW_DIM = 1400;

let blurPremulScratch = new Float32Array(0);
let blurTmpScratch = new Float32Array(0);

function ensureBlurScratch(length: number): void {
  if (blurPremulScratch.length < length) {
    blurPremulScratch = new Float32Array(length);
    blurTmpScratch = new Float32Array(length);
  }
}

/** Computes a bounded preview backing-store scale so 24 MP headlines stay interactive at 60 fps. */
export function previewScaleForPlan(
  sourceWidth: number,
  sourceHeight: number,
  hasOptics: boolean,
  desiredScale = 1,
): number {
  const w = Math.max(1, sourceWidth);
  const h = Math.max(1, sourceHeight);
  const maxPixels = hasOptics ? MAX_OPTICS_PREVIEW_PIXELS : MAX_PLAIN_PREVIEW_PIXELS;
  const areaScale = w * h > maxPixels ? Math.sqrt(maxPixels / (w * h)) : 1;
  const dimScale = Math.max(w, h) > MAX_PREVIEW_DIM ? MAX_PREVIEW_DIM / Math.max(w, h) : 1;
  const clampedDesired = Math.max(0.12, Math.min(1, desiredScale));
  return Math.max(0.08, Math.min(1, clampedDesired, areaScale, dimScale));
}

/** Separable premultiplied Gaussian blur matching `gaussianFragmentShader` over the tight ink bbox. */
function applyPreviewGaussianBlur(rgba: Uint8ClampedArray, w: number, h: number, sigma: number): void {
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      if (rgba[(row + x) * 4 + 3]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return;

  const half = Math.max(1, Math.min(18, Math.ceil(sigma * 3)));
  const rx0 = Math.max(0, minX - half);
  const ry0 = Math.max(0, minY - half);
  const rx1 = Math.min(w - 1, maxX + half);
  const ry1 = Math.min(h - 1, maxY + half);
  const rw = rx1 - rx0 + 1;
  const rh = ry1 - ry0 + 1;

  const kernel = new Float32Array(half * 2 + 1);
  let sum = 0;
  const inv2s2 = 1 / (2 * sigma * sigma);
  for (let i = -half; i <= half; i += 1) {
    const v = Math.exp(-(i * i) * inv2s2);
    kernel[i + half] = v;
    sum += v;
  }
  for (let i = 0; i < kernel.length; i += 1) kernel[i] = kernel[i]! / sum;

  ensureBlurScratch(rw * rh * 4);
  const premul = blurPremulScratch;
  const tmp = blurTmpScratch;

  for (let y = 0; y < rh; y += 1) {
    const srcRow = (ry0 + y) * w + rx0;
    const dstRow = y * rw;
    for (let x = 0; x < rw; x += 1) {
      const sp = (srcRow + x) * 4;
      const dp = (dstRow + x) * 4;
      const a = rgba[sp + 3]! / 255;
      premul[dp] = (rgba[sp]! / 255) * a;
      premul[dp + 1] = (rgba[sp + 1]! / 255) * a;
      premul[dp + 2] = (rgba[sp + 2]! / 255) * a;
      premul[dp + 3] = a;
    }
  }
  for (let y = 0; y < rh; y += 1) {
    const row = y * rw;
    for (let x = 0; x < rw; x += 1) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = -half; k <= half; k += 1) {
        const sx = Math.max(0, Math.min(rw - 1, x + k));
        const kw = kernel[k + half]!;
        const sp = (row + sx) * 4;
        r += premul[sp]! * kw;
        g += premul[sp + 1]! * kw;
        b += premul[sp + 2]! * kw;
        a += premul[sp + 3]! * kw;
      }
      const dp = (row + x) * 4;
      tmp[dp] = r; tmp[dp + 1] = g; tmp[dp + 2] = b; tmp[dp + 3] = a;
    }
  }
  for (let y = 0; y < rh; y += 1) {
    const outRow = (ry0 + y) * w + rx0;
    for (let x = 0; x < rw; x += 1) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = -half; k <= half; k += 1) {
        const sy = Math.max(0, Math.min(rh - 1, y + k));
        const kw = kernel[k + half]!;
        const sp = (sy * rw + x) * 4;
        r += tmp[sp]! * kw;
        g += tmp[sp + 1]! * kw;
        b += tmp[sp + 2]! * kw;
        a += tmp[sp + 3]! * kw;
      }
      const dp = (outRow + x) * 4;
      if (a > 1e-5) {
        rgba[dp] = Math.max(0, Math.min(255, Math.round((r / a) * 255)));
        rgba[dp + 1] = Math.max(0, Math.min(255, Math.round((g / a) * 255)));
        rgba[dp + 2] = Math.max(0, Math.min(255, Math.round((b / a) * 255)));
        rgba[dp + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
      } else {
        rgba[dp] = 0; rgba[dp + 1] = 0; rgba[dp + 2] = 0; rgba[dp + 3] = 0;
      }
    }
  }
}

/** Deterministic film-grain preview matching `filmGrainFragmentShader` on alpha > 0 pixels. */
function applyPreviewFilmGrain(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  intensity: number,
  size: number,
  monochrome: boolean,
  seed: number,
): void {
  const cellSize = Math.max(0.5, size);
  const hash = (cx: number, cy: number): number => {
    let x = ((cx * 0.1031 + seed * 0.017) % 1 + 1) % 1;
    let y = ((cy * 0.1031 + seed * 0.017) % 1 + 1) % 1;
    let z = x;
    const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
    x += d; y += d; z += d;
    return (((x + y) * z) % 1 + 1) % 1;
  };
  for (let y = 0; y < h; y += 1) {
    const cy = Math.floor(y / cellSize);
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      if (rgba[p + 3]! === 0) continue;
      const cx = Math.floor(x / cellSize);
      const r = rgba[p]! / 255;
      const g = rgba[p + 1]! / 255;
      const b = rgba[p + 2]! / 255;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const weight = intensity * (1 - Math.abs(luma * 2 - 1) * 0.5);
      const g0 = hash(cx, cy);
      const gr = g0;
      const gg = monochrome ? g0 : hash(cx + 37, cy + 17);
      const gb = monochrome ? g0 : hash(cx + 59, cy + 83);
      rgba[p] = Math.max(0, Math.min(255, Math.round((r + (gr - 0.5) * weight) * 255)));
      rgba[p + 1] = Math.max(0, Math.min(255, Math.round((g + (gg - 0.5) * weight) * 255)));
      rgba[p + 2] = Math.max(0, Math.min(255, Math.round((b + (gb - 0.5) * weight) * 255)));
    }
  }
}

/**
 * Renders the planned replacement text (including matched blur and film grain) onto `canvas`
 * for the live on-photo preview before Keep. Caps backing-store pixels to display/interactive
 * resolution while Keep still commits the full-resolution vector text layer and GPU effects.
 */
export function renderReplacementPreviewCanvas(
  canvas: HTMLCanvasElement,
  plan: PlannedReplacementText,
  optics: { readonly blurSigmaPx: number; readonly grainIntensity: number; readonly grainSize: number; readonly grainMonochrome: boolean },
  desiredScale = 1,
): void {
  const w = Math.max(1, plan.sourceWidth);
  const h = Math.max(1, plan.sourceHeight);
  const hasBlur = optics.blurSigmaPx >= 0.35;
  const hasGrain = optics.grainIntensity >= 0.015;
  const scale = previewScaleForPlan(w, h, hasBlur || hasGrain, desiredScale);
  const bw = Math.max(1, Math.round(w * scale));
  const bh = Math.max(1, Math.round(h * scale));
  if (canvas.width !== bw) canvas.width = bw;
  if (canvas.height !== bh) canvas.height = bh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, bw, bh);
  if (plan.text.content.trim().length === 0) return;
  ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
  paintText(ctx, plan.text);
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  const scaledSigma = hasBlur ? optics.blurSigmaPx * scale : 0;
  if (scaledSigma >= 0.25 || hasGrain) {
    const img = ctx.getImageData(0, 0, bw, bh);
    if (scaledSigma >= 0.25) applyPreviewGaussianBlur(img.data, bw, bh, scaledSigma);
    if (hasGrain) {
      const seed = Number(plan.effects.find((fx) => fx.type === 'film-grain')?.params.seed ?? 17);
      const scaledGrainSize = Math.max(0.5, optics.grainSize * scale);
      applyPreviewFilmGrain(img.data, bw, bh, optics.grainIntensity, scaledGrainSize, optics.grainMonochrome, seed);
    }
    ctx.putImageData(img, 0, 0);
  }
}
