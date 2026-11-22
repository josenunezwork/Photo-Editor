import type { GeneralImageInspectionRect } from './types';

const RADIUS = 4;
const TILE = 16;
const STEP = TILE / 2;
const MIN_RESIDUE_PIXELS = 8;

function chromaDifference(source: Uint8Array, candidate: Uint8Array, offset: number): number {
  const r = source[offset]! - candidate[offset]!;
  const g = source[offset + 1]! - candidate[offset + 1]!;
  const b = source[offset + 2]! - candidate[offset + 2]!;
  const sum = r + g + b;
  return Math.max(Math.abs(3 * r - sum), Math.abs(3 * g - sum), Math.abs(3 * b - sum)) / 3;
}

function isRecoloredNeighbor(source: Uint8Array, candidate: Uint8Array, center: number, neighbor: number, permission: Uint8Array | null): boolean {
  return source[neighbor + 3]! >= 128 && candidate[neighbor + 3]! >= 128
    && (permission === null || permission[neighbor + 3] !== 0)
    && Math.max(
      Math.abs(source[center]! - source[neighbor]!),
      Math.abs(source[center + 1]! - source[neighbor + 1]!),
      Math.abs(source[center + 2]! - source[neighbor + 2]!),
    ) <= 12
    && chromaDifference(source, candidate, neighbor) >= 42;
}

/** Find a patch of source-colored pixels within paint that was the same color before the edit. */
export function findGeneralImageRecolorResidue(
  source: Uint8Array | null,
  candidate: Uint8Array | null,
  width: number,
  height: number,
  permission: Uint8Array | null,
): GeneralImageInspectionRect | null {
  if (!source || !candidate || source.length !== width * height * 4 || candidate.length !== source.length
    || permission && permission.length !== source.length) return null;
  const columns = Math.ceil(width / STEP);
  const counts = new Uint16Array(columns * Math.ceil(height / STEP));
  const vertical = width * RADIUS * 4;
  const horizontal = RADIUS * 4;
  let highest = MIN_RESIDUE_PIXELS - 1;
  let bestIndex = -1;
  for (let y = RADIUS; y < height - RADIUS; y++) {
    for (let x = RADIUS; x < width - RADIUS; x++) {
      const offset = (y * width + x) * 4;
      if (source[offset + 3]! < 128 || candidate[offset + 3]! < 128 || permission?.[offset + 3] === 0) continue;
      const r = source[offset]!, g = source[offset + 1]!, b = source[offset + 2]!;
      if (Math.max(r, g, b) - Math.min(r, g, b) < 22 || chromaDifference(source, candidate, offset) > 11
        || Math.abs(r + g + b - candidate[offset]! - candidate[offset + 1]! - candidate[offset + 2]!) >= 54) continue;
      // Nearby samples must share the original finish. Bright hardware, gaps and silhouettes have a different source color.
      const neighbors = Number(isRecoloredNeighbor(source, candidate, offset, offset - vertical, permission))
        + Number(isRecoloredNeighbor(source, candidate, offset, offset + vertical, permission))
        + Number(isRecoloredNeighbor(source, candidate, offset, offset - horizontal, permission))
        + Number(isRecoloredNeighbor(source, candidate, offset, offset + horizontal, permission));
      if (neighbors < 3) continue;
      const tx = Math.floor(x / STEP), ty = Math.floor(y / STEP);
      for (let by = Math.max(0, ty - 1); by <= ty; by++) {
        for (let bx = Math.max(0, tx - 1); bx <= tx; bx++) {
          const index = by * columns + bx;
          const count = counts[index]! + 1;
          counts[index] = count;
          if (count <= highest) continue;
          highest = count;
          bestIndex = index;
        }
      }
    }
  }
  if (bestIndex < 0) return null;
  const x = bestIndex % columns * STEP;
  const y = Math.floor(bestIndex / columns) * STEP;
  return { x, y, width: Math.min(TILE, width - x), height: Math.min(TILE, height - y) };
}
