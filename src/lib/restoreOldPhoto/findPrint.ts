import { applyHomography, homographyFromRect, homographyFromUnitSquare, quadSignedArea, type QuadCorners } from '@/lib/homography';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import type { Point } from '@/model/types';
import { PRINT_SAMPLE_EDGE, findSheetOnGround } from '@/tools/printOnBed';

import type { RestoreImage } from './restoreTypes';

/** A print photographed at an angle: where its corners lie in the photo, from the top left clockwise, and its size once it lies straight. */
export interface AngledPrint {
  readonly corners: QuadCorners;
  readonly width: number;
  readonly height: number;
}

/** The share of the photo the print covers. */
const AREA = [0.14, 0.92] as const;
/** How much of the shape between its four corners is filled. A shoe or a plant leaves more of it empty. */
const FILLS = [0.89, 1.07] as const;
/** One side leans at least this much, or the print was photographed straight on; and no corner is further from square. Radians. */
const LEAST_ANGLE = 0.021;
const MOST_ANGLE = 0.61;
/** The corners are taken this share of the long edge further in, so that nothing of the ground shows. */
const INSIDE = 0.003;
/** How far the lens stands from its picture, in long edges of the photo: what cameras have, and a phone's usual lens. */
const LENS = [0.5, 4] as const;
const PHONE_LENS = 0.75;

const between = (value: number, [least, most]: readonly [number, number]): boolean => value >= least && value <= most;
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Width over height of the print itself; seen at an angle it looks lower or narrower than it is. Its sides are square to
 * each other, which tells how far away the lens was. Seen from nearly straight above that cannot be told, and matters little.
 */
function shapeOf(corners: QuadCorners, width: number, height: number): number | null {
  const long = Math.max(width, height);
  const map = homographyFromUnitSquare(corners.map(({ x, y }) => ({ x: x - width / 2, y: y - height / 2 })) as unknown as QuadCorners);
  if (!map) return null;
  const [acrossX, downX, , acrossY, downY, , acrossZ, downZ] = map;
  const lens = Math.sqrt(-(acrossX * downX + acrossY * downY) / (acrossZ * downZ));
  const far = between(lens / long, LENS) ? lens : PHONE_LENS * long;
  return Math.hypot(acrossX, acrossY, acrossZ * far) / Math.hypot(downX, downY, downZ * far);
}

export function findPrint(photo: RestoreImage): AngledPrint | null {
  const { width, height, data } = photo;
  const sample = downsamplePixelBuffer({ width, height, data: data as Uint8Array }, PRINT_SAMPLE_EDGE);
  const sheet = findSheetOnGround({ ...sample, data: new Uint8ClampedArray(sample.data.buffer) });
  if (!sheet || sheet.grain === 0 || !between(sheet.area, AREA)) return null;
  if (sheet.leans.every((lean) => Math.abs(sheet.turn + lean) < LEAST_ANGLE)) return null;
  if (sheet.leans.some((lean, side) => Math.abs(lean - sheet.leans[(side + 1) % 4]!) > MOST_ANGLE)) return null;
  const outer = sheet.corners.map(({ x, y }) => ({ x: x * width, y: y * height })) as unknown as QuadCorners;
  if (!between((sheet.area * width * height) / Math.abs(quadSignedArea(outer)), FILLS)) return null;

  const middle = { x: outer.reduce((sum, corner) => sum + corner.x, 0) / 4, y: outer.reduce((sum, corner) => sum + corner.y, 0) / 4 };
  const corners = outer.map((corner) => {
    const share = (INSIDE * Math.max(width, height)) / distance(corner, middle);
    return { x: Math.max(0, Math.min(width, corner.x + (middle.x - corner.x) * share)), y: Math.max(0, Math.min(height, corner.y + (middle.y - corner.y) * share)) };
  }) as unknown as QuadCorners;
  const shape = shapeOf(corners, width, height);
  if (!shape) return null;
  const across = (distance(corners[0], corners[1]) + distance(corners[3], corners[2])) / 2, down = (distance(corners[0], corners[3]) + distance(corners[1], corners[2])) / 2;
  // As large as it is in the photo, so nothing is lost, and no larger than the photo.
  const high = Math.max(down, across / shape), fits = Math.min(1, width / (high * shape), height / high);
  return { corners, width: Math.round(high * shape * fits), height: Math.round(high * fits) };
}

/** Weights of the four pixels round a place, for its part `t` from the second to the third (Catmull-Rom): sharper than a mean of two. */
function weights(t: number, into: Float64Array): void {
  into[0] = ((2 - t) * t - 1) * t / 2;
  into[1] = ((3 * t - 5) * t * t + 2) / 2;
  into[2] = ((4 - 3 * t) * t + 1) * t / 2;
  into[3] = (t - 1) * t * t / 2;
}

/** The print laid straight. */
export function straighten({ width, height, data }: RestoreImage, print: AngledPrint, onProgress?: (share: number) => void): Uint8Array {
  const out = new Uint8ClampedArray(print.width * print.height * 4).fill(255), map = homographyFromRect(print.width, print.height, print.corners);
  const wx = new Float64Array(4), wy = new Float64Array(4), at = { x: 0, y: 0 };
  for (let y = 0; map && y < print.height; y += 1) {
    if (y % 256 === 0) onProgress?.(y / print.height);
    at.y = y + 0.5;
    for (let x = 0; x < print.width; x += 1) {
      at.x = x + 0.5;
      const from = applyHomography(map, at);
      if (!from) continue;
      const left = Math.floor(from.x - 0.5), top = Math.floor(from.y - 0.5), to = (y * print.width + x) * 4;
      weights(from.x - 0.5 - left, wx);
      weights(from.y - 0.5 - top, wy);
      let r = 0, g = 0, b = 0;
      for (let v = 0; v < 4; v += 1) {
        const row = Math.max(0, Math.min(height - 1, top + v - 1)) * width;
        for (let u = 0; u < 4; u += 1) {
          const i = (row + Math.max(0, Math.min(width - 1, left + u - 1))) * 4, weight = wx[u]! * wy[v]!;
          r += data[i]! * weight; g += data[i + 1]! * weight; b += data[i + 2]! * weight;
        }
      }
      out[to] = r; out[to + 1] = g; out[to + 2] = b;
    }
  }
  return new Uint8Array(out.buffer);
}
