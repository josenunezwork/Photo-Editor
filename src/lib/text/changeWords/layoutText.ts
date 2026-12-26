import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { hexToRgba, linearToSrgbChannel, rgbaToHex, srgbToLinearChannel } from '@/lib/color/color';
import { applyHomography, homographyFromRect, isRenderableQuad } from '@/lib/homography';
import { layerName } from '@/state/editorStateHelpers';
import { MAX_TEXT_FONT_SIZE, MAX_TEXT_LETTER_SPACING, MIN_TEXT_FONT_SIZE, MIN_TEXT_LETTER_SPACING } from '@/state/textStateHelpers';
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
}

export interface PlannedReplacementText {
  readonly text: TextContent;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  /** How far the letters are blurred, 0 for not at all. */
  readonly blurSigmaPx: number;
  readonly opacity: number;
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

const baselineCache = new Map<string, number>();

/** How far below `text.y` `paintText` sets the baseline, in parts of the font size, so the new words stand on the old line. */
function measureBaselinePerEm(fontFamily: string, fontWeight: number, italic: boolean, allCaps: boolean): number {
  const key = `${fontFamily}|${fontWeight}|${italic ? 1 : 0}|${allCaps ? 1 : 0}`;
  const cached = baselineCache.get(key);
  if (cached) return cached;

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
  const baseline = ink && ink.bottom > ink.top ? Math.max(0.5, Math.min(1.4, (ink.bottom - sample.y) / refSize)) : 0.92;
  baselineCache.set(key, baseline);
  return baseline;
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
 * Ink as see-through as the old one, that looks like `color` on the ground: the wood, the weave and the light on it go on under
 * the letters. Only ink that takes light away does that, and at most as much as leaves a color for the ink itself.
 */
function seeThroughInk(color: string, { groundHex, inkThrough }: Pick<WordStyleReading, 'groundHex' | 'inkThrough'>): { readonly color: string; readonly opacity: number } {
  const seen = hexToRgba(color);
  const under = hexToRgba(groundHex);
  const channels = (['r', 'g', 'b'] as const).map((key) => ({ ink: srgbToLinearChannel(seen[key]), ground: srgbToLinearChannel(under[key]) }));
  const most = Math.min(...channels.map(({ ink, ground }) => (ink < ground ? ink / ground : 0)));
  const through = Math.floor(Math.min(inkThrough, most) * 100) / 100;
  if (through === 0) return { color, opacity: 1 };
  const [r, g, b] = channels.map(({ ink, ground }) => linearToSrgbChannel((ink - ground * through) / (1 - through))) as [number, number, number];
  return { color: rgbaToHex({ r, g, b, a: 1 }), opacity: Math.round((1 - through) * 100) / 100 };
}

/** A layer that is turned or pulled out of square is mixed from neighbouring pixels, which softens it by this much (squared). */
const MIXED_SOFTNESS = 1 / 6;

/**
 * Plans the new words as a text layer: on the old baseline, as large, as wide apart, as soft and as grainy as the old ones.
 * Longer words stand closer or get smaller, so they never run over the ends of the box.
 */
export function planReplacementText({ words, font, color, allCaps, quad, style }: ReplacementTextSpec): PlannedReplacementText {
  const { width: boxWidth, height: boxHeight, center, angleRad } = quadMetrics(quad);
  const effectiveWords = words.length > 0 ? words : ' ';
  const baselinePerEm = measureBaselinePerEm(font.value, font.fontWeight, font.italic, allCaps);

  // As large as the old letters; pulling the box taller or shorter takes them along.
  const heightScale = boxHeight / quadMetrics(style.tightQuad).height;
  const targetFontSize = Math.max(MIN_TEXT_FONT_SIZE, Math.min(MAX_TEXT_FONT_SIZE, Math.round(font.sizePx * heightScale * 10) / 10));
  const maxInkWidth = Math.max(8, boxWidth * 0.96);
  const inked = seeThroughInk(color, style);

  // Laid out with the middle of the box at 0 and the baseline at 0; where that is in the layer follows below.
  const buildCandidate = (fontSize: number, tracking: number): TextContent => ({
    ...createTextContent(boxWidth, boxHeight),
    content: effectiveWords,
    fontFamily: font.value,
    fontSize,
    color: inked.color,
    align: 'center',
    bold: font.fontWeight >= 600,
    fontWeight: font.fontWeight,
    italic: font.italic,
    caps: allCaps ? 'all' : 'none',
    letterSpacing: Math.max(MIN_TEXT_LETTER_SPACING, Math.min(MAX_TEXT_LETTER_SPACING, Math.round(tracking * fontSize * 10) / 10)),
    lineHeight: 1.15,
    x: 0,
    y: -baselinePerEm * fontSize,
    overflow: 'visible',
  });

  let candidate = buildCandidate(targetFontSize, font.tracking);
  let ink = measureTextInkBounds(candidate, 0);
  const fits = (box: ReturnType<typeof measureTextInkBounds>) => !box || box.right - box.left <= maxInkWidth;

  // Longer words stand closer together first, as far as that still looks set on purpose, then they get smaller.
  if (!fits(ink)) {
    const closest = Math.min(font.tracking, -0.024);
    const tooWide = ink!.right - ink!.left - maxInkWidth;
    const needed = font.tracking - tooWide / (targetFontSize * Math.max(1, Array.from(effectiveWords).length - 1)) - 0.002;
    candidate = buildCandidate(targetFontSize, Math.max(closest, needed));
    ink = measureTextInkBounds(candidate, 0);
    if (!fits(ink)) {
      // Smaller than anyone can read, if it must be: letters past the box would be cut off.
      let lo = 1;
      let hi = Math.floor(targetFontSize);
      let best = lo;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (fits(measureTextInkBounds(buildCandidate(mid, closest), 0))) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      candidate = buildCandidate(best, closest);
      ink = measureTextInkBounds(candidate, 0);
    }
  }

  const rectangular = quadIsRectangular(quad);
  const level = rectangular && Math.abs(angleRad) < 1e-6;
  const softness = Math.sqrt(Math.max(0, style.blurSigmaPx ** 2 - (level ? 0 : MIXED_SOFTNESS)));
  const blurSigmaPx = softness >= 0.35 ? Math.round(softness * 100) / 100 : 0;

  // Where the corner of the box lies in the layer. Accents and long tails may stand out of the box, softness needs room too.
  const baseline = style.baselineFraction * boxHeight + font.baselineShiftPx * heightScale;
  const room = 4 + Math.ceil(blurSigmaPx * 3);
  const above = room + Math.max(0, Math.ceil(-(baseline + (ink?.top ?? 0))));
  const below = room + Math.max(0, Math.ceil(baseline + (ink?.bottom ?? 0) - boxHeight));
  const at = { x: center.x - boxWidth * 0.5, y: center.y - boxHeight * 0.5 };
  // A level layer is read pixel by pixel, so it lies on whole pixels. A turned one may lie anywhere; there the baseline is a
  // whole pixel of the layer, because a browser draws it on none in between.
  const inLayer = level
    ? { x: room + at.x - Math.floor(at.x), y: above + at.y - Math.floor(at.y) }
    : { x: room, y: above + Math.round(baseline) - baseline };
  // The small amount taken off keeps the size steady while the box is moved.
  const sourceWidth = Math.max(8, Math.ceil(boxWidth - 1e-4) + 1 + room * 2);
  const sourceHeight = Math.max(8, Math.ceil(boxHeight - 1e-4) + 1 + above + below);
  candidate = {
    ...candidate,
    x: inLayer.x + boxWidth * 0.5 - (ink ? (ink.left + ink.right) * 0.5 : 0),
    y: inLayer.y + baseline + candidate.y,
  };

  const effects: AdjustmentNode[] = [];
  if (blurSigmaPx > 0) {
    const blur = createNewAdjustmentNode('gaussian-blur');
    blur.params = { ...blur.params, stdDevX: blurSigmaPx, stdDevY: blurSigmaPx };
    effects.push(blur);
  }
  if (style.grainIntensity >= 0.015) {
    const grain = createNewAdjustmentNode('film-grain');
    grain.params = {
      ...grain.params,
      intensity: style.grainIntensity,
      size: style.grainSize,
      monochrome: style.grainMonochrome,
      // From the old baseline, so that moving the box leaves the grain as it is.
      seed: grainSeedFor(effectiveWords, style.baselineCenter),
    };
    effects.push(grain);
  }

  const plan = { text: candidate, sourceWidth, sourceHeight, blurSigmaPx, opacity: inked.opacity, effects };
  const homography = rectangular ? null : homographyFromRect(boxWidth, boxHeight, quad);
  if (homography) {
    const right = sourceWidth - inLayer.x, bottom = sourceHeight - inLayer.y;
    const corners = [[-inLayer.x, -inLayer.y], [right, -inLayer.y], [right, bottom], [-inLayer.x, bottom]].map(([x, y]) => applyHomography(homography, { x: x!, y: y! }));
    if (corners.every((corner): corner is Point => corner !== null) && isRenderableQuad(corners)) {
      return { ...plan, offset: { x: center.x - sourceWidth * 0.5, y: center.y - sourceHeight * 0.5 }, rotation: 0, quad: { corners: corners as [Point, Point, Point, Point] } };
    }
    // Seen so much from the side that the room around the box would lie behind the eye: the box alone.
    const w = Math.max(8, Math.ceil(boxWidth)), h = Math.max(8, Math.ceil(boxHeight));
    return {
      ...plan,
      text: { ...candidate, x: candidate.x - inLayer.x, y: candidate.y - inLayer.y },
      sourceWidth: w,
      sourceHeight: h,
      offset: { x: center.x - w * 0.5, y: center.y - h * 0.5 },
      rotation: 0,
      quad: { corners: [quad[0], quad[1], quad[2], quad[3]] },
    };
  }

  // The layer turns around its own middle, which is not quite the middle of the box.
  const aside = { x: sourceWidth * 0.5 - inLayer.x - boxWidth * 0.5, y: sourceHeight * 0.5 - inLayer.y - boxHeight * 0.5 };
  const cos = Math.cos(angleRad), sin = Math.sin(angleRad);
  return {
    ...plan,
    offset: level
      ? { x: Math.floor(at.x) - room, y: Math.floor(at.y) - above }
      : { x: center.x + aside.x * cos - aside.y * sin - sourceWidth * 0.5, y: center.y + aside.x * sin + aside.y * cos - sourceHeight * 0.5 },
    rotation: level ? 0 : angleRad,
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
  const group = createGroupLayer({ name: layerName(document, 'Changed words'), width: document.width, height: document.height });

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
      opacity: plan.opacity,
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
 * The browser mixes a canvas with the photo under it in screen values, the app mixes its layers as light. For every share
 * of ink this is the one that looks the same on `ground` when the browser mixes it.
 */
function sharesOnScreen(color: string, opacity: number, ground: string): Uint8Array {
  const ink = hexToRgba(color);
  const under = hexToRgba(ground);
  const channels = (['r', 'g', 'b'] as const).map((key) => ({ from: under[key], reach: ink[key] - under[key], light: srgbToLinearChannel(ink[key]), dark: srgbToLinearChannel(under[key]) }));
  const span = channels.reduce((sum, { reach }) => sum + reach * reach, 0);
  return Uint8Array.from({ length: 256 }, (_, step) => {
    if (span < 1e-3) return Math.round(step * opacity);
    const along = channels.reduce((sum, { from, reach, light, dark }) => sum + (linearToSrgbChannel(dark + (light - dark) * opacity * step / 255) - from) * reach, 0);
    return Math.round(255 * Math.max(0, Math.min(1, along / span)));
  });
}

let paper: HTMLCanvasElement | null = null;

/**
 * Draws the planned words, as soft and grainy as Keep makes them, onto `canvas`, which lies over the photo. Large words are
 * drawn smaller to keep up with typing; Keep draws them in full.
 */
export function renderReplacementPreviewCanvas(
  canvas: HTMLCanvasElement,
  plan: PlannedReplacementText,
  style: Pick<WordStyleReading, 'grainIntensity' | 'grainSize' | 'grainMonochrome' | 'groundHex'>,
  desiredScale = 1,
): void {
  const w = Math.max(1, plan.sourceWidth);
  const h = Math.max(1, plan.sourceHeight);
  const hasGrain = style.grainIntensity >= 0.015;
  const scale = previewScaleForPlan(w, h, plan.blurSigmaPx > 0 || hasGrain, desiredScale);
  const bw = Math.max(1, Math.round(w * scale));
  const bh = Math.max(1, Math.round(h * scale));
  if (canvas.width !== bw) canvas.width = bw;
  if (canvas.height !== bh) canvas.height = bh;
  // A browser draws letters heavier on a canvas outside the page than on one in it, and that is how the app draws them.
  paper ??= document.createElement('canvas');
  paper.width = bw;
  paper.height = bh;
  const seen = canvas.getContext('2d');
  const ctx = paper.getContext('2d', { willReadFrequently: true });
  if (!seen || !ctx) return;
  seen.clearRect(0, 0, bw, bh);
  if (plan.text.content.trim().length === 0) return;
  ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
  paintText(ctx, plan.text);

  const img = ctx.getImageData(0, 0, bw, bh);
  const scaledSigma = plan.blurSigmaPx * scale;
  if (scaledSigma >= 0.25) applyPreviewGaussianBlur(img.data, bw, bh, scaledSigma);
  if (hasGrain) {
    const seed = Number(plan.effects.find((fx) => fx.type === 'film-grain')?.params.seed ?? 17);
    applyPreviewFilmGrain(img.data, bw, bh, style.grainIntensity, Math.max(0.5, style.grainSize * scale), style.grainMonochrome, seed);
  }
  const shares = sharesOnScreen(plan.text.color, plan.opacity, style.groundHex);
  for (let p = 3; p < img.data.length; p += 4) img.data[p] = shares[img.data[p]!]!;
  seen.putImageData(img, 0, 0);
}
