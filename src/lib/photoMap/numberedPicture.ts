import { middles } from './partFacts';
import type { MapPicture, PartMap } from './partsOfPhoto';

/** The digits as five rows of three dots, the upper row first: drawn the same everywhere, and readable at a few pixels. */
const ROWS: readonly (readonly number[])[] = [
  [7, 5, 5, 5, 7], [2, 6, 2, 2, 7], [7, 1, 7, 4, 7], [7, 1, 7, 1, 7], [5, 5, 7, 1, 1], [7, 4, 7, 1, 7], [7, 4, 7, 5, 7], [7, 1, 2, 2, 2], [7, 5, 7, 5, 7], [7, 5, 7, 1, 7],
];

/** The photo with a thin line round every part and its number in the middle of it. Four bytes a pixel, as large as `picture`. With `selected`, one value for each pixel of the map, the rest is dark. */
export function numberedPicture({ width, height, data }: MapPicture, map: PartMap, selected?: Float32Array): Uint8ClampedArray<ArrayBuffer> {
  const cell = (x: number, y: number) => Math.min(map.height - 1, Math.floor((y + 0.5) * map.height / height)) * map.width + Math.min(map.width - 1, Math.floor((x + 0.5) * map.width / width));
  const at = (x: number, y: number) => map.labels[cell(x, y)]!;
  const out = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => ((i & 3) === 3 ? 255 : selected && selected[cell((i >> 2) % width, Math.floor((i >> 2) / width))]! < 0.5 ? data[i]! * 0.25 : data[i]!));
  const put = (x: number, y: number, v: number) => { if (x >= 0 && y >= 0 && x < width && y < height) out.fill(v, (y * width + x) * 4, (y * width + x) * 4 + 3); };
  // White beside black, so that the line shows on any ground.
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const own = at(x, y);
    if (x + 1 < width && at(x + 1, y) !== own) { put(x, y, 255); put(x + 1, y, 0); } else if (y + 1 < height && at(x, y + 1) !== own) { put(x, y, 255); put(x, y + 1, 0); }
  }
  const middle = middles(map, map.parts), k = width / map.width;
  for (let number = 1; number <= map.parts; number += 1) {
    const text = [...String(number)].map(Number), dot = middle.room[number]! * k > 22 ? 4 : middle.room[number]! * k > 9 ? 3 : 2, w = (text.length * 4 - 1) * dot, h = 5 * dot;
    const left = Math.round(Math.min(width - w - dot, Math.max(dot, (middle.x[number]! + 0.5) * k - w / 2))), top = Math.round(Math.min(height - h - dot, Math.max(dot, (middle.y[number]! + 0.5) * k - h / 2)));
    for (let y = -dot; y < h + dot; y += 1) for (let x = -dot; x < w + dot; x += 1) put(left + x, top + y, 0);
    text.forEach((digit, i) => { for (let y = 0; y < h; y += 1) for (let x = 0; x < 3 * dot; x += 1) if ((ROWS[digit]![Math.floor(y / dot)]! >> (2 - Math.floor(x / dot))) & 1) put(left + i * 4 * dot + x, top + y, 255); });
  }
  return out;
}
