/** For tests of photos of a set: the app's own code cuts and measures them, and only what the trained finder sees is replaced, by what differs from the color of the photo's rim. */
import { boxOf } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import { knowCut } from '@/lib/automation/askSet/knowCut';
import type { cutOut } from '@/lib/automation/cutTool/cutOut';

import type { SetHands } from './pyDeskSets';

const FAR = 34;
export function standsOut({ data, height, width }: Pixels): Uint8Array {
  const middle = [0, 1, 2].map((c) => { const rim: number[] = []; for (let x = 0; x < width; x += 1) for (const y of [0, 1, height - 2, height - 1]) rim.push(data[(y * width + x) * 4 + c]!); return rim.sort((a, b) => a - b)[rim.length >> 1]!; });
  return Uint8Array.from({ length: width * height }, (_, p) => (Math.max(...middle.map((one, c) => Math.abs(data[p * 4 + c]! - one))) > FAR ? 255 : 0));
}

const cutBy = (seenIn: (photo: Pixels) => Uint8Array): typeof cutOut => ({ photo }) => {
  const { data, width } = photo, seen = seenIn(photo), { bottom, left, right, top } = boxOf(seen, width, 128)!, size = { width: right - left, height: bottom - top }, pixels = new Uint8ClampedArray(size.width * size.height * 4);
  for (let y = 0; y < size.height; y += 1) for (let x = 0; x < size.width; x += 1) { const from = (y + top) * width + x + left, to = (y * size.width + x) * 4; pixels.set(data.subarray(from * 4, from * 4 + 3), to); pixels[to + 3] = seen[from]!; }
  return Promise.resolve({ ok: true, use: 'yes', say: [], report: { by: 'finder', agrees: null, empty: { side: 'top', share: 0 } }, thing: 'the product', left, top, pixels: { ...size, data: pixels } } as unknown as Awaited<ReturnType<typeof cutOut>>);
};
export const knowBy = (seenIn: (photo: Pixels) => Uint8Array): SetHands['know'] => (photo, print, signal) => knowCut(photo, { name: print, print, how: {} }, { cover: (whole) => Promise.resolve(seenIn(whole)), cut: cutBy(seenIn) }, signal);
