import type { PixelRect, Source } from './layerProgramTypes';
import { dilateSquare } from './criticCoverageKernel';
import { computeHolesOf } from './matteExpr';

export const PAID_MARK_MAX_PROTECTED_CLIP_RATIO = 0.15;

const ANTIALIAS_COLLAR_PX = 4;
const MAX_PINHOLE_EDGE_PX = 3;
const CARDINAL = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

interface PaidMarkFootprintInput {
  readonly width: number;
  readonly height: number;
  /** A grounded stroke or sticker footprint, including any locally fitted shadow or bevel. */
  readonly fittedMark: Uint8Array;
  readonly source: Uint8Array;
  readonly permission: Uint8Array;
  readonly protectedPixels?: Uint8Array;
  readonly protectedClipAllowed?: Uint8Array;
}

export interface PaidMarkFootprint {
  readonly alpha: Uint8Array;
  readonly filledHolePixels: number;
  readonly collarPixels: number;
  /** A clipped fitted footprint cannot be repaired by sending a wider mask. */
  readonly clippedMarkPixels: number;
  readonly protectedClippedPixels: number;
}

/** Completes small enclosed segmentation gaps and an antialias collar within host-owned permission. */
export function completePaidMarkFootprint(input: PaidMarkFootprintInput): PaidMarkFootprint {
  const { width, height, fittedMark, source, permission, protectedPixels, protectedClipAllowed } = input;
  const count = width * height;
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1
    || source.length !== count * 4 || fittedMark.length !== count || permission.length !== count || (protectedPixels && protectedPixels.length !== count)
    || (protectedClipAllowed && protectedClipAllowed.length !== count)) {
    throw new RangeError('Paid mark masks must share the same source grid.');
  }

  const closed = Uint8Array.from(fittedMark, alpha => alpha > 0 ? 255 : 0);
  const holes = computeHolesOf(closed, width, height);
  const component: number[] = [];
  const enclosed = holes.slice();
  const index = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height ? y * width + x : -1;
  const sameColor = (a: number, b: number) => source[a * 4 + 3] === 255 && source[b * 4 + 3] === 255
    && [0, 1, 2].every(c => Math.abs(source[a * 4 + c]! - source[b * 4 + c]!) <= 6);
  const supportsHole = (at: number) => {
    const x = at % width, y = Math.floor(at / width);
    return CARDINAL.filter(([dx, dy]) => {
      for (let step = 1; step <= MAX_PINHOLE_EDGE_PX; step++) {
        const near = index(x + dx * step, y + dy * step);
        if (near < 0) return false;
        if (fittedMark[near]) return sameColor(at, near);
      }
      return false;
    }).length >= 3;
  };
  for (let i = 0; i < count; i++) {
    if (!holes[i]) continue;
    component.length = 0;
    holes[i] = 0;
    component.push(i);
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    for (let head = 0; head < component.length; head++) {
      const at = component[head]!;
      const x = at % width;
      const y = Math.floor(at / width);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      const add = (other: number) => {
        if (holes[other]) {
          holes[other] = 0;
          component.push(other);
        }
      };
      if (x > 0) add(at - 1);
      if (x + 1 < width) add(at + 1);
      if (y > 0) add(at - width);
      if (y + 1 < height) add(at + width);
    }
    if (maxX - minX + 1 <= MAX_PINHOLE_EDGE_PX && maxY - minY + 1 <= MAX_PINHOLE_EDGE_PX
      && component.every(supportsHole)) {
      for (const at of component) closed[at] = 255;
    }
  }

  // A fringe is a fading mixture of the grounded pigment and its surround along an inward ray.
  // Solid pigment outside the detector and clean enclosed counters cannot expand the paid write area.
  const fitsFringe = (at: number) => {
    if (enclosed[at] || source[at * 4 + 3] !== 255) return false;
    const x = at % width, y = Math.floor(at / width);
    for (const [dx, dy] of CARDINAL) {
      for (let distance = 1; distance <= ANTIALIAS_COLLAR_PX; distance++) {
        const anchor = index(x - dx * distance, y - dy * distance);
        if (anchor < 0) break;
        if (!fittedMark[anchor]) continue;
        const background = index(x + dx * (ANTIALIAS_COLLAR_PX + 1 - distance), y + dy * (ANTIALIAS_COLLAR_PX + 1 - distance));
        if (background < 0 || fittedMark[background] || source[background * 4 + 3] !== 255) break;
        const bg = background * 4, ink = anchor * 4;
        const dr = source[ink]! - source[bg]!, dg = source[ink + 1]! - source[bg + 1]!, db = source[ink + 2]! - source[bg + 2]!;
        const contrast = dr * dr + dg * dg + db * db;
        if (contrast < 28 * 28) break;
        let prior = 1;
        let tapers = true;
        for (let step = distance - 1; step >= 0; step--) {
          const pixel = index(x - dx * step, y - dy * step) * 4;
          const r = source[pixel]! - source[bg]!, g = source[pixel + 1]! - source[bg + 1]!, b = source[pixel + 2]! - source[bg + 2]!;
          const mix = (r * dr + g * dg + b * db) / contrast;
          if (source[pixel + 3] !== 255 || mix < 0.08 || mix > 0.92 || mix > prior
            || Math.max(Math.abs(r - mix * dr), Math.abs(g - mix * dg), Math.abs(b - mix * db)) > 8) {
            tapers = false;
            break;
          }
          prior = mix;
        }
        if (tapers) return true;
        break;
      }
    }
    return false;
  };
  const nearby = dilateSquare(fittedMark, width, height, ANTIALIAS_COLLAR_PX);
  const alpha = new Uint8Array(count);
  let clippedMarkPixels = 0;
  let protectedClippedPixels = 0;
  let filledHolePixels = 0;
  let collarPixels = 0;
  for (let i = 0; i < count; i++) {
    if (!permission[i] || protectedPixels?.[i]) {
      if (fittedMark[i]) clippedMarkPixels++;
      continue;
    }
    if (protectedClipAllowed?.[i]) {
      if (fittedMark[i]) protectedClippedPixels++;
      continue;
    }
    if (closed[i]) {
      alpha[i] = permission[i]!;
      if (!fittedMark[i]) filledHolePixels++;
    } else if (nearby[i] && fitsFringe(i)) {
      alpha[i] = permission[i]!;
      collarPixels++;
    }
  }
  return { alpha, clippedMarkPixels, protectedClippedPixels, filledHolePixels, collarPixels };
}

interface ScopedPaidMark {
  readonly roi: PixelRect;
  readonly alpha: Uint8Array;
}

const admittedPaidMarks = new WeakMap<Source, ScopedPaidMark>();

/** Binds a host-selected repair footprint to an in-memory Source. The model wire cannot supply it. */
export function registerPaidMarkSource(source: Source, scope: ScopedPaidMark): void {
  admittedPaidMarks.set(source, scope);
}

export function paidMarkSourceScope(source: Source): ScopedPaidMark | undefined {
  return admittedPaidMarks.get(source);
}
