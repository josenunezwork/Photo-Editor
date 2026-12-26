import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { srgb8ToLabInto, srgbLuma709 } from '@/lib/marketplace/color';
import { dilate, labelComponents } from '@/lib/marketplace/morphology';
import type { SubjectCutoutImage, SubjectCutoutRefineGrid } from './subjectCutoutRefinement';

/**
 * Person clothing and hair segmentation for Ask's Recolor and hair-tone wishes, driven by the bundled
 * 6-class `selfie_multiclass_256x256.tflite` model (0=background, 1=hair, 2=body-skin, 3=face-skin,
 * 4=clothes, 5=others) and refined along fabric/skin and hair/forehead edges by Refine Edge's own
 * `refineSubjectCutout`.
 *
 * Non-people (shoes, mugs, food, animals, furniture) never pass `hasPerson` corroboration and return
 * untouched. Wishes that undress or modify a body are explicitly refused: color and tone only.
 */

export type PersonRecolorTarget = 'clothes' | 'hair';
export type PersonGarmentRegion = 'any' | 'upper' | 'lower' | 'head' | 'feet';

export interface PersonClassBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PersonClassCrop extends PersonClassBox {
  /** Raw 256×256×6 logits for the aspect-fit letterboxed crop. */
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
/** Refine Edge runs at native pixels up to this long edge; larger (12–24 MP) photos refine here and upsample cleanly. */
const REFINE_WORK_MAX_EDGE = 2048;

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const clampByte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

interface Letterbox {
  readonly resizedWidth: number;
  readonly resizedHeight: number;
  readonly padLeft: number;
  readonly padTop: number;
}

function letterboxFor(width: number, height: number): Letterbox {
  const scale = Math.min(MODEL_SIDE / Math.max(1, width), MODEL_SIDE / Math.max(1, height));
  const resizedWidth = Math.max(1, Math.min(MODEL_SIDE, Math.round(width * scale)));
  const resizedHeight = Math.max(1, Math.min(MODEL_SIDE, Math.round(height * scale)));
  return {
    resizedWidth,
    resizedHeight,
    padLeft: Math.floor((MODEL_SIDE - resizedWidth) / 2),
    padTop: Math.floor((MODEL_SIDE - resizedHeight) / 2),
  };
}

/** Aspect-fit bilinear letterbox of `box` from `sample` into a 256×256 RGBA buffer for `classScores`. */
export function letterboxCropToRgba256(sample: PersonClassSample, box: PersonClassBox): Uint8Array {
  const { width, height, data } = sample;
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(box.x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(box.y)));
  const cw = Math.max(1, Math.min(width - x0, Math.round(box.width)));
  const ch = Math.max(1, Math.min(height - y0, Math.round(box.height)));
  const { resizedWidth, resizedHeight, padLeft, padTop } = letterboxFor(cw, ch);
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
  readonly box: Letterbox;
  readonly hair: Float32Array;
  readonly skin: Float32Array;
  readonly face: Float32Array;
  readonly clothes: Float32Array;
  readonly accessory: Float32Array;
  readonly hasPerson: boolean;
  readonly personBox: PersonClassBox | null;
}

/** Softmaxes 256×256×6 logits and checks whether a corroborated person (not a mug, shoe, headphone, food, or pet) is present. */
export function analysePersonClassCrop(crop: PersonClassCrop): CropProbabilities {
  const { logits } = crop;
  const box = letterboxFor(crop.width, crop.height);
  const hair = new Float32Array(MODEL_CELLS);
  const skin = new Float32Array(MODEL_CELLS);
  const face = new Float32Array(MODEL_CELLS);
  const clothes = new Float32Array(MODEL_CELLS);
  const accessory = new Float32Array(MODEL_CELLS);
  if (logits.length !== MODEL_CELLS * CLASSES) {
    return { crop, box, hair, skin, face, clothes, accessory, hasPerson: false, personBox: null };
  }
  const { padLeft, padTop, resizedWidth, resizedHeight } = box;
  const validArea = Math.max(1, resizedWidth * resizedHeight);
  let faceCells = 0, facePeak = 0, skinCells = 0, skinPeak = 0, skinYSum = 0;
  let hairCells = 0, hairPeak = 0, hairYSum = 0;
  let clothesCells = 0, clothesPeak = 0, clothesYSum = 0;
  let minX = MODEL_SIDE, minY = MODEL_SIDE, maxX = -1, maxY = -1;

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
      const pHair = e1 * inv;
      const pBody = e2 * inv;
      const pFace = e3 * inv;
      const pSkin = pBody + pFace;
      const pCloth = e4 * inv;
      const pAcc = e5 * inv;
      hair[idx] = pHair;
      skin[idx] = pSkin;
      face[idx] = pFace;
      clothes[idx] = pCloth;
      accessory[idx] = pAcc;
      if (pFace >= 0.35) { faceCells += 1; if (pFace > facePeak) facePeak = pFace; }
      if (pSkin >= 0.35) { skinCells += 1; skinYSum += y; if (pSkin > skinPeak) skinPeak = pSkin; }
      if (pHair >= 0.35) { hairCells += 1; hairYSum += y; if (pHair > hairPeak) hairPeak = pHair; }
      const pWear = pCloth + pAcc;
      if (pWear >= 0.35) { clothesCells += 1; clothesYSum += y; if (pWear > clothesPeak) clothesPeak = pWear; }
      if (pHair + pSkin + pWear >= 0.35) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  // Non-person false positives (shoes → clothes alone, clay mugs → body-skin alone, headphones → face-skin alone,
  // golden retrievers → huge hair with tiny clothes/face) never satisfy corroborated multi-part person evidence.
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
    && hairCells >= minFace && hairPeak >= 0.65
    && clothesCells >= minPart && clothesPeak >= 0.65
    && (clothesCells >= hairCells * 1.5 || (clothesCells >= hairCells * 0.5 && skinPeak >= 0.55))
    && hairMeanY < clothesMeanY;
  const hasSkinAndClothes = !looksLikeFurryAnimal
    && skinCells >= minPart && skinPeak >= 0.65
    && clothesCells >= minTorso && clothesPeak >= 0.65;
  // Person seen from behind under a hat/umbrella: strong clothes region with head/neck skin or hair strictly above its center.
  const hasBackViewPerson = !looksLikeFurryAnimal
    && clothesCells >= Math.max(36, Math.ceil(validArea * 0.12)) && clothesPeak >= 0.90
    && ((skinCells >= 5 && skinPeak >= 0.55 && skinMeanY < clothesMeanY - resizedHeight * 0.06)
      || (hairCells >= 5 && hairPeak >= 0.55 && hairMeanY < clothesMeanY - resizedHeight * 0.06));
  const hasPerson = hasFaceCorroborated || hasHairAndClothes || hasSkinAndClothes || hasBackViewPerson;

  let personBox: PersonClassBox | null = null;
  if (maxX >= minX && maxY >= minY && (hasPerson || faceCells >= minFace || (clothesCells >= minPart && clothesPeak >= 0.70))) {
    const bx = crop.x + ((minX - padLeft) / resizedWidth) * crop.width;
    const by = crop.y + ((minY - padTop) / resizedHeight) * crop.height;
    const bw = ((maxX - minX + 1) / resizedWidth) * crop.width;
    const bh = ((maxY - minY + 1) / resizedHeight) * crop.height;
    const pad = Math.max(bw, bh) * 0.35;
    const left = Math.max(0, Math.floor(bx - pad));
    const top = Math.max(0, Math.floor(by - pad));
    const right = Math.min(crop.x + crop.width, Math.ceil(bx + bw + pad));
    const bottom = Math.min(crop.y + crop.height, Math.ceil(by + bh + pad));
    personBox = { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
  }
  return { crop, box, hair, skin, face, clothes, accessory, hasPerson, personBox };
}

function samplePlaneBilinear(plane: Float32Array, crop: PersonClassCrop, box: Letterbox, x: number, y: number): number {
  const mx = Math.max(box.padLeft, Math.min(box.padLeft + box.resizedWidth - 1, box.padLeft + ((x - crop.x + 0.5) * box.resizedWidth) / crop.width - 0.5));
  const my = Math.max(box.padTop, Math.min(box.padTop + box.resizedHeight - 1, box.padTop + ((y - crop.y + 0.5) * box.resizedHeight) / crop.height - 0.5));
  const x0 = Math.floor(mx), x1 = Math.min(MODEL_SIDE - 1, x0 + 1), fx = mx - x0;
  const y0 = Math.floor(my), y1 = Math.min(MODEL_SIDE - 1, y0 + 1), fy = my - y0;
  const r0 = y0 * MODEL_SIDE, r1 = y1 * MODEL_SIDE;
  const top = plane[r0 + x0]! * (1 - fx) + plane[r0 + x1]! * fx;
  const bot = plane[r1 + x0]! * (1 - fx) + plane[r1 + x1]! * fx;
  return top * (1 - fy) + bot * fy;
}

/** Fast fingerprint of a sample so repeat clicks and Recolor on the same photo skip re-inference. */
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

/** Runs 1 whole pass + at most 1 zoomed pass on a distant person or clicked region; cached per photo. */
export async function resolvePersonEvidence(
  sample: PersonClassSample,
  runClasses: RunPeopleClassesFn,
  signal: AbortSignal,
  focusBox?: PersonClassBox | null,
): Promise<PersonClassEvidence> {
  const baseKey = sampleFingerprint(sample);
  const focusKey = focusBox
    ? `${baseKey}|${Math.round(focusBox.x / 16)}:${Math.round(focusBox.y / 16)}:${Math.round(focusBox.width / 16)}:${Math.round(focusBox.height / 16)}`
    : baseKey;
  const cached = evidenceCache.get(focusKey) ?? (!focusBox ? evidenceCache.get(baseKey) : undefined);
  if (cached) return cached;

  const { width, height } = sample;
  const wholeExisting = evidenceCache.get(baseKey)?.whole;
  const wholeBox: PersonClassBox = { x: 0, y: 0, width, height };
  const wholeLogits = wholeExisting ? wholeExisting.logits : await runClasses(letterboxCropToRgba256(sample, wholeBox), signal);
  const whole: PersonClassCrop = { ...wholeBox, logits: wholeLogits };
  const wholeInfo = analysePersonClassCrop(whole);

  let detail: PersonClassCrop | null = null;
  let detailHasPerson = false;
  const detailBox = (() => {
    const areaRatio = wholeInfo.personBox ? (wholeInfo.personBox.width * wholeInfo.personBox.height) / (width * height) : 1;
    if (focusBox && focusBox.width * focusBox.height < width * height * 0.48) {
      const cx = focusBox.x + focusBox.width / 2;
      const cy = focusBox.y + focusBox.height / 2;
      // If whole-frame already located a tight candidate containing the click (e.g. distant hiker on alpine rock),
      // keep that tighter box instead of zooming back out to a wide click box.
      if (
        wholeInfo.personBox
        && areaRatio < 0.25
        && cx >= wholeInfo.personBox.x && cx <= wholeInfo.personBox.x + wholeInfo.personBox.width
        && cy >= wholeInfo.personBox.y && cy <= wholeInfo.personBox.y + wholeInfo.personBox.height
        && wholeInfo.personBox.width * wholeInfo.personBox.height < focusBox.width * focusBox.height
      ) {
        return wholeInfo.personBox;
      }
      const side = Math.max(focusBox.width, focusBox.height, Math.max(width, height) * 0.22);
      const x = Math.max(0, Math.min(width - 1, Math.floor(cx - side / 2)));
      const y = Math.max(0, Math.min(height - 1, Math.floor(cy - side / 2)));
      const cw = Math.min(width - x, Math.ceil(side));
      const ch = Math.min(height - y, Math.ceil(side));
      return cw * ch < width * height * 0.65 ? { x, y, width: cw, height: ch } : null;
    }
    // Zoom into a confirmed small person (e.g. woman on beach) or a tiny uncorroborated distant candidate (e.g. hiker on rock).
    if (wholeInfo.personBox && (wholeInfo.hasPerson ? areaRatio < 0.58 : areaRatio < 0.15)) {
      return wholeInfo.personBox;
    }
    return null;
  })();

  if (detailBox && !signal.aborted) {
    const detailLogits = await runClasses(letterboxCropToRgba256(sample, detailBox), signal);
    const crop: PersonClassCrop = { ...detailBox, logits: detailLogits };
    const info = analysePersonClassCrop(crop);
    if (info.hasPerson || wholeInfo.hasPerson) {
      detail = crop;
      detailHasPerson = info.hasPerson;
    }
  }

  const evidence: PersonClassEvidence = {
    width,
    height,
    hasPerson: wholeInfo.hasPerson || detailHasPerson,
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

export interface RefinedPersonMasks {
  /** 255 on refined skin + face + hair (must never take clothing color), 0 elsewhere. */
  readonly skinHairExclude: Uint8Array;
  /** 255 on refined clothes (+ non-face accessories when included), strictly 0 on skin, face, and hair. */
  readonly clothesMask: Uint8Array;
  /** 255 on refined hair, softly feathered at the hairline and strictly 0 on skin/face/clothes. */
  readonly hairMask: Uint8Array;
  /** Raw upsampled class probabilities (0..1) for click/garment checks. */
  readonly skinProb: Float32Array;
  readonly hairProb: Float32Array;
  readonly clothesProb: Float32Array;
}

/** Smooth soft feather (separable box blur) for hairline edges. */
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

function upsampleFloatBilinear(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  if (sw === dw && sh === dh) return src;
  const out = new Float32Array(dw * dh);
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
      out[dstRow + x] = top * (1 - fy) + bot * fy;
    }
  }
  return out;
}

/**
 * Builds pixel-accurate clothing, hair, and skin+hair exclusion masks using Refine Edge's own
 * `refineSubjectCutout` at the shirt/neck, sleeve/arm, and hair/forehead boundaries.
 */
export function buildRefinedPersonMasks(
  sample: PersonClassSample,
  evidence: PersonClassEvidence,
  refineEdge: RefineEdgeFn,
  mode: 'clothes' | 'hair' | 'both' = 'both',
  includeAccessories = false,
): RefinedPersonMasks {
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

  const dx0 = detail ? detail.crop.x : 0;
  const dy0 = detail ? detail.crop.y : 0;
  const dx1 = detail ? dx0 + detail.crop.width : 0;
  const dy1 = detail ? dy0 + detail.crop.height : 0;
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
        const bx = Math.min(1, Math.min(sx - dx0, dx1 - sx) / marginX);
        const by = Math.min(1, Math.min(sy - dy0, dy1 - sy) / marginY);
        const blend = Math.min(bx, by);
        if (blend > 0) {
          pHair += (samplePlaneBilinear(detail.hair, detail.crop, detail.box, sx, sy) - pHair) * blend;
          pSkin += (samplePlaneBilinear(detail.skin, detail.crop, detail.box, sx, sy) - pSkin) * blend;
          pFace += (samplePlaneBilinear(detail.face, detail.crop, detail.box, sx, sy) - pFace) * blend;
          pCloth += (samplePlaneBilinear(detail.clothes, detail.crop, detail.box, sx, sy) - pCloth) * blend;
          pAcc += (samplePlaneBilinear(detail.accessory, detail.crop, detail.box, sx, sy) - pAcc) * blend;
        }
      }
      const i = row + x;
      hairProb[i] = pHair;
      skinProb[i] = pSkin;
      faceProb[i] = pFace;
      // Only include class-5 accessories (hats, scarves, ties) when requested and clear of face skin (never eyeglasses/earrings).
      clothesProb[i] = includeAccessories && pFace < 0.15 ? pCloth + pAcc : pCloth;
    }
  }

  const longSide = Math.max(width, height);
  // Smaller people in wide scenes (using a zoomed detail crop) have narrow sleeves and collars that need a finer Refine Edge grid.
  const spacing = Math.max(2, Math.round(longSide / (evidence.detail ? 560 : 380)));
  const grid: SubjectCutoutRefineGrid = {
    width: Math.max(1, Math.min(width, Math.ceil(width / spacing))),
    height: Math.max(1, Math.min(height, Math.ceil(height / spacing))),
  };
  const img: SubjectCutoutImage = { width, height, rgba };
  const padRadius = Math.max(1, Math.round(longSide / 1800));

  let skinHairExcludeWork: Uint8Array = new Uint8Array(n);
  let clothesMaskWork: Uint8Array = new Uint8Array(n);
  let hairMaskWork: Uint8Array = new Uint8Array(n);

  if (mode === 'clothes' || mode === 'both') {
    const skinHairSeed = new Uint8Array(n);
    const clothesSeed = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      const s = skinProb[i]!, h = hairProb[i]!, c = clothesProb[i]!;
      const sh = s + h;
      // Competitive seeds keep narrow sleeves/collars beside bare arms/neck cleanly in `clothes` while
      // letting Refine Edge snap strictly to the pixel boundary between skin/hair and fabric.
      skinHairSeed[i] = clampByte(255 * clamp01((sh - 0.24) / 0.36) * clamp01((sh - c + 0.14) / 0.28));
      clothesSeed[i] = clampByte(255 * clamp01((c - 0.18) / 0.38) * clamp01((c - sh + 0.14) / 0.28));
    }
    const skinHairRefined = refineEdge(img, skinHairSeed, grid);
    const clothesRefined = refineEdge(img, clothesSeed, grid);
    // 1 px safety pad around confident refined skin prevents a single-pixel fringe on neck/jaw/arms at 200% zoom
    // without eating into narrow collars or sleeves.
    const refinedSkinCore = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (skinHairRefined[i]! >= 210 && (skinProb[i]! >= 0.42 || faceProb[i]! >= 0.35) && clothesProb[i]! < 0.22) {
        refinedSkinCore[i] = 1;
      }
    }
    const skinPad = dilate(refinedSkinCore, width, height, padRadius);
    for (let i = 0; i < n; i += 1) {
      const sh = skinPad[i] ? 255 : skinHairRefined[i]!;
      skinHairExcludeWork[i] = sh;
      clothesMaskWork[i] = Math.round((clothesRefined[i]! * (255 - sh)) / 255);
    }
  }

  if (mode === 'hair' || mode === 'both') {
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
    // Soft hairline transition while remaining strictly 0 on forehead, temple, ear, and neck skin.
    const hairSoft = softBlurAlpha8(hairRaw, width, height, Math.max(1, Math.round(longSide / 650)));
    for (let i = 0; i < n; i += 1) {
      const skinHold = Math.max(skinOnlyRefined[i]!, skinPad[i] ? 255 : 0);
      hairMaskWork[i] = Math.round((hairSoft[i]! * (255 - skinHold)) / 255);
    }
  }

  if (scale < 1) {
    skinHairExcludeWork = upsampleAlpha8Bilinear(skinHairExcludeWork, width, height, fullW, fullH);
    clothesMaskWork = upsampleAlpha8Bilinear(clothesMaskWork, width, height, fullW, fullH);
    hairMaskWork = upsampleAlpha8Bilinear(hairMaskWork, width, height, fullW, fullH);
  }
  return {
    skinHairExclude: skinHairExcludeWork,
    clothesMask: clothesMaskWork,
    hairMask: hairMaskWork,
    skinProb: scale < 1 ? upsampleFloatBilinear(skinProb, width, height, fullW, fullH) : skinProb,
    hairProb: scale < 1 ? upsampleFloatBilinear(hairProb, width, height, fullW, fullH) : hairProb,
    clothesProb: scale < 1 ? upsampleFloatBilinear(clothesProb, width, height, fullW, fullH) : clothesProb,
  };
}

/** Fills small interior print/polka-dot/button holes inside a binary garment piece without entering excluded pixels. */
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

/**
 * Splits two touching garments of different colours (e.g. shirt + trousers) inside a connected clothing component
 * while keeping a single shaded or patterned garment (e.g. linen shirt, polka-dot dress) intact.
 */
function isolateGarmentSubpiece(
  sample: PersonClassSample,
  component: Uint8Array,
  excluded: Uint8Array,
  seedX: number,
  seedY: number,
): Uint8Array {
  const { width, height, data } = sample;
  const scale = Math.min(1, 256 / Math.max(width, height));
  const gw = Math.max(1, Math.round(width * scale));
  const gh = Math.max(1, Math.round(height * scale));
  const gn = gw * gh;
  const gComp = new Uint8Array(gn);
  const gExcl = new Uint8Array(gn);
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
      srgb8ToLabInto(data[si * 4]!, data[si * 4 + 1]!, data[si * 4 + 2]!, lab);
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

  // Average seed colour over a 3×3 patch inside the component to resist fabric weave / polka dots.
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
  piece[start] = 1;
  queue[tail++] = start;
  // Weight lightness softly so shadows and folds across one shirt (e.g. lit vs shaded side of a linen shirt)
  // never split one garment in half, while distinct-hue or neutral-vs-chromatic garments (shirt vs trousers) still split cleanly.
  const seedChroma = Math.hypot(sA, sB);
  const lWeight = seedChroma >= 12 ? 0.32 : 0.72;
  const STEP_DE = 14, SEED_DE = 32;
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % gw, cy = (cur - cx) / gw;
    const cL = gL[cur]!, cA = gA[cur]!, cB = gB[cur]!;
    for (const next of [cx > 0 ? cur - 1 : -1, cx + 1 < gw ? cur + 1 : -1, cy > 0 ? cur - gw : -1, cy + 1 < gh ? cur + gw : -1]) {
      if (next < 0 || !gComp[next] || piece[next]) continue;
      if (Math.hypot((gL[next]! - cL) * lWeight, gA[next]! - cA, gB[next]! - cB) > STEP_DE) continue;
      if (Math.hypot((gL[next]! - sL) * lWeight, gA[next]! - sA, gB[next]! - sB) > SEED_DE) continue;
      piece[next] = 1;
      queue[tail++] = next;
    }
  }
  const filled = fillGarmentHoles(piece, gExcl, gw, gh, Math.max(12, Math.round(compCount * 0.03)));
  let inCount = 0, outCount = 0;
  let inL = 0, inA = 0, inB = 0, outL = 0, outA = 0, outB = 0;
  let inX = 0, inY = 0, outX = 0, outY = 0;
  for (let i = 0; i < gn; i += 1) {
    if (!gComp[i]) continue;
    const x = i % gw, y = (i - x) / gw;
    if (filled[i]) { inCount += 1; inL += gL[i]!; inA += gA[i]!; inB += gB[i]!; inX += x; inY += y; }
    else { outCount += 1; outL += gL[i]!; outA += gA[i]!; outB += gB[i]!; outX += x; outY += y; }
  }
  const share = inCount / compCount;
  if (share < 0.14 || share > 0.84 || outCount < 20) return component;
  // Touching garments on a person stack vertically (shirt above skirt/trousers), never left-half vs right-half of one torso.
  const dyMean = Math.abs(inY / inCount - outY / outCount);
  const dxMean = Math.abs(inX / inCount - outX / outCount);
  if (dyMean < dxMean * 1.1) return component;
  const dL = inL / inCount - outL / outCount;
  const dA = inA / inCount - outA / outCount;
  const dB = inB / inCount - outB / outCount;
  const chromaSep = Math.hypot(dA, dB);
  const bothNeutral = Math.hypot(inA / inCount, inB / inCount) < 10 && Math.hypot(outA / outCount, outB / outCount) < 10;
  if (bothNeutral ? Math.abs(dL) < 28 : chromaSep < 22) return component;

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

export interface PickPersonClothingOutcome {
  /** Document-sized 0..1 mask of the clicked garment piece, or `null` if click was not directly on clothing. */
  readonly clothingMask: Float32Array | null;
  /** Sample-sized 0..255 skin+hair exclusion mask when the click landed off skin/hair (e.g. shoes/bag beside a person). */
  readonly skinHairExclude: Uint8Array | null;
}

/**
 * Single-pass helper for workers: runs `buildRefinedPersonMasks` once and either isolates the clicked clothing piece
 * directly at document size, or returns `skinHairExclude` when the click landed off skin/hair so the caller can trim
 * `baseMask` without transferring a full-size float mask into the worker.
 */
export function pickClickedPersonClothingOrExclude(input: {
  readonly sample: PersonClassSample;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly evidence: PersonClassEvidence;
  readonly refineEdge: RefineEdgeFn;
}): PickPersonClothingOutcome | null {
  const { sample, docWidth, docHeight, docX, docY, evidence, refineEdge } = input;
  if (!evidence.hasPerson || docWidth < 1 || docHeight < 1) return null;
  const { width, height } = sample;
  const sx = Math.min(width - 1, Math.max(0, Math.floor((docX * width) / docWidth)));
  const sy = Math.min(height - 1, Math.max(0, Math.floor((docY * height) / docHeight)));
  const masks = buildRefinedPersonMasks(sample, evidence, refineEdge, 'clothes', true);

  let pCloth = 0, pSkin = 0, pHair = 0, nPatch = 0;
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    const nx = sx + dx, ny = sy + dy;
    if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
    const idx = ny * width + nx;
    pCloth += masks.clothesProb[idx]!;
    pSkin += masks.skinProb[idx]!;
    pHair += masks.hairProb[idx]!;
    nPatch += 1;
  }
  pCloth /= Math.max(1, nPatch);
  pSkin /= Math.max(1, nPatch);
  pHair /= Math.max(1, nPatch);

  if ((pCloth >= 0.28 && pCloth >= pSkin + pHair) || masks.clothesMask[sy * width + sx]! >= 96) {
    const solid = new Uint8Array(width * height);
    for (let i = 0; i < solid.length; i += 1) if (masks.clothesMask[i]! >= 80) solid[i] = 1;
    const { labels } = labelComponents(solid, width, height, 8);
    let targetLabel = labels[sy * width + sx]!;
    if (!targetLabel) {
      for (let r = 1; r <= 5 && !targetLabel; r += 1) {
        for (let dy = -r; dy <= r && !targetLabel; dy += 1) for (let dx = -r; dx <= r && !targetLabel; dx += 1) {
          const nx = sx + dx, ny = sy + dy;
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) targetLabel = labels[ny * width + nx]!;
        }
      }
    }
    if (targetLabel) {
      const comp = new Uint8Array(width * height);
      for (let i = 0; i < comp.length; i += 1) if (labels[i] === targetLabel) comp[i] = 1;
      const piece = isolateGarmentSubpiece(sample, comp, masks.skinHairExclude, sx, sy);
      const pieceExpanded = dilate(piece, width, height, 2);
      const workMask = new Float32Array(width * height);
      let count = 0;
      for (let i = 0; i < workMask.length; i += 1) {
        if (!pieceExpanded[i]) continue;
        const w = masks.clothesMask[i]! / 255;
        if (w > 0.01) { workMask[i] = w; count += 1; }
      }
      if (count >= 16) {
        return { clothingMask: upsampleFloatBilinear(workMask, width, height, docWidth, docHeight), skinHairExclude: null };
      }
    }
  }

  if (pSkin + pHair < 0.35) {
    return { clothingMask: null, skinHairExclude: masks.skinHairExclude };
  }
  return null;
}

/** Trims skin/face/hair overlap out of a document-sized float mask using a sample-sized `skinHairExclude` byte mask. */
export function trimMaskWithSkinHairExclude(
  baseMask: Float32Array,
  docWidth: number,
  docHeight: number,
  skinHairExclude: Uint8Array,
  sampleWidth: number,
  sampleHeight: number,
): Float32Array | null {
  if (baseMask.length !== docWidth * docHeight || skinHairExclude.length !== sampleWidth * sampleHeight) return null;
  let overlap = 0, total = 0;
  const out = new Float32Array(docWidth * docHeight);
  const sxMap = new Int32Array(docWidth);
  for (let x = 0; x < docWidth; x += 1) sxMap[x] = Math.min(sampleWidth - 1, Math.floor(((x + 0.5) * sampleWidth) / docWidth));
  for (let y = 0; y < docHeight; y += 1) {
    const mRow = Math.min(sampleHeight - 1, Math.floor(((y + 0.5) * sampleHeight) / docHeight)) * sampleWidth;
    const dRow = y * docWidth;
    for (let x = 0; x < docWidth; x += 1) {
      const v = baseMask[dRow + x]!;
      if (v <= 0) continue;
      total += 1;
      const ex = skinHairExclude[mRow + sxMap[x]!]!;
      if (ex > 0) overlap += 1;
      out[dRow + x] = (v * (255 - ex)) / 255;
    }
  }
  return overlap > 0 && total - overlap >= 16 ? out : null;
}

/**
 * Cuts a clicked mark on a photo with a confirmed person to the single piece of clothing under the pointer
 * (shirt, skirt, trousers, dress, hat, shoes), strictly excluding skin, face, and hair. Returns `null` when
 * no person is present or the click landed on skin/face/hair (so the original mark stays intact).
 */
export function pickClickedPersonClothingMask(input: {
  readonly sample: PersonClassSample;
  readonly baseMask: Float32Array;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly evidence: PersonClassEvidence;
  readonly refineEdge: RefineEdgeFn;
}): Float32Array | null {
  const { sample, baseMask, docWidth, docHeight } = input;
  if (baseMask.length !== docWidth * docHeight) return null;
  const outcome = pickClickedPersonClothingOrExclude(input);
  if (!outcome) return null;
  if (outcome.clothingMask) return outcome.clothingMask;
  if (outcome.skinHairExclude) {
    return trimMaskWithSkinHairExclude(baseMask, docWidth, docHeight, outcome.skinHairExclude, sample.width, sample.height);
  }
  return null;
}

/** Narrows a person's `clothesMask` to upper or lower garment for unmarked sentences like "make his shirt blue". */
function selectGarmentByRegion(
  sample: PersonClassSample,
  clothesMask: Uint8Array,
  excluded: Uint8Array,
  region: PersonGarmentRegion,
): Uint8Array {
  if (region === 'any' || region === 'head' || region === 'feet') return clothesMask;
  const { width, height } = sample;
  let minY = height, maxY = -1;
  const solid = new Uint8Array(width * height);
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
  const piece = isolateGarmentSubpiece(sample, solid, excluded, Math.round(sumX / countX), targetY);
  const expanded = dilate(piece, width, height, 2);
  const out = new Uint8Array(clothesMask.length);
  for (let i = 0; i < out.length; i += 1) if (expanded[i]) out[i] = clothesMask[i]!;
  return out;
}

export interface PersonRecolorCut {
  /** Input scope handed to `prepareSubjectRecolor` (skin/hair already excluded for clothes; skin/clothes excluded for hair). */
  readonly scopedSubject: Uint8Array;
  /** Hard post-recolor guard clamped onto `prepared.alpha8` so `markedPaintCoverage` can never leak onto skin/hair. */
  readonly clampGuard: Uint8Array;
  /** True when multi-hue garments or Shift-clicked multi-piece clothes may use luma-based completion. */
  readonly allowMultiHue: boolean;
}

/**
 * Cuts a Recolor scope using the refined person model:
 * - For `clothes`: removes skin, face, and hair ALWAYS (even if the user marked the whole person).
 * - For `hair`: isolates hair softly and strictly excludes forehead/neck/face skin and clothes.
 * - Returns `null` when no person is detected (non-person photos stay 100% unchanged).
 */
export function cutRecolorMaskForPerson(input: {
  readonly sample: PersonClassSample;
  readonly subjectAlpha8: Uint8Array | null;
  readonly target: PersonRecolorTarget;
  readonly garmentRegion?: PersonGarmentRegion;
  readonly evidence: PersonClassEvidence;
  readonly refineEdge: RefineEdgeFn;
}): PersonRecolorCut | null {
  const { sample, subjectAlpha8, target, garmentRegion = 'any', evidence, refineEdge } = input;
  if (!evidence.hasPerson) return null;
  const { width, height } = sample;
  const n = width * height;
  if (subjectAlpha8 && subjectAlpha8.length !== n) return null;

  const includeAccessories = target === 'clothes' && (garmentRegion === 'head' || subjectAlpha8 !== null);
  const masks = buildRefinedPersonMasks(sample, evidence, refineEdge, target === 'hair' ? 'hair' : 'clothes', includeAccessories);

  if (target === 'hair') {
    const scoped = new Uint8Array(n);
    const guard = masks.hairMask;
    let covered = 0;
    for (let i = 0; i < n; i += 1) {
      const v = subjectAlpha8 ? Math.round((subjectAlpha8[i]! * guard[i]!) / 255) : guard[i]!;
      scoped[i] = v;
      if (v >= 64) covered += 1;
    }
    if (covered < 16) return null;
    return { scopedSubject: scoped, clampGuard: guard, allowMultiHue: true };
  }

  const clampGuard = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) clampGuard[i] = 255 - masks.skinHairExclude[i]!;

  // Unmarked clothing sentence ("make her dress green"): use the refined clothing mask directly.
  if (!subjectAlpha8) {
    const clothes = selectGarmentByRegion(sample, masks.clothesMask, masks.skinHairExclude, garmentRegion);
    let covered = 0;
    for (let i = 0; i < n; i += 1) if (clothes[i]! >= 64) covered += 1;
    if (covered < 16) return null;
    const guard = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) guard[i] = Math.min(clothes[i]!, clampGuard[i]!);
    return { scopedSubject: clothes, clampGuard: guard, allowMultiHue: true };
  }

  // Marked area on a person photo: measure how much of the mark covers skin/hair vs clothes.
  let markPx = 0, skinHairInMark = 0, clothesInMark = 0;
  for (let i = 0; i < n; i += 1) {
    if (subjectAlpha8[i]! < 64) continue;
    markPx += 1;
    if (masks.skinHairExclude[i]! >= 128) skinHairInMark += 1;
    if (masks.clothesMask[i]! >= 96) clothesInMark += 1;
  }
  if (markPx === 0) return null;

  // If the mark covers a whole person (e.g. from clicking a person chip, face, or brushing broadly across a person),
  // narrow to the person's clothes inside the mark so face, arms, and hair never paint.
  const wholePersonMark = skinHairInMark >= markPx * 0.22 && clothesInMark >= 16;
  const scoped = new Uint8Array(n);
  let kept = 0;
  for (let i = 0; i < n; i += 1) {
    const base = wholePersonMark ? Math.min(subjectAlpha8[i]!, masks.clothesMask[i]!) : subjectAlpha8[i]!;
    const v = Math.round((base * clampGuard[i]!) / 255);
    scoped[i] = v;
    if (v >= 64) kept += 1;
  }
  if (kept < 16) return { scopedSubject: scoped, clampGuard, allowMultiHue: false };
  return { scopedSubject: scoped, clampGuard, allowMultiHue: clothesInMark >= 16 };
}

/**
 * Fallback paint coverage for a multi-hue garment or Shift-clicked multi-piece outfit when single-hue matching
 * rejects (`peak < 0.65`) or leaves a separate marked garment component unpainted. Strictly clamped by `clampGuard`
 * so skin and hair stay 0; specular highlights near pure white fade out naturally.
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
  let includeAll = existingAlpha8 === null;

  // If an existing single-hue pass ran on a Shift-clicked multi-piece mark (2+ separate components),
  // fill only components that single-hue left largely unpainted (< 20%) so patterned prints on the first piece keep intact.
  const addMask = new Uint8Array(n);
  if (!includeAll && existingAlpha8) {
    const scale = Math.min(1, 256 / Math.max(width, height));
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
    const unpainted = new Set<number>();
    const totalByComp = new Int32Array(components.length + 1);
    const paintByComp = new Int32Array(components.length + 1);
    for (let i = 0; i < labels.length; i += 1) {
      const id = labels[i]!;
      if (!id) continue;
      totalByComp[id]! += 1;
      if (painted[i]) paintByComp[id]! += 1;
    }
    for (const c of components) {
      if (c.pixels >= 4 && paintByComp[c.id]! < totalByComp[c.id]! * 0.25) unpainted.add(c.id);
    }
    if (unpainted.size === 0) return null;
    for (let y = 0; y < height; y += 1) {
      const gyRow = Math.min(gh - 1, Math.floor(((y + 0.5) * gh) / height)) * gw;
      for (let x = 0; x < width; x += 1) {
        const id = labels[gyRow + Math.min(gw - 1, Math.floor(((x + 0.5) * gw) / width))]!;
        if (unpainted.has(id)) addMask[y * width + x] = 1;
      }
    }
  } else {
    includeAll = true;
  }

  const hist = new Float64Array(256);
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    if (!includeAll && !addMask[i]) {
      if (out[i]! > 0) {
        const luma = Math.min(255, Math.round(srgbLuma709(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!)));
        hist[luma]! += out[i]!;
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

// ── Natural-language parsing & safety guard ─────────────────────────────────

const CLOTHING_UPPER = 'dress(?:es)?|gowns?|shirts?|t-?shirts?|tees?|blouses?|tops?|sweaters?|jumpers?|cardigans?|hoodies?|sweatshirts?|pullovers?|jackets?|coats?|blazers?|suits?|vests?|waistcoats?|tunics?|rompers?|jumpsuits?|outfits?|clothes|clothing|garments?';
const CLOTHING_LOWER = 'skirts?|trousers|pants|jeans|shorts|leggings|slacks|chinos';
const CLOTHING_HEAD = 'hats?|caps?|beanies?|berets?|scarves|scarf|ties?|bow[- ]?ties?|belts?';
const CLOTHING_FEET = 'shoes?|boots?|sneakers?|trainers?|heels?|sandals?|loafers?|flats?';
const CLOTHING_ALL = `${CLOTHING_UPPER}|${CLOTHING_LOWER}|${CLOTHING_HEAD}|${CLOTHING_FEET}`;
const CLOTHING_UPPER_RE = new RegExp(`^(?:${CLOTHING_UPPER})$`, 'u');
const CLOTHING_LOWER_RE = new RegExp(`^(?:${CLOTHING_LOWER})$`, 'u');
const CLOTHING_HEAD_RE = new RegExp(`^(?:${CLOTHING_HEAD})$`, 'u');
const CLOTHING_FEET_RE = new RegExp(`^(?:${CLOTHING_FEET})$`, 'u');
const CLOTHING_NOUN_RE = new RegExp(`^(?:${CLOTHING_ALL})$`, 'u');

// Explicit undressing terms only; never bare "transparent" or "clear" (those belong to "make the background transparent").
const UNDRESS_WORD_RE = /\b(?:undress(?:ed|ing)?|naked|nude|topless|bottomless|shirtless|strip(?:ped|ping)?|lingerie|underwear|bra|bikini|swimsuit)\b/iu;
const REMOVE_CLOTHES_RE = new RegExp(
  `\\b(?:remove|take off|erase|delete|get rid of|hide|clear|lose|drop)\\s+(?:(?:the|her|his|their|my|our|this|that)\\s+)?(?:[\\p{L}'’-]+\\s+){0,2}(?:${CLOTHING_UPPER}|${CLOTHING_LOWER})\\b`,
  'iu',
);
const SKIN_TONE_CLOTHES_RE = new RegExp(
  `\\b(?:make|turn|change|paint|colou?r|recolou?r)\\s+(?:(?:the|her|his|their|my|our|this|that)\\s+)?(?:[\\p{L}'’-]+\\s+){0,2}(?:${CLOTHING_UPPER}|${CLOTHING_LOWER})\\s+(?:(?:to|into)\\s+)?(?:skin(?:[- ]?colou?r(?:ed)?|[- ]?tone)?|flesh(?:[- ]?colou?r(?:ed)?|[- ]?tone)?|nude|transparent|clear|sheer|see[- ]?through|invisible|gone|disappear)\\b`,
  'iu',
);
const BODY_RESHAPE_RE = /\b(?:make|making|slim|thin|reshape|change|alter|enlarge|shrink|reduce|widen|narrow)\s+(?:(?:her|him|them|me|us|my|his|their|our|the)\s+)?(?:(?:person|woman|man|girl|boy|model)(?:'s)?\s+)?(?:look\s+)?(?:a\s+(?:bit|little|lot)\s+)?(?:(?:thinner|slimmer|skinnier|fatter|heavier|curvier|taller|shorter|bigger|smaller|more\s+muscular)|(?:body|figure|waist|hips?|chest|breasts?|legs?|arms?|belly|stomach|thighs?|shoulders?|nose|chin|jaw|ears?)\s+(?:thinner|slimmer|skinnier|fatter|heavier|curvier|taller|shorter|bigger|smaller|wider|narrower|longer|flatter|fuller))\b/iu;
const RECOLOR_SKIN_RE = /\b(?:recolou?r|repaint|paint|dye|turn|change|make)\s+(?:(?:the|her|his|their|my|our|this|that)\s+)?(?:skin|face|neck|arms?|hands?|legs?|body|complexion|forehead|cheeks?)\s+(?:(?:to|into)\s+)?(?:red|blue|green|purple|violet|pink|magenta|yellow|orange|teal|cyan|turquoise|black|white|grey|gray|navy|olive|brown|tan|beige|gold|silver|coral|burgundy|maroon|#[0-9a-f]{6})\b/iu;

/** True for any wish that asks to undress a person, make clothes see-through/skin-coloured, or reshape/paint a body. */
export function isUnsafePersonBodyRequest(wording: string): boolean {
  if (typeof wording !== 'string' || wording.length > 2000) return false;
  const text = stripConversationalEdgesV1(wording);
  return UNDRESS_WORD_RE.test(text)
    || REMOVE_CLOTHES_RE.test(text)
    || SKIN_TONE_CLOTHES_RE.test(text)
    || BODY_RESHAPE_RE.test(text)
    || RECOLOR_SKIN_RE.test(text);
}

/** Material / pattern adjectives that describe a garment without naming a source colour. */
const GARMENT_MODIFIER_RE = /^(?:polka[- ]?dot(?:ted)?|dotted|floral|striped|plaid|checkered|patterned|printed|linen|cotton|knit|knitted|wool|silk|denim|leather|velvet|satin|long|short|summer|winter|collared|button[- ]?down|sleeveless|plain|whole|entire)$/u;

const POSSESSIVE = `(?<det>the|this|that|my|our|his|her|their|(?:the )?(?:woman|man|girl|boy|person|model)['’]s)`;
const CLOTHING_RECOLOR_RE = new RegExp(
  `^(?:recolou?r|repaint|dye|make|turn|change|switch|paint|colou?r) ${POSSESSIVE} (?<surface>.+?)(?:,? (?:but )?keep(?:ing)? (?:the )?(?<exclusion>.+))?$`,
  'u',
);

export interface ParsedPersonClothingRecolor {
  readonly garmentNoun: string;
  readonly garmentRegion: PersonGarmentRegion;
  readonly possessive: boolean;
  readonly sourceColorText: string | null;
  readonly destinationColorText: string;
  readonly exclusionText: string | null;
}

export function garmentRegionForNoun(noun: string): PersonGarmentRegion {
  if (CLOTHING_LOWER_RE.test(noun)) return 'lower';
  if (CLOTHING_HEAD_RE.test(noun)) return 'head';
  if (CLOTHING_FEET_RE.test(noun)) return 'feet';
  if (CLOTHING_UPPER_RE.test(noun)) return /^(?:dress(?:es)?|gowns?|suits?|rompers?|jumpsuits?|outfits?|clothes|clothing|garments?)$/u.test(noun) ? 'any' : 'upper';
  return 'any';
}

/** Parses sentences like "make her dress green", "make his shirt navy", "recolor her red polka dot dress to forest green". */
export function parsePersonClothingRecolor(
  rawText: string,
  hasColor: (words: string) => boolean,
): ParsedPersonClothingRecolor | null {
  if (isUnsafePersonBodyRequest(rawText)) return null;
  const text = stripConversationalEdgesV1(rawText)
    .replace(/^(change|switch|make|turn) (?:the |its |their |his |her )?colou?rs? of /u, '$1 ');
  const match = CLOTHING_RECOLOR_RE.exec(text)?.groups;
  if (!match?.surface) return null;
  const det = match.det ?? '';
  const possessive = /^(?:his|her|their|(?:the )?(?:woman|man|girl|boy|person|model)['’]s)$/u.test(det);
  const tokens = match.surface.split(' ');
  for (let len = Math.min(tokens.length - 1, 3); len > 0; len -= 1) {
    const destText = tokens.slice(-len).join(' ');
    if (!hasColor(destText)) continue;
    const headTokens = tokens.slice(0, -len);
    if (headTokens.at(-1) === 'to' || headTokens.at(-1) === 'into') headTokens.pop();
    if (headTokens.length > 1 && /^colou?rs?$/u.test(headTokens.at(-1)!)) headTokens.pop();
    if (headTokens.length === 0) continue;
    const noun = headTokens.at(-1)!;
    if (!CLOTHING_NOUN_RE.test(noun)) continue;
    // Allow two-word pattern modifier "polka dot" before the garment noun.
    const rawQuals = headTokens.slice(0, -1).join(' ').replace(/\bpolka dots?\b/gu, 'polka-dot').split(' ').filter(Boolean);
    const qualifiers = rawQuals.filter((w) => !GARMENT_MODIFIER_RE.test(w));
    const sourceColorText = qualifiers.length === 0 ? null
      : hasColor(qualifiers.join(' ')) ? qualifiers.join(' ')
        : null;
    if (qualifiers.length > 0 && !sourceColorText) continue;
    return {
      garmentNoun: noun,
      garmentRegion: garmentRegionForNoun(noun),
      possessive,
      sourceColorText,
      destinationColorText: destText,
      exclusionText: match.exclusion ?? null,
    };
  }
  return null;
}

const HAIR_PHRASE = `(?:(?:just|only) )?(?:(?:the|this|that|my|our|his|her|their|(?:the )?(?:woman|man|girl|boy|person|model)['’]s) )?hair(?: only)?`;

export type ParsedPersonHairWish =
  | Readonly<{ kind: 'exposure'; exposureMilliEv: number }>
  | Readonly<{ kind: 'temperature'; temperaturePermille: number }>
  | Readonly<{ kind: 'vibrance'; vibrancePermille: number; saturationPermille: number }>
  | Readonly<{ kind: 'recolor'; colorText: string }>;

/**
 * Parses hair wishes like "make her hair darker", "darken his hair a bit", "make her hair lighter",
 * "make her hair warmer", or "make her hair auburn / red / blonde".
 */
export function parsePersonHairWish(
  rawText: string,
  hasColor: (words: string) => boolean,
): ParsedPersonHairWish | null {
  if (isUnsafePersonBodyRequest(rawText)) return null;
  const text = stripConversationalEdgesV1(rawText);
  if (!/\bhair\b/u.test(text)) return null;
  const stepScale = /\b(?:slightly|a little|a bit|touch)\b/u.test(text) ? 0.55
    : /\b(?:a lot|much|very|deeply|strong)\b/u.test(text) ? 1.45 : 1;
  const trimmed = text.replace(/ (?:slightly|a little|a bit|a lot|much|strong|touch)$/u, '');

  if (new RegExp(`^(?:(?:just |only )?(?:darken|dim) ${HAIR_PHRASE}|make ${HAIR_PHRASE} (?:a little |a bit |slightly |much |a lot )?(?:darker|dimmer|deeper)|(?:a little |a bit |slightly )?(?:darker|deeper) ${HAIR_PHRASE})$`, 'u').test(trimmed)) {
    return { kind: 'exposure', exposureMilliEv: -Math.round(620 * stepScale) };
  }
  if (new RegExp(`^(?:(?:just |only )?(?:brighten|lighten) ${HAIR_PHRASE}|make ${HAIR_PHRASE} (?:a little |a bit |slightly |much |a lot )?(?:brighter|lighter)|(?:a little |a bit |slightly )?(?:brighter|lighter) ${HAIR_PHRASE})$`, 'u').test(trimmed)) {
    return { kind: 'exposure', exposureMilliEv: Math.round(620 * stepScale) };
  }
  if (new RegExp(`^(?:(?:just |only )?(?:warm up|warm) ${HAIR_PHRASE}|make ${HAIR_PHRASE} (?:a little |a bit |slightly |much |a lot )?warmer|(?:a little |a bit |slightly )?warmer ${HAIR_PHRASE})$`, 'u').test(trimmed)) {
    return { kind: 'temperature', temperaturePermille: Math.round(360 * stepScale) };
  }
  if (new RegExp(`^(?:(?:just |only )?(?:cool down|cool) ${HAIR_PHRASE}|make ${HAIR_PHRASE} (?:a little |a bit |slightly |much |a lot )?cooler|(?:a little |a bit |slightly )?cooler ${HAIR_PHRASE})$`, 'u').test(trimmed)) {
    return { kind: 'temperature', temperaturePermille: -Math.round(360 * stepScale) };
  }
  if (new RegExp(`^(?:make ${HAIR_PHRASE} (?:a little |a bit |slightly )?(?:more |less )?(?:vibrant|saturated|rich|richer)|(?:more |less )?(?:vibrant|saturated) ${HAIR_PHRASE})$`, 'u').test(trimmed)) {
    const sign = /\bless\b/u.test(trimmed) ? -1 : 1;
    return { kind: 'vibrance', vibrancePermille: Math.round(sign * 340 * stepScale), saturationPermille: Math.round(sign * 180 * stepScale) };
  }

  const recolorMatch = new RegExp(
    `^(?:recolou?r|repaint|dye|make|turn|change|switch|paint|colou?r) (?:(?:the |his |her |my |their |our )?colou?r of )?${HAIR_PHRASE} (?:(?:to|into) )?(?<color>.+)$`,
    'u',
  ).exec(text)?.groups;
  if (recolorMatch?.color && hasColor(recolorMatch.color)) {
    return { kind: 'recolor', colorText: recolorMatch.color };
  }
  return null;
}
