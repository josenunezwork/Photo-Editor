/** What a photo's product looks like beside another photo's: its tones, and its outline as seen from its own middle. */
import type { ConsistencyProduct } from '@/lib/library/projectConsistencyStore';
import type { PhotoPaper } from '@/lib/automation/agent/creativePartner/regions/paperOfPhoto';

export const OUTLINE_RAYS = 120;
/** The spots a product's colors are read at: directions from its middle, and steps on the way to its rim. */
const SPOT_RAYS = 24, SPOT_STEPS = [0.22, 0.44, 0.62, 0.76, 0.88] as const;
export const SPOTS = SPOT_RAYS * SPOT_STEPS.length;
const RAY = 2 * Math.PI / OUTLINE_RAYS;

/**
 * The mean color of the brightest hundredth of the product, a good way inside its rim: along the rim the outline takes a
 * strip of paper along, which would pass for a white glint in the light of just that paper.
 */
function glintOf({ product, width, height }: PhotoPaper, data: Uint8Array): [number, number, number] {
  const steps = stepsInside(product, width, height), least = Math.max(3, steps.reduce((most, own) => Math.max(most, own), 0) / 4), inside: { readonly at: number; readonly level: number }[] = [];
  for (let i = 0; i < steps.length; i += 1) if (steps[i]! >= least) inside.push({ at: i * 4, level: 0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]! });
  const bright = inside.sort((a, b) => b.level - a.level).slice(0, Math.max(5, Math.round(inside.length / 100)));
  return [0, 1, 2].map(c => bright.reduce((sum, { at }) => sum + data[at + c]!, 0) / Math.max(1, bright.length)) as [number, number, number];
}

/** How many steps each pixel of `mask` lies from the nearest one that is not in it. */
function stepsInside(mask: Uint8Array, width: number, height: number): Int32Array {
  const steps = Int32Array.from(mask, on => on ? width + height : 0);
  for (let i = 0; i < steps.length; i += 1) if (steps[i]) steps[i] = Math.min(steps[i]!, i % width ? steps[i - 1]! + 1 : 1, i >= width ? steps[i - width]! + 1 : 1);
  for (let i = steps.length - 1; i >= 0; i -= 1) if (steps[i]) steps[i] = Math.min(steps[i]!, i % width < width - 1 ? steps[i + 1]! + 1 : 1, i < steps.length - width ? steps[i + width]! + 1 : 1);
  return steps;
}

/** Reads the product standing on the paper, or null when there is too little of it, or it runs out of the frame. */
export function readProduct(paper: PhotoPaper, data: Uint8Array): ConsistencyProduct | null {
  const { product, band: silhouette, width, height } = paper;
  let count = 0, sumX = 0, sumY = 0, atEdge = 0;
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) if (silhouette[i]) { count += 1; sumX += x + 0.5; sumY += y + 0.5; if (!x || !y || x === width - 1 || y === height - 1) atEdge += 1; }
  if (count < width * height * 0.01 || atEdge > (width + height) * 0.02) return null;
  const midX = sumX / count, midY = sumY / count, far = new Float64Array(OUTLINE_RAYS);
  const shows = (x: number, y: number) => {
    const u = x - 0.5, v = y - 0.5, x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
    const at = (px: number, py: number) => px < 0 || py < 0 || px >= width || py >= height ? 0 : silhouette[py * width + px]!;
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  };
  const longest = Math.hypot(width, height);
  for (let ray = 0; ray < OUTLINE_RAYS; ray += 1) {
    const cos = Math.cos(ray * RAY), sin = Math.sin(ray * RAY);
    let reach = longest;
    while (reach > 0 && shows(midX + cos * reach, midY + sin * reach) < 0.5) reach -= 0.5;
    far[ray] = Math.max(0, reach);
  }
  const most = Math.max(...far), spots = new Uint8Array(SPOTS * 3), near = Math.max(1, Math.round(most * 0.03));
  for (let ray = 0, spot = 0; ray < SPOT_RAYS; ray += 1) for (const step of SPOT_STEPS) {
    const angle = ray * 2 * Math.PI / SPOT_RAYS, reach = far[ray * OUTLINE_RAYS / SPOT_RAYS]! * step, x = Math.floor(midX + Math.cos(angle) * reach), y = Math.floor(midY + Math.sin(angle) * reach);
    const sum = [0, 0, 0]; let seen = 0, on = 0;
    for (let py = Math.max(0, y - near); py <= Math.min(height - 1, y + near); py += 1) for (let px = Math.max(0, x - near); px <= Math.min(width - 1, x + near); px += 1) {
      const i = py * width + px;
      for (let c = 0; c < 3; c += 1) sum[c]! += data[i * 4 + c]!;
      seen += 1; on += product[i]!;
    }
    // A spot that shows paper through an opening says nothing about the product: black marks it.
    if (on > seen * 0.9) for (let c = 0; c < 3; c += 1) spots[spot * 3 + c] = Math.max(1, Math.round(sum[c]! / seen));
    spot += 1;
  }
  return { spots, outline: Uint8Array.from(far, reach => Math.round(reach / most * 255)), glint: glintOf(paper, data), reach: most / Math.max(width, height), x: midX / width, y: midY / height };
}

type Rgb = readonly [number, number, number];
/** The colors of `product` at the spots where another product, laid on it as `fit` says, has its own; null where paper shows. */
export function spotsLike({ spots }: ConsistencyProduct, { mirrored }: Pick<OutlineFit, 'mirrored'>): readonly (Rgb | null)[] {
  return Array.from({ length: SPOTS }, (_, spot) => {
    const step = spot % SPOT_STEPS.length, ray = (spot - step) / SPOT_STEPS.length, from = ((mirrored ? (SPOT_RAYS * 1.5 - ray) % SPOT_RAYS : ray) * SPOT_STEPS.length + step) * 3;
    return spots[from] || spots[from + 1] || spots[from + 2] ? [spots[from]!, spots[from + 1]!, spots[from + 2]!] : null;
  });
}

/** The box round the outline, for the size and the place of the product; a stray pixel or two do not widen it. */
export function outlineBox({ outline, width, height }: PhotoPaper): { x: number; y: number; width: number; height: number } | null {
  const across = new Uint32Array(width), down = new Uint32Array(height);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) if (outline[i]) { across[x]! += 1; down[y]! += 1; }
  const [x, right, y, bottom] = [across, down].flatMap(line => { const on = [...line.keys()].filter(at => line[at]! > 2); return [on[0] ?? -1, on.at(-1) ?? -1]; }) as [number, number, number, number];
  return x < 0 || y < 0 ? null : { x, y, width: right - x + 1, height: bottom - y + 1 };
}

export interface OutlineFit {
  /** How far the outlines are from each other, as a share of the product's size. */
  readonly apart: number;
  /** The same with neither of them turned: a real turn makes it much the larger of the two, a ragged outline does not. */
  readonly unturned: number;
  /** Degrees `own` is turned clockwise against `other`; its size against the other's; and whether it shows the other way round. */
  readonly turn: number; readonly scale: number; readonly mirrored: boolean;
}

const MOST_TURN = 8;

/** How well the light and dark parts of two products run alike, from -1 to 1. */
function likeness(own: ConsistencyProduct, other: ConsistencyProduct, mirrored: boolean): number {
  const mine = spotsLike(own, { mirrored: false }), pairs = spotsLike(other, { mirrored }).flatMap((rgb, spot) => rgb && mine[spot] ? [[rgb[1], mine[spot][1]] as const] : []);
  const [x, y] = [0, 1].map(k => pairs.reduce((sum, pair) => sum + pair[k]!, 0) / pairs.length) as [number, number];
  const [xy, xx, yy] = pairs.reduce(([p, q, r], [a, b]) => [p + (a - x) * (b - y), q + (a - x) ** 2, r + (b - y) ** 2], [0, 0, 0] as [number, number, number]);
  return xy / Math.sqrt(xx * yy || 1);
}

/** Lays one product's outline on another's. The same thing from the same side fits within a few hundredths. */
export function fitOutline(own: ConsistencyProduct, other: ConsistencyProduct): OutlineFit {
  const read = (line: Uint8Array, ray: number) => { const at = ((ray % OUTLINE_RAYS) + OUTLINE_RAYS) % OUTLINE_RAYS, low = Math.floor(at), f = at - low; return line[low]! * (1 - f) + line[(low + 1) % OUTLINE_RAYS]! * f; };
  const nothing: OutlineFit = { apart: Infinity, unturned: Infinity, turn: 0, scale: 1, mirrored: false };
  let best = nothing;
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
    if (apart < best.apart) best = { apart, unturned: Infinity, turn, scale: scale * own.reach / other.reach, mirrored };
    return apart;
  };
  const [asIs, turnedRound] = [false, true].map(mirrored => {
    best = nothing;
    for (let turn = -MOST_TURN; turn <= MOST_TURN; turn += 1) tryTurn(turn, mirrored);
    const near = best.turn;
    for (let turn = near - 0.9; turn < near + 0.95; turn += 0.1) tryTurn(turn, mirrored);
    return { ...best, unturned: tryTurn(0, mirrored) };
  }) as [OutlineFit, OutlineFit];
  // An outline alike on both sides does not say which way round the product stands; its light and dark parts do.
  if (Math.abs(asIs.apart - turnedRound.apart) < 0.015) return likeness(own, other, true) > likeness(own, other, false) ? turnedRound : asIs;
  return asIs.apart < turnedRound.apart ? asIs : turnedRound;
}
