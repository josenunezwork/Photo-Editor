/**
 * What stands behind a tree: the sky, or land.
 *
 * Light between dark twigs can be sky, and it can be snow or pale rock on a slope. To the left and right of the tree one
 * sees which it is, so each pixel asks what comes first in its row: open sky, or land in the light. Such land is a broad
 * place. Fine twigs before the sky look as pale as rock from afar, but there is always a darker branch close by.
 */
import { boxBlur } from './skyGuidedFilter';

interface BehindInput {
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  /** 1 where the open sky was found. */
  readonly inside: Uint8Array;
  readonly w: number;
  readonly h: number;
}

/** 1 for each pixel of a broad place that is light and does not have the very color of the sky. */
function landInLight({ r, g, b, inside, w, h }: BehindInput): Uint8Array {
  const n = w * h;
  const light = new Float32Array(n);
  let skyR = 1, skyG = 1, skyB = 1, same = 0.05;
  for (let y = 0; y < h; y += 1) {
    let sumR = 0, sumG = 0, sumB = 0, squares = 0, count = 0;
    for (let i = y * w; i < (y + 1) * w; i += 1) if (inside[i]) {
      sumR += r[i]!; sumG += g[i]!; sumB += b[i]!; squares += r[i]! ** 2 + g[i]! ** 2 + b[i]! ** 2; count += 1;
    }
    if (count >= 4) {
      skyR = sumR / count; skyG = sumG / count; skyB = sumB / count;
      same = Math.min(0.12, 0.05 + Math.sqrt(Math.max(0, squares / count - skyR ** 2 - skyG ** 2 - skyB ** 2)));
    }
    const dark = Math.min(0.46, 0.3 * skyR + 0.59 * skyG + 0.11 * skyB - 0.18);
    for (let i = y * w; i < (y + 1) * w; i += 1) {
      if (inside[i] || 0.3 * r[i]! + 0.59 * g[i]! + 0.11 * b[i]! <= dark) continue;
      if (Math.hypot(r[i]! - skyR, g[i]! - skyG, b[i]! - skyB) > same) light[i] = 1;
    }
  }

  const half = Math.max(2, Math.round(w * 0.003));
  const isCore = boxBlur(light, w, h, half).map((share) => (share > 0.9 ? 1 : 0));
  const land = Uint8Array.from(boxBlur(isCore, w, h, half), (share, i) => (share > 0 && light[i] ? 1 : 0));

  const least = (half * 4) ** 2, seen = new Uint8Array(n);
  for (let start = 0; start < n; start += 1) {
    if (!land[start] || seen[start]) continue;
    const place = [start];
    seen[start] = 1;
    for (let k = 0; k < place.length; k += 1) {
      const i = place[k]!, x = i % w;
      for (const next of [x > 0 ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w]) {
        if (next >= 0 && next < n && land[next] && !seen[next]) { seen[next] = 1; place.push(next); }
      }
    }
    if (place.length < least) for (const i of place) land[i] = 0;
  }
  return land;
}

/** 1 where the sky goes on behind what stands in front, 0 where land does. */
export function skyBehind(photo: BehindInput): Uint8Array {
  const { inside, w, h } = photo;
  const land = landInLight(photo);
  const behind = new Uint8Array(w * h);
  // The distance to what comes first: above 0 for sky, below 0 for land, 0 where the picture ends before either.
  const toLeft = new Int32Array(w), toRight = new Int32Array(w);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (const [step, first] of [[1, toLeft], [-1, toRight]] as const) {
      let seen = 0;
      for (let x = step > 0 ? 0 : w - 1; x >= 0 && x < w; x += step) {
        if (inside[row + x]) seen = 1;
        else if (land[row + x]) seen = -1;
        else if (seen !== 0) seen += Math.sign(seen);
        first[x] = seen;
      }
    }
    for (let x = 0; x < w; x += 1) {
      const left = toLeft[x]!, right = toRight[x]!;
      const nearer = left === 0 ? right : right === 0 || Math.abs(left) <= Math.abs(right) ? left : right;
      behind[row + x] = nearer >= 0 ? 1 : 0;
    }
  }
  return behind;
}
