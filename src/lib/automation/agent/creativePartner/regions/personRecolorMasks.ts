import { createAspectFitPreprocess, type LocalSegmentationPreprocessV1 } from '@/lib/automation/spatial/localSegmentation';
import { srgb8ToLabInto, srgbLuma709 } from '@/lib/marketplace/color';
import { dilate, labelComponents } from '@/lib/marketplace/morphology';
import type { PersonGarmentRegion, PersonRecolorTarget } from './personRecolorWords';
import type { SubjectCutoutImage, SubjectCutoutRefineGrid } from './subjectCutoutRefinement';

/**
 * Person clothing and hair masking for Ask Recolor and hair-tone wishes, driven by the bundled
 * 6-class `selfie_multiclass_256x256.tflite` model (0=bg, 1=hair, 2=body-skin, 3=face-skin,
 * 4=clothes, 5=others) and refined at skin/fabric and hairline edges by Refine Edge (`refineSubjectCutout`).
 *
 * All heavy work runs at ≤2048 px work scale and only the single final mask needed is upsampled,
 * keeping 24 MP memory low and latency fast. Non-people never pass corroboration and stay untouched.
 */

export interface PersonClassBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PersonClassPoint {
  readonly x: number;
  readonly y: number;
}

export interface PersonClassCrop extends PersonClassBox {
  readonly logits: Float32Array;
}

export interface PersonClassEvidence {
  readonly width: number;
  readonly height: number;
  readonly hasPerson: boolean;
  readonly whole: PersonClassCrop;
  readonly detail: PersonClassCrop | null;
}

export interface PersonClassSample {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export type RefineEdgeFn = (source: SubjectCutoutImage, seed: Uint8Array, grid: SubjectCutoutRefineGrid) => Uint8Array;
export type RunPeopleClassesFn = (rgba256: Uint8Array, signal: AbortSignal) => Promise<Float32Array>;

const MODEL_SIDE = 256;
const MODEL_CELLS = MODEL_SIDE * MODEL_SIDE;
const CLASSES = 6;
/** Refine Edge and morphology stay at or below this long edge; 24 MP photos only upsample the final byte mask. */
const REFINE_WORK_MAX_EDGE = 1600;

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const clampByte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

/** Aspect-fit bilinear letterbox of `box` into a 256×256 RGBA buffer using `createAspectFitPreprocess`. */
export function letterboxCropToRgba256(sample: PersonClassSample, box: PersonClassBox): Uint8Array {
  const { width, height, data } = sample;
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(box.x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(box.y)));
  const cw = Math.max(1, Math.min(width - x0, Math.round(box.width)));
  const ch = Math.max(1, Math.min(height - y0, Math.round(box.height)));
  const { resizedWidth, resizedHeight, padLeft, padTop } = createAspectFitPreprocess(cw, ch);
  const out = new Uint8Array(MODEL_CELLS * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  for (let y = 0; y < resizedHeight; y += 1) {
    const sy = y0 + Math.min(ch - 1, Math.max(0, ((y + 0.5) * ch) / resizedHeight - 0.5));
    const iy0 = Math.floor(sy), iy1 = Math.min(height - 1, iy0 + 1), fy = sy - iy0;
    for (let x = 0; x < resizedWidth; x += 1) {
      const sx = x0 + Math.min(cw - 1, Math.max(0, ((x + 0.5) * cw) / resizedWidth - 0.5));
      const ix0 = Math.floor(sx), ix1 = Math.min(width - 1, ix0 + 1), fx = sx - ix0;
      const dst = ((y + padTop) * MODEL_SIDE + x + padLeft) * 4;
      for (let c = 0; c < 3; c += 1) {
        const top = data[(iy0 * width + ix0) * 4 + c]! * (1 - fx) + data[(iy0 * width + ix1) * 4 + c]! * fx;
        const bot = data[(iy1 * width + ix0) * 4 + c]! * (1 - fx) + data[(iy1 * width + ix1) * 4 + c]! * fx;
        out[dst + c] = clampByte(top * (1 - fy) + bot * fy);
      }
    }
  }
  return out;
}

interface CropProbabilities {
  readonly crop: PersonClassCrop;
  readonly box: LocalSegmentationPreprocessV1;
  readonly hair: Float32Array;
  readonly skin: Float32Array;
  readonly face: Float32Array;
  readonly clothes: Float32Array;
  readonly accessory: Float32Array;
  readonly hasPerson: boolean;
  /** Padded person bounding boxes derived from connected components (prevents tiny distant people from bloating a main person's box). */
  readonly personBoxes: readonly PersonClassBox[];
}

/** Softmaxes 256×256×6 logits and corroborates a real person (rejecting mugs, shoes, headphones, food, pets). */
export function analysePersonClassCrop(crop: PersonClassCrop): CropProbabilities {
  const { logits } = crop;
  const box = createAspectFitPreprocess(Math.max(1, Math.round(crop.width)), Math.max(1, Math.round(crop.height)));
  const hair = new Float32Array(MODEL_CELLS);
  const skin = new Float32Array(MODEL_CELLS);
  const face = new Float32Array(MODEL_CELLS);
  const clothes = new Float32Array(MODEL_CELLS);
  const accessory = new Float32Array(MODEL_CELLS);
  if (logits.length !== MODEL_CELLS * CLASSES) {
    return { crop, box, hair, skin, face, clothes, accessory, hasPerson: false, personBoxes: [] };
  }
  const { padLeft, padTop, resizedWidth, resizedHeight } = box;
  const validArea = Math.max(1, resizedWidth * resizedHeight);
  const active = new Uint8Array(MODEL_CELLS);
  let faceCells = 0, facePeak = 0, skinCells = 0, skinPeak = 0, skinYSum = 0;
  let hairCells = 0, hairPeak = 0, hairYSum = 0;
  let clothesCells = 0, clothesPeak = 0, clothesYSum = 0;

  for (let y = padTop; y < padTop + resizedHeight; y += 1) {
    for (let x = padLeft; x < padLeft + resizedWidth; x += 1) {
      const idx = y * MODEL_SIDE + x;
      const off = idx * CLASSES;
      let mx = -Infinity;
      for (let k = 0; k < CLASSES; k += 1) {
        const v = logits[off + k]!;
        if (v > mx) mx = v;
      }
      if (!Number.isFinite(mx)) continue;
      const e0 = Math.exp(logits[off]! - mx);
      const e1 = Math.exp(logits[off + 1]! - mx);
      const e2 = Math.exp(logits[off + 2]! - mx);
      const e3 = Math.exp(logits[off + 3]! - mx);
      const e4 = Math.exp(logits[off + 4]! - mx);
      const e5 = Math.exp(logits[off + 5]! - mx);
      const inv = 1 / (e0 + e1 + e2 + e3 + e4 + e5);
      const pHair = e1 * inv, pBody = e2 * inv, pFace = e3 * inv, pSkin = pBody + pFace, pCloth = e4 * inv, pAcc = e5 * inv;
      hair[idx] = pHair; skin[idx] = pSkin; face[idx] = pFace; clothes[idx] = pCloth; accessory[idx] = pAcc;
      if (pFace >= 0.35) { faceCells += 1; if (pFace > facePeak) facePeak = pFace; }
      if (pSkin >= 0.35) { skinCells += 1; skinYSum += y; if (pSkin > skinPeak) skinPeak = pSkin; }
      if (pHair >= 0.35) { hairCells += 1; hairYSum += y; if (pHair > hairPeak) hairPeak = pHair; }
      const pWear = pCloth + pAcc;
      if (pWear >= 0.35) { clothesCells += 1; clothesYSum += y; if (pWear > clothesPeak) clothesPeak = pWear; }
      if (pHair + pSkin + pWear >= 0.35) active[idx] = 1;
    }
  }

  const minFace = Math.max(4, Math.ceil(validArea * 0.0005));
  const minPart = Math.max(6, Math.ceil(validArea * 0.0015));
  const minTorso = Math.max(16, Math.ceil(validArea * 0.015));
  const looksLikeFurryAnimal = hairCells > clothesCells * 4 && faceCells < hairCells * 0.12;
  const hairMeanY = hairCells > 0 ? hairYSum / hairCells : MODEL_SIDE;
  const skinMeanY = skinCells > 0 ? skinYSum / skinCells : MODEL_SIDE;
  const clothesMeanY = clothesCells > 0 ? clothesYSum / clothesCells : MODEL_SIDE;

  const hasFaceCorroborated = !looksLikeFurryAnimal
    && faceCells >= minFace && facePeak >= 0.60
    && ((hairCells >= minPart && hairPeak >= 0.55) || (clothesCells >= minPart && clothesPeak >= 0.55));
  const hasHairAndClothes = !looksLikeFurryAnimal
    && hairCells >= minFace && hairPeak >= 0.60
    && clothesCells >= minPart && clothesPeak >= 0.65
    && (clothesCells >= hairCells * 1.5 || (clothesCells >= hairCells * 0.5 && skinPeak >= 0.55))
    && hairMeanY < clothesMeanY;
  const hasSkinAndClothes = !looksLikeFurryAnimal
    && skinCells >= minPart && skinPeak >= 0.65
    && clothesCells >= minTorso && clothesPeak >= 0.65;
  // Back-view figure under a hood, hat, or translucent umbrella: strong tall clothes silhouette with head/neck skin or hair above it.
  const hasBackViewPerson = !looksLikeFurryAnimal
    && clothesCells >= Math.max(36, Math.ceil(validArea * 0.12)) && clothesPeak >= 0.90
    && ((skinCells >= 5 && skinPeak >= 0.45 && skinMeanY < clothesMeanY - resizedHeight * 0.04)
      || (hairCells >= 5 && hairPeak >= 0.45 && hairMeanY < clothesMeanY - resizedHeight * 0.04));
  const hasPerson = hasFaceCorroborated || hasHairAndClothes || hasSkinAndClothes || hasBackViewPerson;

  const personBoxes: PersonClassBox[] = [];
  if (hasPerson || faceCells >= minFace || (clothesCells >= minPart && clothesPeak >= 0.70)) {
    const { components } = labelComponents(active, MODEL_SIDE, MODEL_SIDE, 8);
    const ordered = [...components].filter((c) => c.pixels >= 16).sort((a, b) => b.pixels - a.pixels);
    const minSide = Math.max(crop.width, crop.height) * 0.24;
    for (const c of ordered.slice(0, 4)) {
      const bx = crop.x + ((c.bounds.x - padLeft) / resizedWidth) * crop.width;
      const by = crop.y + ((c.bounds.y - padTop) / resizedHeight) * crop.height;
      const bw = (c.bounds.width / resizedWidth) * crop.width;
      const bh = (c.bounds.height / resizedHeight) * crop.height;
      const pad = Math.max(bw, bh) * 0.32;
      const sideX = Math.max(bw + pad * 2, minSide);
      const sideY = Math.max(bh + pad * 2, minSide);
      const cx = bx + bw / 2, cy = by + bh / 2;
      const left = Math.max(crop.x, Math.floor(cx - sideX / 2));
      const top = Math.max(crop.y, Math.floor(cy - sideY / 2));
      const right = Math.min(crop.x + crop.width, Math.ceil(cx + sideX / 2));
      const bottom = Math.min(crop.y + crop.height, Math.ceil(cy + sideY / 2));
      personBoxes.push({ x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) });
    }
  }
  return { crop, box, hair, skin, face, clothes, accessory, hasPerson, personBoxes };
}

function samplePlaneBilinear(plane: Float32Array, crop: PersonClassCrop, box: LocalSegmentationPreprocessV1, x: number, y: number): number {
  const mx = Math.max(box.padLeft, Math.min(box.padLeft + box.resizedWidth - 1, box.padLeft + ((x - crop.x + 0.5) * box.resizedWidth) / crop.width - 0.5));
  const my = Math.max(box.padTop, Math.min(box.padTop + box.resizedHeight - 1, box.padTop + ((y - crop.y + 0.5) * box.resizedHeight) / crop.height - 0.5));
  const x0 = Math.floor(mx), x1 = Math.min(MODEL_SIDE - 1, x0 + 1), fx = mx - x0;
  const y0 = Math.floor(my), y1 = Math.min(MODEL_SIDE - 1, y0 + 1), fy = my - y0;
  const r0 = y0 * MODEL_SIDE, r1 = y1 * MODEL_SIDE;
  const top = plane[r0 + x0]! * (1 - fx) + plane[r0 + x1]! * fx;
  const bot = plane[r1 + x0]! * (1 - fx) + plane[r1 + x1]! * fx;
  return top * (1 - fy) + bot * fy;
}

function sampleFingerprint(sample: PersonClassSample): string {
  const { width, height, data } = sample;
  let hash = (width * 73856093) ^ (height * 19349663);
  const step = Math.max(4, Math.floor(data.length / 1024) & ~3);
  for (let i = 0; i < data.length; i += step) {
    hash = Math.imul(hash ^ data[i]!, 0x01000193);
    hash = Math.imul(hash ^ data[i + 1]!, 0x01000193);
    hash = Math.imul(hash ^ data[i + 2]!, 0x01000193);
  }
  return `${width}x${height}:${hash >>> 0}`;
}

const evidenceCache = new Map<string, PersonClassEvidence>();
const MAX_CACHE = 6;

/**
 * Runs 1 whole-frame pass plus at most 1 zoomed pass when the detected person is small (<35% of the photo)
 * or a distant figure was clicked. Never zooms on close-up portraits and never accepts a detail crop that
 * fails person corroboration (`info.hasPerson` must be true on the crop itself).
 */
export async function resolvePersonEvidence(
  sample: PersonClassSample,
  runClasses: RunPeopleClassesFn,
  signal: AbortSignal,
  focusBox?: PersonClassBox | null,
): Promise<PersonClassEvidence> {
  const baseKey = sampleFingerprint(sample);
  const focusKey = focusBox
    ? `${baseKey}|${Math.round(focusBox.x / 32)}:${Math.round(focusBox.y / 32)}:${Math.round(focusBox.width / 32)}:${Math.round(focusBox.height / 32)}`
    : baseKey;
  const cached = evidenceCache.get(focusKey) ?? (!focusBox ? evidenceCache.get(baseKey) : undefined);
  if (cached) return cached;

  const { width, height } = sample;
  const frameArea = width * height;
  const wholeExisting = evidenceCache.get(baseKey)?.whole;
  const wholeBox: PersonClassBox = { x: 0, y: 0, width, height };
  const wholeLogits = wholeExisting ? wholeExisting.logits : await runClasses(letterboxCropToRgba256(sample, wholeBox), signal);
  const whole: PersonClassCrop = { ...wholeBox, logits: wholeLogits };
  const wholeInfo = analysePersonClassCrop(whole);

  const pickPersonBox = (): PersonClassBox | null => {
    const boxes = wholeInfo.personBoxes;
    if (boxes.length > 0) {
      let chosen = boxes[0]!;
      if (focusBox) {
        const fx = focusBox.x + focusBox.width / 2, fy = focusBox.y + focusBox.height / 2;
        const containing = boxes.find((b) => fx >= b.x && fx <= b.x + b.width && fy >= b.y && fy <= b.y + b.height);
        if (containing) chosen = containing;
      }
      const areaRatio = (chosen.width * chosen.height) / frameArea;
      // Never zoom on close-up or mid-frame portraits (whole-frame already sees the full person at high resolution).
      if (areaRatio >= 0.35) return null;
      return wholeInfo.hasPerson || areaRatio < 0.20 ? chosen : null;
    }
    // No whole-frame person found (e.g. dark back-view person under an umbrella): try one person-sized crop around the focus box.
    if (!wholeInfo.hasPerson && focusBox) {
      const cx = focusBox.x + focusBox.width / 2;
      const cy = focusBox.y + focusBox.height * 0.42; // Bias slightly upward so head/shoulders stay in frame.
      const side = Math.max(focusBox.width * 1.4, focusBox.height * 1.4, Math.max(width, height) * 0.36);
      if (side * side < frameArea * 0.55) {
        const x = Math.max(0, Math.min(width - 1, Math.floor(cx - side / 2)));
        const y = Math.max(0, Math.min(height - 1, Math.floor(cy - side / 2)));
        return { x, y, width: Math.min(width - x, Math.ceil(side)), height: Math.min(height - y, Math.ceil(side)) };
      }
    }
    return null;
  };

  let detail: PersonClassCrop | null = null;
  const detailBox = pickPersonBox();
  if (detailBox && !signal.aborted) {
    const detailLogits = await runClasses(letterboxCropToRgba256(sample, detailBox), signal);
    const crop: PersonClassCrop = { ...detailBox, logits: detailLogits };
    const info = analysePersonClassCrop(crop);
    // Strict guard: a zoomed crop only counts when it corroborates a person on its own merits.
    if (info.hasPerson) detail = crop;
  }

  const evidence: PersonClassEvidence = {
    width,
    height,
    hasPerson: wholeInfo.hasPerson || detail !== null,
    whole,
    detail,
  };
  if (evidenceCache.size >= MAX_CACHE) {
    const oldest = evidenceCache.keys().next().value;
    if (oldest !== undefined) evidenceCache.delete(oldest);
  }
  evidenceCache.set(focusKey, evidence);
  if (!evidenceCache.has(baseKey)) evidenceCache.set(baseKey, { ...evidence, detail: focusBox ? null : detail });
  return evidence;
}

export function clearPersonEvidenceCacheForTests(): void {
  evidenceCache.clear();
}

function softBlurAlpha8(src: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const r = Math.max(1, Math.round(radius));
  const span = 2 * r + 1;
  const tmp = new Uint8Array(src.length);
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let dx = -r; dx <= r; dx += 1) sum += src[row + Math.max(0, Math.min(width - 1, dx))]!;
    for (let x = 0; x < width; x += 1) {
      tmp[row + x] = Math.round(sum / span);
      sum += src[row + Math.min(width - 1, x + r + 1)]! - src[row + Math.max(0, x - r)]!;
    }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let dy = -r; dy <= r; dy += 1) sum += tmp[Math.max(0, Math.min(height - 1, dy)) * width + x]!;
    for (let y = 0; y < height; y += 1) {
      out[y * width + x] = Math.round(sum / span);
      sum += tmp[Math.min(height - 1, y + r + 1) * width + x]! - tmp[Math.max(0, y - r) * width + x]!;
    }
  }
  return out;
}

function downsampleRgba(sample: PersonClassSample, dstW: number, dstH: number): Uint8Array {
  const { width, height, data } = sample;
  const out = new Uint8Array(dstW * dstH * 4);
  const sxScale = width / dstW, syScale = height / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * syScale)) * width;
    const dy = y * dstW;
    for (let x = 0; x < dstW; x += 1) {
      const si = (sy + Math.min(width - 1, Math.floor((x + 0.5) * sxScale))) * 4;
      const di = (dy + x) * 4;
      out[di] = data[si]!; out[di + 1] = data[si + 1]!; out[di + 2] = data[si + 2]!; out[di + 3] = data[si + 3]!;
    }
  }
  return out;
}

function downsampleAlpha8(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src;
  const out = new Uint8Array(dw * dh);
  const sxScale = sw / dw, syScale = sh / dh;
  for (let y = 0; y < dh; y += 1) {
    const sy = Math.min(sh - 1, Math.floor((y + 0.5) * syScale)) * sw;
    const dy = y * dw;
    for (let x = 0; x < dw; x += 1) out[dy + x] = src[sy + Math.min(sw - 1, Math.floor((x + 0.5) * sxScale))]!;
  }
  return out;
}

function upsampleAlpha8Bilinear(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array<ArrayBuffer> {
  if (sw === dw && sh === dh) return new Uint8Array(src);
  const out = new Uint8Array(dw * dh);
  const sxScale = sw / dw, syScale = sh / dh;
  for (let y = 0; y < dh; y += 1) {
    const gy = Math.max(0, Math.min(sh - 1, (y + 0.5) * syScale - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(sh - 1, y0 + 1), fy = gy - y0;
    const r0 = y0 * sw, r1 = y1 * sw, dstRow = y * dw;
    for (let x = 0; x < dw; x += 1) {
      const gx = Math.max(0, Math.min(sw - 1, (x + 0.5) * sxScale - 0.5));
      const x0 = Math.floor(gx), x1 = Math.min(sw - 1, x0 + 1), fx = gx - x0;
      const top = src[r0 + x0]! * (1 - fx) + src[r0 + x1]! * fx;
      const bot = src[r1 + x0]! * (1 - fx) + src[r1 + x1]! * fx;
      out[dstRow + x] = clampByte(top * (1 - fy) + bot * fy);
    }
  }
  return out;
}

interface WorkPersonPlanes {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly skinProb: Float32Array;
  readonly faceProb: Float32Array;
  readonly hairProb: Float32Array;
  readonly clothesProb: Float32Array;
  readonly accessoryProb: Float32Array;
  readonly skinHairExclude: Uint8Array;
  readonly clothesMask: Uint8Array;
  readonly hairMask: Uint8Array;
}

/**
 * Cleans narrow V-neck skin pockets and warm collar/sleeve seams where the coarse 256×256 model
 * blurs across a sharp color boundary between skin and fabric. Operates locally in 32 px tiles
 * and only acts where local skin and fabric differ cleanly in Lab color.
 */
function cleanSkinClothesSeam(
  rgba: Uint8Array,
  width: number,
  height: number,
  skinProb: Float32Array,
  faceProb: Float32Array,
  hairProb: Float32Array,
  clothesProb: Float32Array,
  skinHairExclude: Uint8Array,
  clothesMask: Uint8Array,
): void {
  const n = width * height;
  const tile = Math.max(24, Math.round(Math.max(width, height) / 40));
  const cols = Math.ceil(width / tile), rows = Math.ceil(height / tile), cells = cols * rows;
  // Per tile: [count, L, a, b] for confident skin and confident clothes.
  const skinStat = new Float64Array(cells * 4);
  const clothStat = new Float64Array(cells * 4);
  const lab = new Float64Array(3);
  for (let y = 0; y < height; y += 2) {
    const tr = Math.floor(y / tile) * cols;
    for (let x = 0; x < width; x += 2) {
      const i = y * width + x;
      const isSkin = skinProb[i]! >= 0.72 && clothesProb[i]! < 0.10 && hairProb[i]! < 0.15 && skinHairExclude[i]! >= 200;
      const isCloth = clothesProb[i]! >= 0.72 && skinProb[i]! < 0.10 && hairProb[i]! < 0.10 && clothesMask[i]! >= 200;
      if (!isSkin && !isCloth) continue;
      srgb8ToLabInto(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!, lab);
      const off = (tr + Math.floor(x / tile)) * 4;
      const dst = isSkin ? skinStat : clothStat;
      dst[off]! += 1; dst[off + 1]! += lab[0]!; dst[off + 2]! += lab[1]!; dst[off + 3]! += lab[2]!;
    }
  }
  const localMean = (stat: Float64Array, x: number, y: number, out: Float64Array): boolean => {
    const cx = Math.floor(x / tile), cy = Math.floor(y / tile);
    let cnt = 0, sL = 0, sA = 0, sB = 0;
    for (let dy = -2; dy <= 2; dy += 1) {
      const ny = cy + dy;
      if (ny < 0 || ny >= rows) continue;
      for (let dx = -2; dx <= 2; dx += 1) {
        const nx = cx + dx;
        if (nx < 0 || nx >= cols) continue;
        const off = (ny * cols + nx) * 4;
        const c = stat[off]!;
        if (c > 0) { cnt += c; sL += stat[off + 1]!; sA += stat[off + 2]!; sB += stat[off + 3]!; }
      }
    }
    if (cnt < 8) return false;
    out[0] = sL / cnt; out[1] = sA / cnt; out[2] = sB / cnt;
    return true;
  };

  const sMean = new Float64Array(3), cMean = new Float64Array(3);
  const maxSkinReach = Math.max(10, Math.round(Math.max(width, height) * 0.022));
  const maxClothReach = Math.max(8, Math.round(Math.max(width, height) * 0.014));
  const dist = new Int16Array(n).fill(-1);
  const queue = new Int32Array(n);

  // Pass 1: grow confident skin into adjacent V-neck / neckline skin pockets the 256-grid smeared as clothes.
  let head = 0, tail = 0;
  for (let i = 0; i < n; i += 1) {
    if (skinProb[i]! >= 0.65 && clothesProb[i]! < 0.20 && skinHairExclude[i]! >= 200) {
      const x = i % width;
      const border = (x > 0 && clothesMask[i - 1]! >= 32) || (x + 1 < width && clothesMask[i + 1]! >= 32)
        || (i >= width && clothesMask[i - width]! >= 32) || (i + width < n && clothesMask[i + width]! >= 32);
      if (border) { dist[i] = 0; queue[tail++] = i; }
    }
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const d = dist[cur]!;
    if (d >= maxSkinReach) continue;
    const x = cur % width, y = (cur - x) / width;
    for (const next of [x > 0 ? cur - 1 : -1, x + 1 < width ? cur + 1 : -1, y > 0 ? cur - width : -1, y + 1 < height ? cur + width : -1]) {
      if (next < 0 || dist[next]! >= 0 || clothesMask[next]! < 24) continue;
      const nx = next % width, ny = (next - nx) / width;
      if (!localMean(skinStat, nx, ny, sMean) || !localMean(clothStat, nx, ny, cMean)) continue;
      const sep = Math.hypot((sMean[0]! - cMean[0]!) * 0.45, sMean[1]! - cMean[1]!, sMean[2]! - cMean[2]!);
      if (sep < 16) continue;
      srgb8ToLabInto(rgba[next * 4]!, rgba[next * 4 + 1]!, rgba[next * 4 + 2]!, lab);
      const dSkin = Math.hypot((lab[0]! - sMean[0]!) * 0.45, lab[1]! - sMean[1]!, lab[2]! - sMean[2]!);
      const dCloth = Math.hypot((lab[0]! - cMean[0]!) * 0.45, lab[1]! - cMean[1]!, lab[2]! - cMean[2]!);
      if (dSkin < 18 && dSkin < dCloth * 0.78) {
        dist[next] = d + 1;
        skinHairExclude[next] = 255;
        clothesMask[next] = 0;
        queue[tail++] = next;
      }
    }
  }

  // Pass 2: recover warm collar/sleeve fabric pixels along the seam where skin/hair exclusion slightly encroached.
  dist.fill(-1);
  head = 0; tail = 0;
  for (let i = 0; i < n; i += 1) {
    if (clothesMask[i]! >= 200 && clothesProb[i]! >= 0.55) {
      const x = i % width;
      const border = (x > 0 && clothesMask[i - 1]! < 160) || (x + 1 < width && clothesMask[i + 1]! < 160)
        || (i >= width && clothesMask[i - width]! < 160) || (i + width < n && clothesMask[i + width]! < 160);
      if (border) { dist[i] = 0; queue[tail++] = i; }
    }
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const d = dist[cur]!;
    if (d >= maxClothReach) continue;
    const x = cur % width, y = (cur - x) / width;
    for (const next of [x > 0 ? cur - 1 : -1, x + 1 < width ? cur + 1 : -1, y > 0 ? cur - width : -1, y + 1 < height ? cur + width : -1]) {
      if (next < 0 || dist[next]! >= 0 || clothesMask[next]! >= 200) continue;
      if (faceProb[next]! >= 0.12 || hairProb[next]! >= 0.60) continue;
      const nx = next % width, ny = (next - nx) / width;
      if (!localMean(skinStat, nx, ny, sMean) || !localMean(clothStat, nx, ny, cMean)) continue;
      const sep = Math.hypot((sMean[0]! - cMean[0]!) * 0.45, sMean[1]! - cMean[1]!, sMean[2]! - cMean[2]!);
      if (sep < 16) continue;
      srgb8ToLabInto(rgba[next * 4]!, rgba[next * 4 + 1]!, rgba[next * 4 + 2]!, lab);
      const dSkin = Math.hypot((lab[0]! - sMean[0]!) * 0.45, lab[1]! - sMean[1]!, lab[2]! - sMean[2]!);
      const dCloth = Math.hypot((lab[0]! - cMean[0]!) * 0.45, lab[1]! - cMean[1]!, lab[2]! - cMean[2]!);
      if (dCloth < 16 && dCloth < dSkin * 0.62) {
        dist[next] = d + 1;
        skinHairExclude[next] = 0;
        clothesMask[next] = 255;
        queue[tail++] = next;
      }
    }
  }
}

/** Builds refined clothes/hair/skin masks at work scale (`<= REFINE_WORK_MAX_EDGE`) without allocating unused planes. */
function buildWorkPersonPlanes(
  sample: PersonClassSample,
  evidence: PersonClassEvidence,
  refineEdge: RefineEdgeFn,
  mode: 'clothes' | 'hair',
): WorkPersonPlanes {
  const { width: fullW, height: fullH } = sample;
  const fullLong = Math.max(fullW, fullH);
  const scale = fullLong > REFINE_WORK_MAX_EDGE ? REFINE_WORK_MAX_EDGE / fullLong : 1;
  const width = scale < 1 ? Math.max(1, Math.round(fullW * scale)) : fullW;
  const height = scale < 1 ? Math.max(1, Math.round(fullH * scale)) : fullH;
  const rgba = scale < 1
    ? downsampleRgba(sample, width, height)
    : (sample.data instanceof Uint8Array
      ? sample.data
      : new Uint8Array(sample.data.buffer, sample.data.byteOffset, width * height * 4));

  const whole = analysePersonClassCrop(evidence.whole);
  const detail = evidence.detail ? analysePersonClassCrop(evidence.detail) : null;
  const scaleX = evidence.width / width;
  const scaleY = evidence.height / height;
  const n = width * height;
  const skinProb = new Float32Array(n);
  const faceProb = new Float32Array(n);
  const hairProb = new Float32Array(n);
  const clothesProb = new Float32Array(n);
  const accessoryProb = new Float32Array(n);

  const dx0 = detail ? detail.crop.x : 0, dy0 = detail ? detail.crop.y : 0;
  const dx1 = detail ? dx0 + detail.crop.width : 0, dy1 = detail ? dy0 + detail.crop.height : 0;
  const marginX = detail ? Math.max(1, detail.crop.width * 0.05) : 1;
  const marginY = detail ? Math.max(1, detail.crop.height * 0.05) : 1;

  for (let y = 0; y < height; y += 1) {
    const sy = (y + 0.5) * scaleY - 0.5;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const sx = (x + 0.5) * scaleX - 0.5;
      let pHair = samplePlaneBilinear(whole.hair, whole.crop, whole.box, sx, sy);
      let pSkin = samplePlaneBilinear(whole.skin, whole.crop, whole.box, sx, sy);
      let pFace = samplePlaneBilinear(whole.face, whole.crop, whole.box, sx, sy);
      let pCloth = samplePlaneBilinear(whole.clothes, whole.crop, whole.box, sx, sy);
      let pAcc = samplePlaneBilinear(whole.accessory, whole.crop, whole.box, sx, sy);
      if (detail && sx >= dx0 && sx < dx1 && sy >= dy0 && sy < dy1) {
        const blend = Math.min(1, Math.min(sx - dx0, dx1 - sx) / marginX, Math.min(sy - dy0, dy1 - sy) / marginY);
        if (blend > 0) {
          pHair += (samplePlaneBilinear(detail.hair, detail.crop, detail.box, sx, sy) - pHair) * blend;
          pSkin += (samplePlaneBilinear(detail.skin, detail.crop, detail.box, sx, sy) - pSkin) * blend;
          pFace += (samplePlaneBilinear(detail.face, detail.crop, detail.box, sx, sy) - pFace) * blend;
          pCloth += (samplePlaneBilinear(detail.clothes, detail.crop, detail.box, sx, sy) - pCloth) * blend;
          pAcc += (samplePlaneBilinear(detail.accessory, detail.crop, detail.box, sx, sy) - pAcc) * blend;
        }
      }
      const i = row + x;
      hairProb[i] = pHair; skinProb[i] = pSkin; faceProb[i] = pFace; clothesProb[i] = pCloth; accessoryProb[i] = pAcc;
    }
  }

  // Match Refine Edge's grid resolution to the 256-grid uncertainty (~180–240 cells on the long side) so its 5×5
  // stencil always straddles both true skin and true fabric across narrow V-necks, collars, sleeves, and hairlines.
  const longSide = Math.max(width, height);
  const spacing = Math.max(2, Math.round(longSide / (evidence.detail ? 240 : 192)));
  const grid: SubjectCutoutRefineGrid = {
    width: Math.max(1, Math.min(width, Math.ceil(width / spacing))),
    height: Math.max(1, Math.min(height, Math.ceil(height / spacing))),
  };
  const img: SubjectCutoutImage = { width, height, rgba };
  const padRadius = Math.max(1, Math.round(longSide / 1600));

  const skinHairExclude = mode === 'clothes' ? new Uint8Array(n) : new Uint8Array(0);
  const clothesMask = mode === 'clothes' ? new Uint8Array(n) : new Uint8Array(0);
  const hairMask = mode === 'hair' ? new Uint8Array(n) : new Uint8Array(0);

  if (mode === 'clothes') {
    const skinHairSeed = new Uint8Array(n);
    const clothesSeed = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      const sh = skinProb[i]! + hairProb[i]!, c = clothesProb[i]!;
      skinHairSeed[i] = clampByte(255 * clamp01((sh - 0.24) / 0.36) * clamp01((sh - c + 0.14) / 0.28));
      clothesSeed[i] = clampByte(255 * clamp01((c - 0.20) / 0.38) * clamp01((c - sh + 0.14) / 0.28));
    }
    const skinHairRefined = refineEdge(img, skinHairSeed, grid);
    const clothesRefined = refineEdge(img, clothesSeed, grid);
    const refinedSkinCore = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (skinHairRefined[i]! >= 210 && (skinProb[i]! >= 0.42 || faceProb[i]! >= 0.35) && clothesProb[i]! < 0.22) {
        refinedSkinCore[i] = 1;
      }
    }
    const skinPad = dilate(refinedSkinCore, width, height, padRadius);
    for (let i = 0; i < n; i += 1) {
      const sh = skinPad[i] ? 255 : skinHairRefined[i]!;
      skinHairExclude[i] = sh;
      clothesMask[i] = Math.round((clothesRefined[i]! * (255 - sh)) / 255);
    }
    cleanSkinClothesSeam(rgba, width, height, skinProb, faceProb, hairProb, clothesProb, skinHairExclude, clothesMask);
  } else {
    const skinOnlySeed = new Uint8Array(n);
    const hairSeed = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      const s = skinProb[i]!, h = hairProb[i]!, c = clothesProb[i]!;
      skinOnlySeed[i] = clampByte(255 * clamp01((s - 0.10) / 0.38));
      hairSeed[i] = clampByte(255 * clamp01((h - 0.12) / 0.44) * (1 - clamp01((s - 0.16) / 0.30)) * (1 - clamp01((c - 0.32) / 0.35)));
    }
    const skinOnlyRefined = refineEdge(img, skinOnlySeed, grid);
    const hairRefined = refineEdge(img, hairSeed, grid);
    const refinedSkinCore = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (skinOnlyRefined[i]! >= 160 || faceProb[i]! >= 0.55) refinedSkinCore[i] = 1;
    }
    const skinPad = dilate(refinedSkinCore, width, height, padRadius);
    const hairRaw = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      const skinHold = Math.max(skinOnlyRefined[i]!, skinPad[i] ? 255 : 0);
      const clothHold = clothesProb[i]! >= 0.45 && hairProb[i]! < 0.35 ? 255 : 0;
      hairRaw[i] = Math.round((hairRefined[i]! * (255 - Math.max(skinHold, clothHold))) / 255);
    }
    const hairSoft = softBlurAlpha8(hairRaw, width, height, Math.max(1, Math.round(longSide / 650)));
    for (let i = 0; i < n; i += 1) {
      const skinHold = Math.max(skinOnlyRefined[i]!, skinPad[i] ? 255 : 0);
      hairMask[i] = Math.round((hairSoft[i]! * (255 - skinHold)) / 255);
    }
  }

  return { width, height, rgba, skinProb, faceProb, hairProb, clothesProb, accessoryProb, skinHairExclude, clothesMask, hairMask };
}

/** Builds a softly feathered, skin-safe full-size hair mask (only allocates the single returned 8-bit mask at full size). */
export function buildPersonHairAlpha8(
  sample: PersonClassSample,
  evidence: PersonClassEvidence,
  refineEdge: RefineEdgeFn,
): Uint8Array<ArrayBuffer> | null {
  if (!evidence.hasPerson) return null;
  const work = buildWorkPersonPlanes(sample, evidence, refineEdge, 'hair');
  let covered = 0;
  for (let i = 0; i < work.hairMask.length; i += 1) if (work.hairMask[i]! >= 64) covered += 1;
  if (covered < 16) return null;
  return upsampleAlpha8Bilinear(work.hairMask, work.width, work.height, sample.width, sample.height);
}

function fillGarmentHoles(piece: Uint8Array, excluded: Uint8Array, width: number, height: number, maxHolePx: number): Uint8Array {
  const n = width * height;
  const out = piece.slice();
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  for (let start = 0; start < n; start += 1) {
    if (visited[start] || out[start]) continue;
    let head = 0, tail = 0, touchesBorder = false, touchesExcluded = false;
    visited[start] = 1;
    queue[tail++] = start;
    while (head < tail) {
      const idx = queue[head++]!;
      const x = idx % width, y = (idx - x) / width;
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) touchesBorder = true;
      if (excluded[idx]! >= 128) touchesExcluded = true;
      if (x > 0 && !visited[idx - 1] && !out[idx - 1]) { visited[idx - 1] = 1; queue[tail++] = idx - 1; }
      if (x + 1 < width && !visited[idx + 1] && !out[idx + 1]) { visited[idx + 1] = 1; queue[tail++] = idx + 1; }
      if (y > 0 && !visited[idx - width] && !out[idx - width]) { visited[idx - width] = 1; queue[tail++] = idx - width; }
      if (y + 1 < height && !visited[idx + width] && !out[idx + width]) { visited[idx + width] = 1; queue[tail++] = idx + width; }
    }
    if (!touchesBorder && !touchesExcluded && tail <= maxHolePx) {
      for (let k = 0; k < tail; k += 1) out[queue[k]!] = 1;
    }
  }
  return out;
}

/** Splits vertically stacked garments of distinct colours (shirt vs trousers) while keeping one shaded/patterned garment whole. */
function isolateGarmentSubpiece(
  rgba: Uint8Array,
  width: number,
  height: number,
  component: Uint8Array,
  excluded: Uint8Array,
  seedX: number,
  seedY: number,
): Uint8Array {
  const scale = Math.min(1, 256 / Math.max(width, height));
  const gw = Math.max(1, Math.round(width * scale)), gh = Math.max(1, Math.round(height * scale));
  const gn = gw * gh;
  const gComp = new Uint8Array(gn), gExcl = new Uint8Array(gn);
  const gL = new Float32Array(gn), gA = new Float32Array(gn), gB = new Float32Array(gn);
  const lab = new Float64Array(3);
  let compCount = 0;
  for (let y = 0; y < gh; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / gh));
    for (let x = 0; x < gw; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / gw));
      const si = sy * width + sx, gi = y * gw + x;
      if (component[si]) { gComp[gi] = 1; compCount += 1; }
      if (excluded[si]! >= 128) gExcl[gi] = 255;
      srgb8ToLabInto(rgba[si * 4]!, rgba[si * 4 + 1]!, rgba[si * 4 + 2]!, lab);
      gL[gi] = lab[0]!; gA[gi] = lab[1]!; gB[gi] = lab[2]!;
    }
  }
  if (compCount < 40) return component;

  const gx = Math.min(gw - 1, Math.max(0, Math.floor((seedX * gw) / width)));
  const gy = Math.min(gh - 1, Math.max(0, Math.floor((seedY * gh) / height)));
  let start = gy * gw + gx;
  if (!gComp[start]) {
    let best = -1, bestD = Infinity;
    for (let r = 1; r <= 4 && best < 0; r += 1) {
      for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) {
        const nx = gx + dx, ny = gy + dy;
        if (nx >= 0 && nx < gw && ny >= 0 && ny < gh && gComp[ny * gw + nx]) {
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; best = ny * gw + nx; }
        }
      }
    }
    if (best < 0) return component;
    start = best;
  }

  let sL = 0, sA = 0, sB = 0, sN = 0;
  const sx0 = start % gw, sy0 = (start - sx0) / gw;
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    const nx = sx0 + dx, ny = sy0 + dy;
    if (nx >= 0 && nx < gw && ny >= 0 && ny < gh && gComp[ny * gw + nx]) {
      const idx = ny * gw + nx;
      sL += gL[idx]!; sA += gA[idx]!; sB += gB[idx]!; sN += 1;
    }
  }
  sL /= Math.max(1, sN); sA /= Math.max(1, sN); sB /= Math.max(1, sN);

  const piece = new Uint8Array(gn);
  const queue = new Int32Array(gn);
  let head = 0, tail = 0;
  piece[start] = 1; queue[tail++] = start;
  const lWeight = Math.hypot(sA, sB) >= 12 ? 0.30 : 0.72;
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % gw, cy = (cur - cx) / gw;
    const cL = gL[cur]!, cA = gA[cur]!, cB = gB[cur]!;
    for (const next of [cx > 0 ? cur - 1 : -1, cx + 1 < gw ? cur + 1 : -1, cy > 0 ? cur - gw : -1, cy + 1 < gh ? cur + gw : -1]) {
      if (next < 0 || !gComp[next] || piece[next]) continue;
      if (Math.hypot((gL[next]! - cL) * lWeight, gA[next]! - cA, gB[next]! - cB) > 15) continue;
      if (Math.hypot((gL[next]! - sL) * lWeight, gA[next]! - sA, gB[next]! - sB) > 34) continue;
      piece[next] = 1; queue[tail++] = next;
    }
  }
  const filled = fillGarmentHoles(piece, gExcl, gw, gh, Math.max(12, Math.round(compCount * 0.03)));
  let inCount = 0, outCount = 0, inL = 0, inA = 0, inB = 0, outL = 0, outA = 0, outB = 0, inX = 0, inY = 0, outX = 0, outY = 0;
  for (let i = 0; i < gn; i += 1) {
    if (!gComp[i]) continue;
    const x = i % gw, y = (i - x) / gw;
    if (filled[i]) { inCount += 1; inL += gL[i]!; inA += gA[i]!; inB += gB[i]!; inX += x; inY += y; }
    else { outCount += 1; outL += gL[i]!; outA += gA[i]!; outB += gB[i]!; outX += x; outY += y; }
  }
  const share = inCount / compCount;
  if (share < 0.14 || share > 0.84 || outCount < 20) return component;
  if (Math.abs(inY / inCount - outY / outCount) < Math.abs(inX / inCount - outX / outCount) * 1.1) return component;
  const dL = inL / inCount - outL / outCount, dA = inA / inCount - outA / outCount, dB = inB / inCount - outB / outCount;
  const bothNeutral = Math.hypot(inA / inCount, inB / inCount) < 10 && Math.hypot(outA / outCount, outB / outCount) < 10;
  if (bothNeutral ? Math.abs(dL) < 28 : Math.hypot(dA, dB) < 22) return component;

  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const gyRow = Math.min(gh - 1, Math.floor(((y + 0.5) * gh) / height)) * gw;
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (component[idx] && filled[gyRow + Math.min(gw - 1, Math.floor(((x + 0.5) * gw) / width))]) out[idx] = 1;
    }
  }
  return out;
}

/**
 * Isolates a Shift-clicked or clicked footwear/headwear piece that `selfie_multiclass` lacks a dedicated class for
 * (e.g. shoes at the bottom of a person, where the model labels feet as body-skin). Grows a compact color-coherent
 * patch around the click without climbing onto adjacent bare skin/ankles or face.
 */
function isolateClickedAccessoryPiece(
  work: WorkPersonPlanes,
  seedX: number,
  seedY: number,
  maxRadiusPx: number,
  avoidSkinRef: readonly [number, number, number] | null,
): Uint8Array | null {
  const { width, height, rgba, faceProb, hairProb } = work;
  const n = width * height;
  const lab = new Float64Array(3);
  let sL = 0, sA = 0, sB = 0, sN = 0;
  for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
    const nx = seedX + dx, ny = seedY + dy;
    if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
    const o = (ny * width + nx) * 4;
    srgb8ToLabInto(rgba[o]!, rgba[o + 1]!, rgba[o + 2]!, lab);
    sL += lab[0]!; sA += lab[1]!; sB += lab[2]!; sN += 1;
  }
  if (sN === 0) return null;
  sL /= sN; sA /= sN; sB /= sN;
  if (avoidSkinRef && Math.hypot((sL - avoidSkinRef[0]) * 0.5, sA - avoidSkinRef[1], sB - avoidSkinRef[2]) < 7) {
    return null; // Click landed on bare leg/ankle skin itself, not a distinct shoe.
  }

  const piece = new Uint8Array(n);
  const queue = new Int32Array(n);
  const start = seedY * width + seedX;
  let head = 0, tail = 0;
  piece[start] = 1; queue[tail++] = start;
  const maxR2 = maxRadiusPx * maxRadiusPx;
  const maxPixels = Math.round(Math.PI * maxR2 * 0.7);
  while (head < tail && tail < maxPixels) {
    const cur = queue[head++]!;
    const cx = cur % width, cy = (cur - cx) / width;
    srgb8ToLabInto(rgba[cur * 4]!, rgba[cur * 4 + 1]!, rgba[cur * 4 + 2]!, lab);
    const cL = lab[0]!, cA = lab[1]!, cB = lab[2]!;
    for (const next of [cx > 0 ? cur - 1 : -1, cx + 1 < width ? cur + 1 : -1, cy > 0 ? cur - width : -1, cy + 1 < height ? cur + width : -1]) {
      if (next < 0 || piece[next]) continue;
      if (faceProb[next]! >= 0.15 || hairProb[next]! >= 0.45) continue;
      const nx = next % width, ny = (next - nx) / width;
      const dx = nx - seedX, dy = ny - seedY;
      if (dx * dx + dy * dy > maxR2) continue;
      srgb8ToLabInto(rgba[next * 4]!, rgba[next * 4 + 1]!, rgba[next * 4 + 2]!, lab);
      const dStep = Math.hypot((lab[0]! - cL) * 0.6, lab[1]! - cA, lab[2]! - cB);
      const dSeed = Math.hypot((lab[0]! - sL) * 0.55, lab[1]! - sA, lab[2]! - sB);
      if (dStep > 14 || dSeed > 24) continue;
      if (avoidSkinRef) {
        const dAvoid = Math.hypot((lab[0]! - avoidSkinRef[0]) * 0.5, lab[1]! - avoidSkinRef[1], lab[2]! - avoidSkinRef[2]);
        if (dAvoid < dSeed * 0.85 && dAvoid < 12) continue;
      }
      piece[next] = 1; queue[tail++] = next;
    }
  }
  return tail >= 24 ? piece : null;
}

/** Selects upper, lower, or head garment at work scale for unmarked clothing sentences ("make his shirt blue", "make her hat blue"). */
function selectUnmarkedGarmentAtWorkScale(
  work: WorkPersonPlanes,
  region: PersonGarmentRegion,
): Uint8Array | null {
  const { width, height, clothesMask, skinHairExclude, accessoryProb, faceProb, skinProb, hairProb, rgba } = work;
  const n = width * height;
  if (region === 'feet') return null;

  if (region === 'head') {
    // Only non-face class-5 headwear strictly above the face center (never eyeglasses, never shirt/dress).
    let faceYSum = 0, faceN = 0, hairMinY = height;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        if (faceProb[row + x]! >= 0.40) { faceYSum += y; faceN += 1; }
        if (hairProb[row + x]! >= 0.40 && y < hairMinY) hairMinY = y;
      }
    }
    const headCutoffY = faceN > 0 ? faceYSum / faceN : (hairMinY < height ? hairMinY + Math.round(height * 0.12) : Math.round(height * 0.35));
    const headMask = new Uint8Array(n);
    let covered = 0;
    for (let y = 0; y < Math.min(height, Math.ceil(headCutoffY)); y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const i = row + x;
        if (accessoryProb[i]! >= 0.35 && faceProb[i]! < 0.12 && skinProb[i]! < 0.22 && hairProb[i]! < 0.45) {
          headMask[i] = clampByte(accessoryProb[i]! * 255);
          if (headMask[i]! >= 64) covered += 1;
        }
      }
    }
    return covered >= 40 ? headMask : null;
  }

  if (region === 'any') return clothesMask;
  let minY = height, maxY = -1;
  const solid = new Uint8Array(n);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (clothesMask[row + x]! >= 96) {
        solid[row + x] = 1;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxY - minY < 16) return clothesMask;
  const targetY = Math.round(minY + (maxY - minY) * (region === 'upper' ? 0.28 : 0.76));
  let sumX = 0, countX = 0;
  for (let y = Math.max(minY, targetY - 4); y <= Math.min(maxY, targetY + 4); y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (solid[y * width + x]) { sumX += x; countX += 1; }
    }
  }
  if (countX === 0) return clothesMask;
  const piece = isolateGarmentSubpiece(rgba, width, height, solid, skinHairExclude, Math.round(sumX / countX), targetY);
  const expanded = dilate(piece, width, height, 2);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (expanded[i]) out[i] = clothesMask[i]!;
  return out;
}

export interface PersonRecolorCut {
  /** Input scope handed to `prepareSubjectRecolor` (skin/hair already excluded for clothes; skin/clothes excluded for hair). */
  readonly scopedSubject: Uint8Array;
  /** Hard post-recolor guard clamped onto `prepared.alpha8` so `markedPaintCoverage` can never leak onto skin/hair. */
  readonly clampGuard: Uint8Array;
  /** True when multi-hue garments or Shift-clicked multi-piece clothes may fill unpainted separate components. */
  readonly allowMultiHue: boolean;
}

/**
 * Cuts a Recolor scope using the refined person model (all morphology runs at work scale before a single upsample):
 * - With `clickPoints`: isolates each clicked clothing/footwear/hat piece (Shift-click unions pieces) without ever painting skin/face/hair.
 * - Without `clickPoints` + `subjectAlpha8`: trims skin/face/hair from the brushed/chip mark.
 * - Unmarked sentence: selects the named clothing region or hair directly.
 * - Non-person photos return `null` and stay 100% untouched.
 */
export function cutRecolorMaskForPerson(input: {
  readonly sample: PersonClassSample;
  readonly subjectAlpha8: Uint8Array | null;
  readonly clickPoints?: readonly PersonClassPoint[];
  readonly target: PersonRecolorTarget;
  readonly garmentRegion?: PersonGarmentRegion;
  readonly evidence: PersonClassEvidence;
  readonly refineEdge: RefineEdgeFn;
}): PersonRecolorCut | null {
  const { sample, subjectAlpha8, clickPoints = [], target, garmentRegion = 'any', evidence, refineEdge } = input;
  if (!evidence.hasPerson) return null;
  const { width: fullW, height: fullH } = sample;
  if (subjectAlpha8 && subjectAlpha8.length !== fullW * fullH) return null;

  if (target === 'hair') {
    const hair = buildPersonHairAlpha8(sample, evidence, refineEdge);
    if (!hair) return null;
    if (!subjectAlpha8) return { scopedSubject: hair, clampGuard: hair, allowMultiHue: true };
    const scoped = new Uint8Array(hair.length);
    let covered = 0;
    for (let i = 0; i < scoped.length; i += 1) {
      const v = Math.round((subjectAlpha8[i]! * hair[i]!) / 255);
      scoped[i] = v;
      if (v >= 64) covered += 1;
    }
    return covered >= 16 ? { scopedSubject: scoped, clampGuard: hair, allowMultiHue: true } : null;
  }

  const work = buildWorkPersonPlanes(sample, evidence, refineEdge, 'clothes');
  const { width, height, clothesMask, skinHairExclude, skinProb, faceProb, hairProb, clothesProb, accessoryProb, rgba } = work;
  const n = width * height;
  const workSubject = subjectAlpha8 ? downsampleAlpha8(subjectAlpha8, fullW, fullH, width, height) : null;

  // Unmarked clothing sentence ("make her dress green", "make his shirt navy", "make her hat blue").
  if (!workSubject) {
    const selected = selectUnmarkedGarmentAtWorkScale(work, garmentRegion);
    if (!selected) return null;
    const guardWork = new Uint8Array(n);
    let covered = 0;
    for (let i = 0; i < n; i += 1) {
      const g = Math.min(selected[i]!, 255 - skinHairExclude[i]!);
      guardWork[i] = g;
      if (g >= 64) covered += 1;
    }
    if (covered < 16) return null;
    const full = upsampleAlpha8Bilinear(guardWork, width, height, fullW, fullH);
    return { scopedSubject: full, clampGuard: full, allowMultiHue: true };
  }

  // Click-point garment isolation (1 click = 1 garment piece; Shift-clicks = union of all clicked pieces).
  const activeClicks = clickPoints
    .map((pt) => ({
      x: Math.min(width - 1, Math.max(0, Math.floor((pt.x * width) / fullW))),
      y: Math.min(height - 1, Math.max(0, Math.floor((pt.y * height) / fullH))),
    }))
    .filter((pt) => {
      // Keep points inside or right beside the current mark (drops points removed by Alt-click).
      for (let dy = -3; dy <= 3; dy += 1) for (let dx = -3; dx <= 3; dx += 1) {
        const nx = pt.x + dx, ny = pt.y + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height && workSubject[ny * width + nx]! >= 64) return true;
      }
      return false;
    });

  if (activeClicks.length > 0) {
    // Compute person vertical span and bare-leg skin reference once for footwear/headwear clicks.
    let personMinY = height, personMaxY = -1, clothesMaxY = -1, faceMinY = height, faceMaxY = -1;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const i = row + x;
        if (clothesMask[i]! >= 96 || skinHairExclude[i]! >= 128) {
          if (y < personMinY) personMinY = y;
          if (y > personMaxY) personMaxY = y;
        }
        if (clothesMask[i]! >= 96 && y > clothesMaxY) clothesMaxY = y;
        if (faceProb[i]! >= 0.40) { if (y < faceMinY) faceMinY = y; if (y > faceMaxY) faceMaxY = y; }
      }
    }
    const personH = Math.max(1, personMaxY - personMinY + 1);
    const solidClothes = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (clothesMask[i]! >= 80) solidClothes[i] = 1;
    const { labels: clothLabels } = labelComponents(solidClothes, width, height, 8);

    const scopedWork = new Uint8Array(n);
    const guardWork = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) guardWork[i] = 255 - skinHairExclude[i]!;
    let pickedPieces = 0;

    for (const pt of activeClicks) {
      let pCloth = 0, pSkin = 0, pHair = 0, pFace = 0, pAcc = 0, cnt = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const nx = pt.x + dx, ny = pt.y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const idx = ny * width + nx;
        pCloth += clothesProb[idx]!; pSkin += skinProb[idx]!; pHair += hairProb[idx]!; pFace += faceProb[idx]!; pAcc += accessoryProb[idx]!;
        cnt += 1;
      }
      pCloth /= Math.max(1, cnt); pSkin /= Math.max(1, cnt); pHair /= Math.max(1, cnt); pFace /= Math.max(1, cnt); pAcc /= Math.max(1, cnt);

      // 1. Click on clothing: take the connected clothing component, splitting vertically touching distinct garments (shirt vs trousers).
      if ((pCloth >= 0.25 && pCloth >= pSkin + pHair) || clothesMask[pt.y * width + pt.x]! >= 96) {
        let label = clothLabels[pt.y * width + pt.x]!;
        for (let r = 1; r <= 5 && !label; r += 1) {
          for (let dy = -r; dy <= r && !label; dy += 1) for (let dx = -r; dx <= r && !label; dx += 1) {
            const nx = pt.x + dx, ny = pt.y + dy;
            if (nx >= 0 && nx < width && ny >= 0 && ny < height) label = clothLabels[ny * width + nx]!;
          }
        }
        if (label) {
          const comp = new Uint8Array(n);
          for (let i = 0; i < n; i += 1) if (clothLabels[i] === label) comp[i] = 1;
          const piece = isolateGarmentSubpiece(rgba, width, height, comp, skinHairExclude, pt.x, pt.y);
          const expanded = dilate(piece, width, height, 2);
          for (let i = 0; i < n; i += 1) {
            if (expanded[i]) {
              const v = clothesMask[i]!;
              if (v > scopedWork[i]!) scopedWork[i] = v;
            }
          }
          pickedPieces += 1;
          continue;
        }
      }

      // 2. Click on footwear (bottom of person, below clothes) or headwear (above face): isolate compact piece without climbing onto bare skin.
      const inFootZone = pFace < 0.12 && pHair < 0.30 && (pt.y >= personMinY + personH * 0.78 || (clothesMaxY > 0 && pt.y > clothesMaxY + personH * 0.10));
      const inHeadZone = pFace < 0.12 && faceMinY < height && pt.y <= faceMinY + Math.max(8, (faceMaxY - faceMinY) * 0.35) && (pAcc >= 0.15 || pSkin < 0.25);
      if (inFootZone || inHeadZone) {
        // Measure adjacent bare leg/skin Lab above the foot click so shoe growth stops cleanly at the ankle.
        let avoidSkin: [number, number, number] | null = null;
        if (inFootZone) {
          const lab = new Float64Array(3);
          let aL = 0, aA = 0, aB = 0, aN = 0;
          const y0 = Math.max(0, pt.y - Math.round(personH * 0.18)), y1 = Math.max(0, pt.y - Math.round(personH * 0.05));
          const x0 = Math.max(0, pt.x - Math.round(personH * 0.06)), x1 = Math.min(width - 1, pt.x + Math.round(personH * 0.06));
          for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) {
            const idx = y * width + x;
            if (skinProb[idx]! >= 0.65 && clothesProb[idx]! < 0.15) {
              srgb8ToLabInto(rgba[idx * 4]!, rgba[idx * 4 + 1]!, rgba[idx * 4 + 2]!, lab);
              aL += lab[0]!; aA += lab[1]!; aB += lab[2]!; aN += 1;
            }
          }
          if (aN >= 6) avoidSkin = [aL / aN, aA / aN, aB / aN];
        }
        const piece = isolateClickedAccessoryPiece(work, pt.x, pt.y, Math.max(18, Math.round(personH * 0.13)), avoidSkin);
        if (piece) {
          const soft = softBlurAlpha8(Uint8Array.from(piece, (v) => (v ? 255 : 0)), width, height, 1);
          for (let i = 0; i < n; i += 1) {
            const v = soft[i]!;
            if (v > scopedWork[i]!) scopedWork[i] = v;
            if (v > guardWork[i]!) guardWork[i] = v;
          }
          pickedPieces += 1;
          continue;
        }
      }

      // 3. Click on a non-clothing object beside a person (e.g. bag, bicycle): keep its marked component minus skin/hair.
      if (pSkin + pHair < 0.35) {
        const markSolid = new Uint8Array(n);
        for (let i = 0; i < n; i += 1) if (workSubject[i]! >= 64 && skinHairExclude[i]! < 128) markSolid[i] = 1;
        const { labels: mLabels } = labelComponents(markSolid, width, height, 8);
        const label = mLabels[pt.y * width + pt.x]!;
        if (label) {
          for (let i = 0; i < n; i += 1) {
            if (mLabels[i] === label) {
              const v = Math.round((workSubject[i]! * guardWork[i]!) / 255);
              if (v > scopedWork[i]!) scopedWork[i] = v;
            }
          }
          pickedPieces += 1;
        }
      }
    }

    if (pickedPieces > 0) {
      let covered = 0;
      for (let i = 0; i < n; i += 1) if (scopedWork[i]! >= 64) covered += 1;
      if (covered >= 16) {
        // Clamp guard restricts paint strictly to the picked piece(s) + tiny margin and strictly excludes skin/hair.
        const pickedBin = new Uint8Array(n);
        for (let i = 0; i < n; i += 1) if (scopedWork[i]! >= 32) pickedBin[i] = 1;
        const reach = dilate(pickedBin, width, height, Math.max(2, Math.round(Math.max(width, height) / 400)));
        for (let i = 0; i < n; i += 1) if (!reach[i]) guardWork[i] = 0;
        return {
          scopedSubject: upsampleAlpha8Bilinear(scopedWork, width, height, fullW, fullH),
          clampGuard: upsampleAlpha8Bilinear(guardWork, width, height, fullW, fullH),
          allowMultiHue: true,
        };
      }
    }
  }

  // Fallback for brush marks, person-chip taps (no garment click point), or clicks that landed on face/skin:
  // remove skin, face, and hair ALWAYS; if the mark spans the whole person, narrow to their clothes inside the mark.
  let markPx = 0, skinHairInMark = 0, clothesInMark = 0;
  for (let i = 0; i < n; i += 1) {
    if (workSubject[i]! < 64) continue;
    markPx += 1;
    if (skinHairExclude[i]! >= 128) skinHairInMark += 1;
    if (clothesMask[i]! >= 96) clothesInMark += 1;
  }
  if (markPx === 0) return null;
  const wholePersonMark = skinHairInMark >= markPx * 0.20 && clothesInMark >= 16;
  const scopedWork = new Uint8Array(n);
  const guardWork = new Uint8Array(n);
  let kept = 0;
  for (let i = 0; i < n; i += 1) {
    const g = 255 - skinHairExclude[i]!;
    guardWork[i] = g;
    const base = wholePersonMark ? Math.min(workSubject[i]!, clothesMask[i]!) : workSubject[i]!;
    const v = Math.round((base * g) / 255);
    scopedWork[i] = v;
    if (v >= 64) kept += 1;
  }
  return {
    scopedSubject: upsampleAlpha8Bilinear(scopedWork, width, height, fullW, fullH),
    clampGuard: upsampleAlpha8Bilinear(guardWork, width, height, fullW, fullH),
    allowMultiHue: kept >= 16 && clothesInMark >= 16,
  };
}

/**
 * Fallback paint coverage for multi-hue garments or Shift-clicked multi-piece outfits (e.g. red dress + tan shoes)
 * when single-hue matching leaves a separate marked component unpainted (<25%). Strictly clamped by `clampGuard`.
 */
export function buildMultiPieceGarmentAlpha8(
  sample: PersonClassSample,
  scopedSubject: Uint8Array,
  clampGuard: Uint8Array,
  existingAlpha8: Uint8Array | null,
): { readonly alpha8: Uint8Array; readonly litLuma: number } | null {
  const { width, height, data } = sample;
  const n = width * height;
  if (scopedSubject.length !== n || clampGuard.length !== n) return null;

  const out = existingAlpha8 ? existingAlpha8.slice() : new Uint8Array(n);
  const includeAll = existingAlpha8 === null;
  const addMask = new Uint8Array(n);

  if (!includeAll && existingAlpha8) {
    // Use a 512 px grid with a 1-cell minimum so small Shift-clicked pieces (like shoes on a full-body photo) are never dropped.
    const scale = Math.min(1, 512 / Math.max(width, height));
    const gw = Math.max(1, Math.round(width * scale)), gh = Math.max(1, Math.round(height * scale));
    const grid = new Uint8Array(gw * gh);
    const painted = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y += 1) {
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / gh)) * width;
      for (let x = 0; x < gw; x += 1) {
        const si = sy + Math.min(width - 1, Math.floor(((x + 0.5) * width) / gw));
        if (scopedSubject[si]! >= 64 && clampGuard[si]! >= 64) grid[y * gw + x] = 1;
        if (existingAlpha8[si]! >= 64) painted[y * gw + x] = 1;
      }
    }
    const { labels, components } = labelComponents(grid, gw, gh, 8);
    if (components.length < 2) return null;
    const totalByComp = new Int32Array(components.length + 1);
    const paintByComp = new Int32Array(components.length + 1);
    for (let i = 0; i < labels.length; i += 1) {
      const id = labels[i]!;
      if (!id) continue;
      totalByComp[id]! += 1;
      if (painted[i]) paintByComp[id]! += 1;
    }
    const unpainted = new Set<number>();
    for (const c of components) {
      if (c.pixels >= 1 && paintByComp[c.id]! < totalByComp[c.id]! * 0.25) unpainted.add(c.id);
    }
    if (unpainted.size === 0) return null;
    for (let y = 0; y < height; y += 1) {
      const gyRow = Math.min(gh - 1, Math.floor(((y + 0.5) * gh) / height)) * gw;
      for (let x = 0; x < width; x += 1) {
        const id = labels[gyRow + Math.min(gw - 1, Math.floor(((x + 0.5) * gw) / width))]!;
        if (unpainted.has(id)) addMask[y * width + x] = 1;
      }
    }
  }

  const hist = new Float64Array(256);
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    if (!includeAll && !addMask[i]) {
      if (out[i]! > 0) {
        hist[Math.min(255, Math.round(srgbLuma709(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!)))]! += out[i]!;
        total += out[i]!;
      }
      continue;
    }
    if (data[i * 4 + 3] === 0) continue;
    const base = Math.round((scopedSubject[i]! * clampGuard[i]!) / 255);
    if (base === 0) continue;
    const luma = srgbLuma709(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
    const glareFade = luma > 238 ? Math.max(0, (252 - luma) / 14) : 1;
    const v = Math.round(base * glareFade);
    if (v > out[i]!) out[i] = v;
    if (out[i]! > 0) {
      hist[Math.min(255, Math.round(luma))]! += out[i]!;
      total += out[i]!;
    }
  }
  if (total < 16 * 255) return null;
  let seen = 0, litLuma = 180;
  for (let level = 0; level < 256; level += 1) {
    seen += hist[level]!;
    if (seen >= total * 0.85) { litLuma = level; break; }
  }
  return { alpha8: out, litLuma: Math.max(24, litLuma) };
}
