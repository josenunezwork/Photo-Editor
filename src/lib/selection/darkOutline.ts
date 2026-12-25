// The outline of a dark product on a dark ground. Black on teal cloth is a step of a few levels only, so the edge is read
// in the photo with its shadows lifted, and on a coarser grid in between, where the spots along a fold no longer count.

import { fitSubjectOutline } from './subjectOutline';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Mean level of the photo along an outline below which its edge lies in the dark, and the curve that lifts its shadows. */
const DARK_EDGE = 60, LIFT = 0.45;

/** Whether the outline of `seed` (a grid of `w` by `h`) runs through the dark of `photo`. */
export function outlineLiesInTheDark(seed: Uint8Array, w: number, h: number, { data, height, width }: Photo): boolean {
  let sum = 0, count = 0;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x;
    if (!seed[i] || (seed[i - 1] && seed[i + 1] && seed[i - w] && seed[i + w])) continue;
    const p = (Math.floor((y + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)) * 4;
    sum += data[p]! + data[p + 1]! + data[p + 2]!;
    count += 3;
  }
  return count > 0 && sum < count * DARK_EDGE;
}

/** `photo` with its shadows spread apart and its grain, which is spread as well, evened out over three by three pixels. */
function lifted({ data, height, width }: Photo): Photo {
  const curve = Float32Array.from({ length: 256 }, (_, v) => 255 * (v / 255) ** LIFT / 9), out = new Uint8Array(data.length).fill(255), row = width * 4;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const l = x > 0 ? -4 : 0, r = x < width - 1 ? 4 : 0, at = (y * width + x) * 4;
    for (let c = at; c < at + 3; c += 1) {
      const u = y > 0 ? c - row : c, d = y < height - 1 ? c + row : c;
      out[c] = Math.round(curve[data[u + l]!]! + curve[data[u]!]! + curve[data[u + r]!]! + curve[data[c + l]!]! + curve[data[c]!]! + curve[data[c + r]!]! + curve[data[d + l]!]! + curve[data[d]!]! + curve[data[d + r]!]!);
    }
  }
  return { width, height, data: out };
}

/** `seed` (0 or 255, on a grid of `w` by `h`) at `photo`'s size, 0 to 255. */
export function fitDarkOutline(seed: Uint8Array, w: number, h: number, photo: Photo): Uint8Array {
  const { height, width } = photo, light = lifted(photo);
  let line = fitSubjectOutline(seed, w, h, light);
  for (const part of [2, 1]) {
    const gw = Math.round(w / part), gh = Math.round(h / part), grid = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) grid[y * gw + x] = line[Math.floor((y + 0.5) * height / gh) * width + Math.floor((x + 0.5) * width / gw)]! >= 128 ? 255 : 0;
    line = fitSubjectOutline(grid, gw, gh, light);
  }
  return line;
}
