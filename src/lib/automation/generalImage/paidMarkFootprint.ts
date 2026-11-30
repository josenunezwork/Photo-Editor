import type { PixelRect, Source } from './layerProgramTypes';
import { dilateSquare } from './criticCoverageKernel';
import { computeHolesOf } from './matteExpr';

const ANTIALIAS_COLLAR_PX = 4;
const MAX_PINHOLE_EDGE_PX = 12;

interface PaidMarkFootprintInput {
  readonly width: number;
  readonly height: number;
  /** A grounded stroke or sticker footprint, including any locally fitted shadow or bevel. */
  readonly fittedMark: Uint8Array;
  readonly permission: Uint8Array;
  readonly protectedPixels?: Uint8Array;
}

export interface PaidMarkFootprint {
  readonly alpha: Uint8Array;
  readonly filledHolePixels: number;
  readonly collarPixels: number;
  /** A clipped fitted footprint cannot be repaired by sending a wider mask. */
  readonly clippedMarkPixels: number;
}

/** Completes small enclosed segmentation gaps and an antialias collar within host-owned permission. */
export function completePaidMarkFootprint(input: PaidMarkFootprintInput): PaidMarkFootprint {
  const { width, height, fittedMark, permission, protectedPixels } = input;
  const count = width * height;
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1
    || fittedMark.length !== count || permission.length !== count || (protectedPixels && protectedPixels.length !== count)) {
    throw new RangeError('Paid mark masks must share the same source grid.');
  }

  const closed = Uint8Array.from(fittedMark, alpha => alpha > 0 ? 255 : 0);
  const holes = computeHolesOf(closed, width, height);
  const component: number[] = [];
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
    if (maxX - minX + 1 <= MAX_PINHOLE_EDGE_PX && maxY - minY + 1 <= MAX_PINHOLE_EDGE_PX) {
      for (const at of component) closed[at] = 255;
    }
  }

  // Grow only from the fitted outline so filling a defect never seeds extra collateral growth.
  const collar = dilateSquare(fittedMark, width, height, ANTIALIAS_COLLAR_PX);
  const alpha = new Uint8Array(count);
  let clippedMarkPixels = 0;
  let filledHolePixels = 0;
  let collarPixels = 0;
  for (let i = 0; i < count; i++) {
    if (!permission[i] || protectedPixels?.[i]) {
      if (fittedMark[i]) clippedMarkPixels++;
      continue;
    }
    if (closed[i] || collar[i]) alpha[i] = permission[i]!;
    if (closed[i] && !fittedMark[i]) filledHolePixels++;
    else if (collar[i] && !fittedMark[i]) collarPixels++;
  }
  return { alpha, clippedMarkPixels, filledHolePixels, collarPixels };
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
