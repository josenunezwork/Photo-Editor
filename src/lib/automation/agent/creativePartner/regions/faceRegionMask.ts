import type { LocalSegmentationPreprocessV1 } from '@/lib/automation/spatial/localSegmentation';
import { hairMapOf, type HairMap } from '@/lib/selection/hairMap';

/** Class 3 of bundled `selfie_multiclass_256x256.tflite` is `face-skin` (`1 << 3`). */
export const LOCAL_SEGMENTATION_FACE_SKIN_CLASS_MASK = 0b001000;
const SUBJECT_CLASS_MASK = 0b111110, HAIR_CLASS_MASK = 0b000010;
const MODEL_EDGE = 256;
const MODEL_CELLS = MODEL_EDGE * MODEL_EDGE;

export interface FaceConfidenceGridV1 {
  readonly grid: Float32Array;
  readonly preprocess: LocalSegmentationPreprocessV1;
  readonly portraitEvidence?: boolean;
  /** Where the same look saw hair, over the photo without the padding. */
  readonly hair?: HairMap | null;
}

function classProbability(logits: ArrayLike<number>, offset: number, mask: number): number {
  let maxLogit = -Infinity;
  for (let c = 0; c < 6; c += 1) {
    const v = logits[offset + c]!;
    if (v > maxLogit) maxLogit = v;
  }
  if (!Number.isFinite(maxLogit)) return 0;
  let sum = 0;
  let selected = 0;
  for (let c = 0; c < 6; c += 1) {
    const w = Math.exp(logits[offset + c]! - maxLogit);
    sum += w;
    if ((mask & (1 << c)) !== 0) selected += w;
  }
  return sum > 0 ? selected / sum : 0;
}

/**
 * Extracts a hole-filled, softly feathered 256×256 face-region confidence grid (`0..1`) from the
 * bundled multiclass selfie logits, or `null` when no confident face component exists (products,
 * landscapes, silhouettes, or backs of heads).
 */
export function deriveFaceConfidenceGridFromLogitsV1(
  logits: ArrayLike<number>,
  preprocess: LocalSegmentationPreprocessV1,
): FaceConfidenceGridV1 | null {
  if (logits.length !== MODEL_CELLS * 6) return null;
  const x0 = Math.max(0, Math.min(MODEL_EDGE, Math.floor(preprocess.padLeft)));
  const y0 = Math.max(0, Math.min(MODEL_EDGE, Math.floor(preprocess.padTop)));
  const x1 = Math.max(x0, Math.min(MODEL_EDGE, Math.ceil(preprocess.padLeft + preprocess.resizedWidth)));
  const y1 = Math.max(y0, Math.min(MODEL_EDGE, Math.ceil(preprocess.padTop + preprocess.resizedHeight)));
  const validArea = (x1 - x0) * (y1 - y0);
  if (validArea < 64) return null;

  const faceProb = new Float32Array(MODEL_CELLS);
  const subjectProb = new Float32Array(MODEL_CELLS);
  const active = new Uint8Array(MODEL_CELLS);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = y * MODEL_EDGE + x;
      const fp = classProbability(logits, idx * 6, LOCAL_SEGMENTATION_FACE_SKIN_CLASS_MASK);
      const sp = classProbability(logits, idx * 6, SUBJECT_CLASS_MASK);
      faceProb[idx] = fp;
      subjectProb[idx] = sp;
      if (fp >= 0.42) active[idx] = 1;
    }
  }

  const minComponentCells = Math.max(8, Math.ceil(validArea * 0.0008));
  const visited = new Uint8Array(MODEL_CELLS);
  const retained = new Uint8Array(MODEL_CELLS);
  const queue = new Int32Array(MODEL_CELLS);
  let totalFaceCells = 0;
  let portraitEvidence = false;

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const start = y * MODEL_EDGE + x;
      if (!active[start] || visited[start]) continue;
      let head = 0;
      let tail = 0;
      let peak = 0;
      let probabilitySum = 0;
      let minX = MODEL_EDGE, minY = MODEL_EDGE, maxX = 0, maxY = 0;
      visited[start] = 1;
      queue[tail++] = start;
      while (head < tail) {
        const cur = queue[head++]!;
        const p = faceProb[cur]!;
        if (p > peak) peak = p;
        const cx = cur % MODEL_EDGE;
        const cy = (cur - cx) / MODEL_EDGE;
        probabilitySum += p;
        minX = Math.min(minX, cx); maxX = Math.max(maxX, cx);
        minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
        if (cx > x0 && active[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
        if (cx + 1 < x1 && active[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
        if (cy > y0 && active[cur - MODEL_EDGE] && !visited[cur - MODEL_EDGE]) { visited[cur - MODEL_EDGE] = 1; queue[tail++] = cur - MODEL_EDGE; }
        if (cy + 1 < y1 && active[cur + MODEL_EDGE] && !visited[cur + MODEL_EDGE]) { visited[cur + MODEL_EDGE] = 1; queue[tail++] = cur + MODEL_EDGE; }
      }
      if (tail >= minComponentCells && peak >= 0.62) {
        for (let i = 0; i < tail; i += 1) retained[queue[i]!] = 1;
        totalFaceCells += tail;
        const fw = maxX - minX + 1, fh = maxY - minY + 1;
        if (tail >= validArea * .01 && probabilitySum / tail >= .75 && fw / fh >= .4 && fw / fh <= 1.8
          && tail / (fw * fh) >= .35) {
          let contextCells = 0;
          for (let sy = Math.max(y0, minY - Math.ceil(fh * .4)); sy < Math.min(y1, maxY + fh + 1); sy++) {
            for (let sx = Math.max(x0, minX - Math.ceil(fw * .4)); sx < Math.min(x1, maxX + Math.ceil(fw * .4) + 1); sx++) {
              // Face-skin alone confuses warm food and packaging with a face. Hair above or body/clothes
              // below must corroborate the component before it can exclude a photo from a product request.
              const mask = sy < minY + fh * .4 ? 0b000010 : sy > maxY ? 0b010100 : 0;
              if (mask && classProbability(logits, (sy * MODEL_EDGE + sx) * 6, mask) >= .70) contextCells++;
            }
          }
          if (contextCells >= tail * .25) portraitEvidence = true;
        }
      }
    }
  }

  if (totalFaceCells < minComponentCells || totalFaceCells > validArea * 0.85) return null;

  // One-cell morphological closing bridges eyeglass frames and eyebrow gaps before interior hole fill.
  const dilated = new Uint8Array(MODEL_CELLS);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = y * MODEL_EDGE + x;
      if (!retained[idx]) continue;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < y0 || ny >= y1) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx >= x0 && nx < x1 && subjectProb[ny * MODEL_EDGE + nx]! >= 0.5) {
            dilated[ny * MODEL_EDGE + nx] = 1;
          }
        }
      }
    }
  }
  const closed = new Uint8Array(MODEL_CELLS);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = y * MODEL_EDGE + x;
      if (!dilated[idx]) continue;
      let allNeighbors = true;
      for (let dy = -1; dy <= 1 && allNeighbors; dy += 1) {
        const ny = y + dy;
        if (ny < y0 || ny >= y1) { allNeighbors = false; break; }
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < x0 || nx >= x1 || !dilated[ny * MODEL_EDGE + nx]) { allNeighbors = false; break; }
        }
      }
      if (allNeighbors || retained[idx]) closed[idx] = 1;
    }
  }

  // Flood exterior non-face cells from the grid boundary so enclosed eyes, mouth, and glasses fill cleanly.
  const exterior = new Uint8Array(MODEL_CELLS);
  let extHead = 0;
  let extTail = 0;
  const pushExterior = (idx: number) => {
    if (!exterior[idx] && !closed[idx]) {
      exterior[idx] = 1;
      queue[extTail++] = idx;
    }
  };
  for (let x = 0; x < MODEL_EDGE; x += 1) {
    pushExterior(x);
    pushExterior((MODEL_EDGE - 1) * MODEL_EDGE + x);
  }
  for (let y = 1; y < MODEL_EDGE - 1; y += 1) {
    pushExterior(y * MODEL_EDGE);
    pushExterior(y * MODEL_EDGE + MODEL_EDGE - 1);
  }
  while (extHead < extTail) {
    const cur = queue[extHead++]!;
    const cx = cur % MODEL_EDGE;
    const cy = (cur - cx) / MODEL_EDGE;
    if (cx > 0) pushExterior(cur - 1);
    if (cx + 1 < MODEL_EDGE) pushExterior(cur + 1);
    if (cy > 0) pushExterior(cur - MODEL_EDGE);
    if (cy + 1 < MODEL_EDGE) pushExterior(cur + MODEL_EDGE);
  }

  const field = new Float32Array(MODEL_CELLS);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = y * MODEL_EDGE + x;
      if (closed[idx] || (!exterior[idx] && subjectProb[idx]! >= 0.45)) {
        field[idx] = retained[idx] ? Math.max(0.85, faceProb[idx]!) : 1;
      } else if (faceProb[idx]! > 0.15) {
        field[idx] = Math.min(0.6, (faceProb[idx]! - 0.15) / 0.45);
      }
    }
  }

  // Two separable tent passes feather the face boundary proportionally to face size so hairlines and jawlines blend invisibly.
  const radius = Math.max(2, Math.min(8, Math.round(Math.sqrt(totalFaceCells) * 0.18)));
  const temp = new Float32Array(MODEL_CELLS);
  const weightSum1D = (radius + 1) * (radius + 1);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 0; y < MODEL_EDGE; y += 1) {
      const row = y * MODEL_EDGE;
      for (let x = 0; x < MODEL_EDGE; x += 1) {
        let sum = 0;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const sx = x + dx < 0 ? 0 : x + dx >= MODEL_EDGE ? MODEL_EDGE - 1 : x + dx;
          sum += field[row + sx]! * (radius + 1 - Math.abs(dx));
        }
        temp[row + x] = sum / weightSum1D;
      }
    }
    for (let y = 0; y < MODEL_EDGE; y += 1) {
      for (let x = 0; x < MODEL_EDGE; x += 1) {
        let sum = 0;
        for (let dy = -radius; dy <= radius; dy += 1) {
          const sy = y + dy < 0 ? 0 : y + dy >= MODEL_EDGE ? MODEL_EDGE - 1 : y + dy;
          sum += temp[sy * MODEL_EDGE + x]! * (radius + 1 - Math.abs(dy));
        }
        field[y * MODEL_EDGE + x] = sum / weightSum1D;
      }
    }
  }

  // Re-normalize peak inside retained core so feathering never dims small faces while keeping outer background exact zero.
  let maxCore = 0;
  for (let i = 0; i < MODEL_CELLS; i += 1) {
    if (retained[i] && field[i]! > maxCore) maxCore = field[i]!;
  }
  if (maxCore <= 0.05) return null;
  const invPeak = 1 / Math.min(1, maxCore * 0.96);
  for (let i = 0; i < MODEL_CELLS; i += 1) {
    const v = field[i]! * invPeak;
    field[i] = v <= 0.015 ? 0 : v >= 0.995 ? 1 : v;
  }

  const w = x1 - x0, h = y1 - y0, hair = new Float32Array(w * h), other = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) {
    const idx = (y + y0) * MODEL_EDGE + x + x0;
    hair[i] = classProbability(logits, idx * 6, HAIR_CLASS_MASK); other[i] = Math.max(0, subjectProb[idx]! - hair[i]!);
  }
  return Object.freeze({ grid: field, preprocess, portraitEvidence, hair: hairMapOf(hair, other, w, h) });
}

/** Bilinearly upsamples a 256×256 feathered face confidence grid to an arbitrary document or working size. */
export function upsampleFaceConfidenceGridAlpha8V1(
  face: FaceConfidenceGridV1,
  width: number,
  height: number,
): Uint8Array | null {
  if (
    !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || width < 1
    || height < 1
    || !Number.isSafeInteger(width * height)
    || face.grid.length !== MODEL_CELLS
  ) {
    return null;
  }
  const { grid, preprocess } = face;
  const out = new Uint8Array(width * height);
  let hasInside = false;
  let hasOutside = false;
  for (let y = 0; y < height; y += 1) {
    const my = Math.max(0, Math.min(MODEL_EDGE - 1, preprocess.padTop + ((y + 0.5) * preprocess.resizedHeight) / height - 0.5));
    const y0 = Math.floor(my);
    const y1 = Math.min(MODEL_EDGE - 1, y0 + 1);
    const fy = my - y0;
    const row0 = y0 * MODEL_EDGE;
    const row1 = y1 * MODEL_EDGE;
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const mx = Math.max(0, Math.min(MODEL_EDGE - 1, preprocess.padLeft + ((x + 0.5) * preprocess.resizedWidth) / width - 0.5));
      const x0 = Math.floor(mx);
      const x1 = Math.min(MODEL_EDGE - 1, x0 + 1);
      const fx = mx - x0;
      const top = grid[row0 + x0]! * (1 - fx) + grid[row0 + x1]! * fx;
      const bot = grid[row1 + x0]! * (1 - fx) + grid[row1 + x1]! * fx;
      const byte = Math.round(Math.max(0, Math.min(1, top * (1 - fy) + bot * fy)) * 255);
      out[dstRow + x] = byte;
      if (byte > 0) hasInside = true;
      else hasOutside = true;
    }
  }
  return hasInside && hasOutside ? out : null;
}

/**
 * True when a weak face result (no hair or body context) is really a mark on a product: the face lies on the
 * plain-backdrop product cutout, and the selfie model itself calls most of that object background. A person on a
 * plain backdrop is mostly person classes (hair, skin, clothes) in the same model, so their face is kept.
 * `product` and `person` are `width × height` alpha masks; `person` is the selfie model's own subject matte.
 */
export function faceGridIsProductMarkV1(
  face: FaceConfidenceGridV1,
  width: number,
  height: number,
  product: Uint8Array,
  person: Uint8Array | null,
): boolean {
  const n = width * height;
  if (face.portraitEvidence !== false || !person || product.length !== n || person.length !== n) return false;
  const faceMask = upsampleFaceConfidenceGridAlpha8V1(face, width, height);
  if (!faceMask) return false;
  // The product object is every cutout pixel 4-connected to a face pixel that sits on the cutout.
  const object = new Uint8Array(n);
  const queue = new Int32Array(n);
  let tail = 0;
  let faceOn = 0;
  let faceOnProduct = 0;
  for (let i = 0; i < n; i += 1) {
    if (faceMask[i]! < 128) continue;
    faceOn += 1;
    if (product[i]! < 128) continue;
    faceOnProduct += 1;
    if (!object[i]) { object[i] = 1; queue[tail++] = i; }
  }
  if (faceOn === 0 || faceOnProduct < faceOn * 0.9) return false;
  for (let head = 0; head < tail; head += 1) {
    const cur = queue[head]!;
    const x = cur % width;
    const visit = (next: number) => { if (!object[next] && product[next]! >= 128) { object[next] = 1; queue[tail++] = next; } };
    if (x > 0) visit(cur - 1);
    if (x + 1 < width) visit(cur + 1);
    if (cur >= width) visit(cur - width);
    if (cur + width < n) visit(cur + width);
  }
  let personOnObject = 0;
  for (let i = 0; i < tail; i += 1) if (person[queue[i]!]! >= 128) personOnObject += 1;
  return personOnObject < tail * 0.5;
}

/**
 * Share of the frame the selfie model's body-outline matte must cover before it alone means a person. The matte
 * also marks parts of plain products (measured on generated people-free products: up to 0.245 for a backpack), so
 * any single pixel is not evidence. 0.35 leaves a 0.1 margin above that; the people measured cover 0.17-0.37 and
 * are held by their face in any case.
 */
export const PERSON_MATTE_HOLD_SHARE_V1 = 0.35;

/** Fraction of pixels (`>= 128`) a person matte covers; 0 for no matte. */
export function personMatteShareV1(person: Uint8Array | null): number {
  if (!person || person.length === 0) return 0;
  let on = 0;
  for (let i = 0; i < person.length; i += 1) if (person[i]! >= 128) on += 1;
  return on / person.length;
}

/**
 * Most of a face's own pixels the body matte may cover for the run to still call that face a product mark. The
 * selfie model calls a printed face background; on a real person it covers the face (measured: 1.00 on w08 and w09,
 * unpadded and with 18 plain-border, bar and extended-backdrop variants, where the product-mark rule alone released
 * w08 with a 2-15% white border). 0.1 holds any face the matte reaches at all, beyond specks.
 */
export const PRODUCT_MARK_FACE_MATTE_MAX_V1 = 0.1;

/** Fraction of a face's pixels (`>= 128`) the person matte also covers (`>= 128`); 0 with no matte or face pixels. */
export function faceMatteCoverageV1(face: FaceConfidenceGridV1, width: number, height: number, person: Uint8Array | null): number {
  if (!person || person.length !== width * height) return 0;
  const faceMask = upsampleFaceConfidenceGridAlpha8V1(face, width, height);
  if (!faceMask) return 0;
  let on = 0;
  let covered = 0;
  for (let i = 0; i < faceMask.length; i += 1) {
    if (faceMask[i]! < 128) continue;
    on += 1;
    if (person[i]! >= 128) covered += 1;
  }
  return on === 0 ? 0 : covered / on;
}

/**
 * The project run's people check: a face (unless it is a product mark the body matte does not cover) or a body-outline matte covering a large
 * share of the frame. `product` is the plain-backdrop cutout, `person` the selfie model's subject matte.
 */
export function projectPhotoPeopleV1(input: {
  readonly face: FaceConfidenceGridV1 | null;
  readonly width: number;
  readonly height: number;
  readonly product: Uint8Array | null;
  readonly person: Uint8Array | null;
}): 'detected' | 'clear' {
  if (personMatteShareV1(input.person) >= PERSON_MATTE_HOLD_SHARE_V1) return 'detected';
  if (!input.face) return 'clear';
  const mark = input.face.portraitEvidence === false && input.product !== null
    && faceMatteCoverageV1(input.face, input.width, input.height, input.person) <= PRODUCT_MARK_FACE_MATTE_MAX_V1
    && faceGridIsProductMarkV1(input.face, input.width, input.height, input.product, input.person);
  return mark ? 'clear' : 'detected';
}
