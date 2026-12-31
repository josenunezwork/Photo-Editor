/** Where the pixels of the given photo lie after a step that turned it, cut it or set its thing elsewhere: so places and finds stay good behind such a step. */
export interface Size { readonly width: number; readonly height: number }
/** x' = a·x + b·y + c, y' = d·x + e·y + f. */
export type Way = readonly [a: number, b: number, c: number, d: number, e: number, f: number];
export const HERE: Way = [1, 0, 0, 0, 1, 0];
export const isHere = (way: Way): boolean => way.every((one, n) => one === HERE[n]);
/** First `one`, then `next`. */
export const thenBy = ([a, b, c, d, e, f]: Way, [g, h, i, j, k, l]: Way): Way => [g * a + h * d, g * b + h * e, g * c + h * f + i, j * a + k * d, j * b + k * e, j * c + k * f + l];
export const back = ([a, b, c, d, e, f]: Way): Way => { const all = a * e - b * d; return [e / all, -b / all, (b * f - c * e) / all, -d / all, a / all, (c * d - a * f) / all]; };
export const shiftedBy = (x: number, y: number, scale = 1): Way => [scale, 0, x, 0, scale, y];
/** Clockwise about the middle, into a picture of another size. */
export function turnedBy(degrees: number, was: Size, now: Size): Way {
  const angle = degrees * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle), x = was.width / 2, y = was.height / 2;
  return [cos, -sin, now.width / 2 - cos * x + sin * y, sin, cos, now.height / 2 - sin * x - cos * y];
}
/** Mirrored in a picture of this size: 'across', left and right change places; 'down', top and bottom. */
export const mirroredBy = (way: 'across' | 'down', { height, width }: Size): Way => (way === 'down' ? [1, 0, 0, 0, -1, height] : [-1, 0, width, 0, 1, 0]);
export const pointBy = ([a, b, c, d, e, f]: Way, [x, y]: readonly number[]): [number, number] => [a * x! + b * y! + c, d * x! + e * y! + f];
/** A box stays a box where nothing was turned; else it is an outline. */
export function placeBy(way: Way, place: readonly number[] | readonly (readonly number[])[]): number[] | number[][] {
  if (typeof place[0] !== 'number') return (place as readonly (readonly number[])[]).map((one) => pointBy(way, one));
  const [left, top, right, bottom] = place as readonly number[];
  // Mirrored, its left is its right: a box with its sides the wrong way round would hold nothing.
  if (way[1] === 0 && way[3] === 0) { const [x0, y0] = pointBy(way, [left!, top!]), [x1, y1] = pointBy(way, [right!, bottom!]); return [way[0] < 0 ? x1 : x0, way[4] < 0 ? y1 : y0, way[0] < 0 ? x0 : x1, way[4] < 0 ? y0 : y1]; }
  return [[left!, top!], [right!, top!], [right!, bottom!], [left!, bottom!]].map((one) => pointBy(way, one));
}
/** A mask of the given photo as a mask of the picture that came out of it. */
export function coverBy(way: Way, { data, height, width }: Size & { readonly data: Uint8Array }, now: Size): Uint8Array {
  const [a, b, c, d, e, f] = back(way), out = new Uint8Array(now.width * now.height), at = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? 0 : data[y * width + x]!);
  for (let y = 0, p = 0; y < now.height; y += 1) for (let x = 0; x < now.width; x += 1, p += 1) {
    const u = a * (x + 0.5) + b * (y + 0.5) + c - 0.5, v = d * (x + 0.5) + e * (y + 0.5) + f - 0.5, left = Math.floor(u), top = Math.floor(v);
    if (left < -1 || top < -1 || left >= width || top >= height) continue;
    const s = u - left, t = v - top;
    out[p] = Math.round((at(left, top) * (1 - s) + at(left + 1, top) * s) * (1 - t) + (at(left, top + 1) * (1 - s) + at(left + 1, top + 1) * s) * t);
  }
  return out;
}
