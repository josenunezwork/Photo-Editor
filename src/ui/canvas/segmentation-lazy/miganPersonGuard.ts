import { deriveFaceConfidenceGridFromLogitsV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { LocalSegmentationPreprocessV1 } from '@/lib/automation/spatial/localSegmentation';

const FILL_HOLE = 1;
const SELFIE_EDGE = 256;
const SELFIE_CELLS = SELFIE_EDGE * SELFIE_EDGE;

/**
 * Checks raw 6-class logits (`[bg, hair, body-skin, face-skin, clothes, other]`) from the bundled
 * `selfie_multiclass_256x256.tflite` model and returns true when the hole touches a face or body
 * that STAYS outside the hole in the photo. Removing a standalone person completely inside the hole
 * leaves no person pixels on the outside ring and returns false.
 */
export function holeTouchesStayingPersonFromLogits(
  logits: ArrayLike<number>,
  preprocess: LocalSegmentationPreprocessV1,
  state: Uint8Array,
  width: number,
  height: number,
): boolean {
  if (logits.length !== SELFIE_CELLS * 6) return false;
  const x0 = Math.max(0, Math.min(SELFIE_EDGE, Math.floor(preprocess.padLeft)));
  const y0 = Math.max(0, Math.min(SELFIE_EDGE, Math.floor(preprocess.padTop)));
  const x1 = Math.max(x0, Math.min(SELFIE_EDGE, Math.ceil(preprocess.padLeft + preprocess.resizedWidth)));
  const y1 = Math.max(y0, Math.min(SELFIE_EDGE, Math.ceil(preprocess.padTop + preprocess.resizedHeight)));
  if (x1 - x0 < 8 || y1 - y0 < 8) return false;

  // Map full-region hole mask onto the 256x256 letterboxed grid.
  const gridHole = new Uint8Array(SELFIE_CELLS);
  const rw = Math.max(1, preprocess.resizedWidth);
  const rh = Math.max(1, preprocess.resizedHeight);
  for (let y = y0; y < y1; y += 1) {
    const sy0 = Math.max(0, Math.min(height - 1, Math.floor(((y - preprocess.padTop) * height) / rh)));
    const sy1 = Math.max(sy0 + 1, Math.min(height, Math.ceil(((y + 1 - preprocess.padTop) * height) / rh)));
    for (let x = x0; x < x1; x += 1) {
      const sx0 = Math.max(0, Math.min(width - 1, Math.floor(((x - preprocess.padLeft) * width) / rw)));
      const sx1 = Math.max(sx0 + 1, Math.min(width, Math.ceil(((x + 1 - preprocess.padLeft) * width) / rw)));
      const cx = (sx0 + sx1) >> 1;
      const cy = (sy0 + sy1) >> 1;
      if (state[cy * width + cx] === FILL_HOLE
        || state[sy0 * width + sx0] === FILL_HOLE
        || state[(sy1 - 1) * width + (sx1 - 1)] === FILL_HOLE) {
        gridHole[y * SELFIE_EDGE + x] = 1;
      }
    }
  }

  const face = deriveFaceConfidenceGridFromLogitsV1(logits, preprocess);
  const ringRadius = 6;

  let ringTotal = 0;
  let ringFaceCells = 0;
  let ringPersonCells = 0;
  let ringSkinCells = 0;
  let ringClothesCells = 0;
  let stayingFaceCells = 0;
  let stayingSkinCells = 0;
  const hiClothes = new Uint8Array(SELFIE_CELLS);
  const ringClothesSeeds: number[] = [];

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = y * SELFIE_EDGE + x;
      if (gridHole[idx]) continue;

      const faceScore = face ? face.grid[idx]! : 0;
      if (faceScore >= 0.5) stayingFaceCells += 1;

      const off = idx * 6;
      let maxL = -Infinity;
      for (let c = 0; c < 6; c += 1) {
        const v = logits[off + c]!;
        if (v > maxL) maxL = v;
      }
      if (!Number.isFinite(maxL)) continue;
      const e1 = Math.exp(logits[off + 1]! - maxL); // hair
      const e2 = Math.exp(logits[off + 2]! - maxL); // body-skin
      const e3 = Math.exp(logits[off + 3]! - maxL); // face-skin
      const e4 = Math.exp(logits[off + 4]! - maxL); // clothes
      const sum = Math.exp(logits[off]! - maxL) + e1 + e2 + e3 + e4 + Math.exp(logits[off + 5]! - maxL);
      const skinProb = sum > 0 ? (e2 + e3) / sum : 0;
      const clothesProb = sum > 0 ? e4 / sum : 0;
      const personProb = sum > 0 ? (e1 + e2 + e3 + e4) / sum : 0;
      if (skinProb >= 0.55) stayingSkinCells += 1;
      if (clothesProb >= 0.75) hiClothes[idx] = 1;

      let nearHole = false;
      for (let dy = -ringRadius; dy <= ringRadius && !nearHole; dy += 2) {
        const ny = y + dy;
        if (ny < y0 || ny >= y1) continue;
        for (let dx = -ringRadius; dx <= ringRadius; dx += 2) {
          const nx = x + dx;
          if (nx < x0 || nx >= x1) continue;
          if (gridHole[ny * SELFIE_EDGE + nx]) { nearHole = true; break; }
        }
      }
      if (!nearHole) continue;

      ringTotal += 1;
      if (faceScore >= 0.45) ringFaceCells += 1;
      if (personProb >= 0.55) ringPersonCells += 1;
      if (skinProb >= 0.5) ringSkinCells += 1;
      if (clothesProb >= 0.75) {
        ringClothesCells += 1;
        ringClothesSeeds.push(idx);
      }
    }
  }

  if (ringTotal === 0) return false;
  // 1. Hole directly touches a staying face.
  if (ringFaceCells >= 4) return true;
  // 2. Confident staying person in the photo whose body/hair/clothes touches the hole (e.g. shoulder/neck).
  if ((Boolean(face?.portraitEvidence) || stayingFaceCells >= 12)
    && ringPersonCells >= Math.max(6, Math.ceil(ringTotal * 0.04))) {
    return true;
  }
  // 3. Headless body/arm/hand staying right against the hole (corroborated by high-confidence skin + person classes).
  if (ringSkinCells >= Math.max(8, Math.ceil(ringTotal * 0.05))
    && stayingSkinCells >= 20
    && ringPersonCells >= Math.max(10, Math.ceil(ringTotal * 0.08))) {
    return true;
  }
  // 4. Headless clothed body staying against the hole (e.g. high-MP fill crop where the face lies outside the 768 px margin).
  // Requires contiguous high-confidence `clothes` (class 4 >= 0.75) touching the ring so furry animals (hair class) never false-positive.
  if (ringClothesCells >= Math.max(16, Math.ceil(ringTotal * 0.03))) {
    const visited = new Uint8Array(SELFIE_CELLS);
    const queue = new Int32Array(SELFIE_CELLS);
    for (let s = 0; s < ringClothesSeeds.length; s += 1) {
      const start = ringClothesSeeds[s]!;
      if (visited[start]) continue;
      let head = 0;
      let tail = 0;
      visited[start] = 1;
      queue[tail++] = start;
      while (head < tail) {
        const cur = queue[head++]!;
        const cx = cur % SELFIE_EDGE;
        const cy = (cur / SELFIE_EDGE) | 0;
        if (cx > x0) {
          const n = cur - 1;
          if (hiClothes[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; }
        }
        if (cx + 1 < x1) {
          const n = cur + 1;
          if (hiClothes[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; }
        }
        if (cy > y0) {
          const n = cur - SELFIE_EDGE;
          if (hiClothes[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; }
        }
        if (cy + 1 < y1) {
          const n = cur + SELFIE_EDGE;
          if (hiClothes[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; }
        }
        if (tail >= 160) return true;
      }
    }
  }
  return false;
}
