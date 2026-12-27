/** What a photo's product looks like beside another photo's: its tones, and its outline as seen from its own middle. */
import type { ConsistencyProduct } from '@/lib/library/projectConsistencyStore';
import type { PhotoPaper } from '@/lib/automation/agent/creativePartner/regions/paperOfPhoto';

export const OUTLINE_RAYS = 120;
export const TONE_BINS = 6;
const RAY = 2 * Math.PI / OUTLINE_RAYS;

/** Reads the product standing on the paper, or null when there is too little of it, or it runs out of the frame. */
export function readProduct({ product, outline, width, height }: PhotoPaper, data: Uint8Array): ConsistencyProduct | null {
  let count = 0, sumX = 0, sumY = 0, atEdge = 0;
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) if (product[i]) { count += 1; sumX += x + 0.5; sumY += y + 0.5; if (!x || !y || x === width - 1 || y === height - 1) atEdge += 1; }
  if (count < width * height * 0.01 || atEdge > (width + height) * 0.02) return null;
  const midX = sumX / count, midY = sumY / count, far = new Float64Array(OUTLINE_RAYS);
  const shows = (x: number, y: number) => {
    const u = x - 0.5, v = y - 0.5, x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
    const at = (px: number, py: number) => px < 0 || py < 0 || px >= width || py >= height ? 0 : outline[py * width + px]!;
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  };
  const longest = Math.hypot(width, height);
  for (let ray = 0; ray < OUTLINE_RAYS; ray += 1) {
    const cos = Math.cos(ray * RAY), sin = Math.sin(ray * RAY);
    let reach = longest;
    while (reach > 0 && shows(midX + cos * reach, midY + sin * reach) < 0.5) reach -= 0.5;
    far[ray] = Math.max(0, reach);
  }
  // Well inside, where no paper shines through.
  const levels = new Uint32Array(256), inside: number[] = [], in2 = Math.max(1, Math.round(Math.min(width, height) / 160));
  for (let y = in2; y < height - in2; y += 1) for (let x = in2; x < width - in2; x += 1) {
    const i = y * width + x;
    if (product[i] && product[i - in2] && product[i + in2] && product[i - in2 * width] && product[i + in2 * width]) { inside.push(i); levels[lumaByte(data, i * 4)]! += 1; }
  }
  if (inside.length < 60) return null;
  const bin = new Uint8Array(256), sums = new Float64Array(TONE_BINS * 4);
  for (let level = 0, seen = 0; level < 256; level += 1) { bin[level] = Math.min(TONE_BINS - 1, Math.floor((seen + levels[level]! / 2) * TONE_BINS / inside.length)); seen += levels[level]!; }
  for (const i of inside) { const to = bin[lumaByte(data, i * 4)]! * 4; for (let c = 0; c < 3; c += 1) sums[to + c]! += data[i * 4 + c]!; sums[to + 3]! += 1; }
  const tones = new Uint8Array(TONE_BINS * 3);
  for (let k = 0; k < TONE_BINS; k += 1) {
    // One flat tone can fill several bins; an empty one takes its neighbor's color.
    let from = k;
    while (from > 0 && !sums[from * 4 + 3]) from -= 1;
    while (from < TONE_BINS - 1 && !sums[from * 4 + 3]) from += 1;
    for (let c = 0; c < 3; c += 1) tones[k * 3 + c] = Math.round(sums[from * 4 + c]! / sums[from * 4 + 3]!);
  }
  const most = Math.max(...far);
  return { tones, outline: Uint8Array.from(far, reach => Math.round(reach / most * 255)), reach: most / Math.max(width, height), x: midX / width, y: midY / height };
}
const lumaByte = (data: Uint8Array, p: number) => Math.round(0.2126 * data[p]! + 0.7152 * data[p + 1]! + 0.0722 * data[p + 2]!);

/** The box round the outline, for the size and the place of the product; a stray pixel or two do not widen it. */
export function outlineBox({ outline, width, height }: PhotoPaper): { x: number; y: number; width: number; height: number } | null {
  const across = new Uint32Array(width), down = new Uint32Array(height);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) if (outline[i]) { across[x]! += 1; down[y]! += 1; }
  const x = across.findIndex(count => count > 2), y = down.findIndex(count => count > 2);
  return x < 0 || y < 0 ? null : { x, y, width: across.findLastIndex(count => count > 2) - x + 1, height: down.findLastIndex(count => count > 2) - y + 1 };
}

export interface OutlineFit {
  /** How far the outlines are from each other, as a share of the product's size. */
  readonly apart: number;
  /** Degrees `own` is turned clockwise against `other`; its size against the other's; and whether it shows the other way round. */
  readonly turn: number; readonly scale: number; readonly mirrored: boolean;
}

const MOST_TURN = 8;

/** Lays one product's outline on another's. The same thing from the same side fits within a few hundredths. */
export function fitOutline(own: ConsistencyProduct, other: ConsistencyProduct): OutlineFit {
  const read = (line: Uint8Array, ray: number) => { const at = ((ray % OUTLINE_RAYS) + OUTLINE_RAYS) % OUTLINE_RAYS, low = Math.floor(at), f = at - low; return line[low]! * (1 - f) + line[(low + 1) % OUTLINE_RAYS]! * f; };
  let best: OutlineFit = { apart: Infinity, turn: 0, scale: 1, mirrored: false };
  const tryTurn = (turn: number, mirrored: boolean) => {
    let both = 0, squares = 0, mine = 0;
    const pairs: [number, number][] = [];
    for (let ray = 0; ray < OUTLINE_RAYS; ray += 1) {
      const from = ray - turn / 360 * OUTLINE_RAYS, a = own.outline[ray]!, b = read(other.outline, mirrored ? OUTLINE_RAYS / 2 - from : from);
      pairs.push([a, b]); both += a * b; squares += b * b; mine += a * a;
    }
    const scale = both / squares;
    // A strap or a scrap of shadow that only one of them shows must not decide.
    const off = pairs.map(([a, b]) => Math.abs(a - b * scale)).sort((p, q) => p - q).slice(0, Math.round(OUTLINE_RAYS * 0.9));
    const apart = Math.sqrt(off.reduce((sum, gap) => sum + gap * gap, 0) / off.length) / Math.sqrt(mine / OUTLINE_RAYS);
    if (apart < best.apart) best = { apart, turn, scale: scale * own.reach / other.reach, mirrored };
  };
  for (const mirrored of [false, true]) for (let turn = -MOST_TURN; turn <= MOST_TURN; turn += 1) tryTurn(turn, mirrored);
  const { turn: near, mirrored } = best;
  for (let turn = near - 0.9; turn < near + 0.95; turn += 0.1) tryTurn(turn, mirrored);
  return best;
}
