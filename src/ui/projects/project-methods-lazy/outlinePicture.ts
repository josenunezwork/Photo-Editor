import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { ShownBox, ShownPhoto } from '@/lib/automation/generalImage/shownOutline';

const LINEAR = Float64Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));
const toCode = (linear: number) => Math.round(255 * linearToSrgbChannel(Math.max(0, Math.min(1, linear))));
/** Room around the product, as a share of its longer side. */
const ROOM = 0.08;

export interface OutlinePicture {
  readonly photo: ShownPhoto;
  /** The places given, from 0 to 1 of the picture's own sides. */
  readonly places: readonly ShownBox[];
}

/** A small square picture of what `mask` holds, on `background`, averaged in linear light. Null when it holds nothing. */
export function outlinePicture({ width, height, rgba }: ShownPhoto, mask: Uint8Array, background: readonly [number, number, number], places: readonly ShownBox[], edge = 440): OutlinePicture | null {
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (mask[y * width + x]) {
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    bottom = y;
  }
  if (right < 0) return null;
  const longer = Math.max(right - left, bottom - top) + 1, side = longer + 2 * Math.ceil(longer * ROOM);
  const x0 = Math.floor((left + right + 1 - side) / 2), y0 = Math.floor((top + bottom + 1 - side) / 2);
  // Never larger than the piece itself, so every small pixel has photo pixels of its own.
  const size = Math.min(edge, side), sums = new Float64Array(size * size * 4), across = new Uint32Array(size);
  const bin = (at: number) => Math.floor(at * size / side);
  for (let at = 0; at < side; at += 1) across[bin(at)]! += 1;
  for (let y = top; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) {
    const from = y * width + x;
    if (!mask[from]) continue;
    const to = (bin(y - y0) * size + bin(x - x0)) * 4;
    for (let c = 0; c < 3; c += 1) sums[to + c]! += LINEAR[rgba[from * 4 + c]!]!;
    sums[to + 3]! += 1;
  }
  const small = new Uint8Array(size * size * 4), ground = background.map(code => LINEAR[code]!);
  for (let i = 0; i < size * size; i += 1) {
    const all = across[i % size]! * across[Math.floor(i / size)]!, open = all - sums[i * 4 + 3]!;
    for (let c = 0; c < 3; c += 1) small[i * 4 + c] = toCode((sums[i * 4 + c]! + open * ground[c]!) / all);
    small[i * 4 + 3] = 255;
  }
  const inX = (share: number) => Math.max(0, Math.min(1, (share * width - x0) / side)), inY = (share: number) => Math.max(0, Math.min(1, (share * height - y0) / side));
  return { photo: { width: size, height: size, rgba: small }, places: places.map(p => ({ left: inX(p.left), right: inX(p.right), top: inY(p.top), bottom: inY(p.bottom) })) };
}
