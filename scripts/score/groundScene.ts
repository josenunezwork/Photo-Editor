/**
 * One product on plain colored paper with a shadow, made by program from a cut-out, so that its outline is known. The light
 * of the shadow is taken off the paper in linear light: a shadow is the same paper, darker.
 */
import { randomFrom } from './removeScene';

export interface Raster { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
type Shadow = 'soft' | 'hard' | 'double';
/**
 * Worked on; only counted; two products more, first counted when the first round of work was done; and five more on paper of
 * other colors after the second, and again after the third.
 */
export const HALVES = ['work', 'count', 'fresh', 'last', 'unseen'] as const;
type Half = (typeof HALVES)[number];
export interface GroundCase {
  readonly half: Half;
  readonly product: string;
  /** One color, or two: from top to bottom, or from left to right with `side`. */
  readonly ground: readonly string[];
  readonly side?: true;
  readonly shadow: Shadow;
  readonly size: readonly [number, number];
  /** The product's longer side as a share of the shorter side of the photo. */
  readonly fill: number;
  readonly at: readonly [number, number];
  readonly look: 'keep' | 'remove';
}

/** Even, running lighter to darker, warm, cold and gray paper. */
const GROUNDS: readonly (readonly [readonly string[], true?])[] = [
  [['#e6dccb']], [['#e9dfd0', '#c9bca9']], [['#cfe8dc']], [['#c4ddd0', '#e2f0e9'], true], [['#f0d6a0']],
  [['#e8c9bd', '#d8b3a5']], [['#c3d3e4']], [['#bcbfc3']], [['#d5d8dc', '#a2a6ac']], [['#74777b']],
];
const OTHER_GROUNDS: Partial<Record<Half, typeof GROUNDS>> = { last: [
  [['#dfe3c8']], [['#c9bcd8', '#b3a3c6']], [['#f3d3c4']], [['#9db3ab', '#7f978e'], true], [['#c98f6b']],
  [['#a9b7c6', '#8d9bab']], [['#f2e6a8']], [['#8c8279']], [['#b8d4dc', '#dcebee']], [['#cfcac2']],
], unseen: [
  [['#d9c2a0']], [['#8fae9b', '#a9c4b3']], [['#eec9d2']], [['#6f7f92']], [['#f4d9b8', '#e3bf95'], true],
  [['#b9b2a6']], [['#cdd9b0', '#b4c38f']], [['#d6cfe6']], [['#a8674f']], [['#dbe4e6', '#bccacf'], true],
] };
const SHADOWS: readonly Shadow[] = ['soft', 'hard', 'double'];
/** The halves share no product: handles, straps, white soles, white and shiny things and glass are in both or in the counted one. */
const PRODUCTS = {
  work: ['clay-mug', 'coral-shoe', 'navy-backpack', 'blue-candle', 'ribbed-vase', 'candle-amber', 'cream-headphones'],
  count: ['green-mug', 'new-sneaker', 'floor-backpack', 'steel-bottle', 'linen-lamp', 'desk-lamp3', 'bath-bottle', 'knit-sneaker'],
  fresh: ['steel-bottle', 'knit-sneaker'],
  last: ['desk-lamp', 'sage-mug', 'potted-plant', 'desk-lamp2', 'brush-cup'],
  unseen: ['cat-basket', 'cat-bowl', 'cat-mug', 'cat-cushion', 'cat-candle'],
} as const;
const SIZES = [[2000, 1500], [1600, 1600], [6000, 4000], [1500, 2000], [2400, 1600], [4000, 6000]] as const;

export const CASES: readonly GroundCase[] = HALVES.flatMap((half, h) => (OTHER_GROUNDS[half] ?? GROUNDS).flatMap(([ground, side], g) => SHADOWS.slice(0, h < 2 ? 3 : 2).map((shadow, s): GroundCase => {
  const isOther = half in OTHER_GROUNDS, n = isOther ? g * 2 + s : g * 3 + s, products = PRODUCTS[half], random = randomFrom(h * 100 + n + 7);
  return { half, product: products[(isOther ? n : n + g) % products.length]!, ground, ...(side ? { side } : {}), shadow, size: SIZES[(n + h) % SIZES.length]!,
    fill: 0.5 + 0.28 * random(), at: [0.44 + 0.12 * random(), 0.44 + 0.1 * random()], look: (n + h) % 2 ? 'remove' : 'keep' };
})));

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
const encoded = (v: number): number => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const rgbOf = (color: string) => [1, 3, 5].map((at) => LINEAR[parseInt(color.slice(at, at + 2), 16)]!);

/** Three box means in a row, which is close to a Gaussian. */
function blur(plane: Float32Array, w: number, h: number, radius: number): Float32Array {
  let from = plane;
  const pass = (length: number, lines: number, step: number, next: number) => {
    const out = new Float32Array(from.length), span = 2 * radius + 1;
    for (let line = 0; line < lines; line += 1) {
      let sum = 0;
      for (let k = 0; k < Math.min(radius, length); k += 1) sum += from[line * next + k * step]!;
      for (let k = 0; k < length; k += 1) {
        if (k + radius < length) sum += from[line * next + (k + radius) * step]!;
        if (k - radius - 1 >= 0) sum -= from[line * next + (k - radius - 1) * step]!;
        out[line * next + k * step] = sum / span;
      }
    }
    from = out;
  };
  if (radius > 0) for (let i = 0; i < 3; i += 1) { pass(w, h, 1, w); pass(h, w, w, 1); }
  return from;
}

/** A plane read between its points; nothing outside it. */
function read(plane: ArrayLike<number>, w: number, h: number, x: number, y: number, step = 1, part = 0): number {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, at = (a: number, b: number) => (a < 0 || b < 0 || a >= w || b >= h ? 0 : plane[(b * w + a) * step + part]!);
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}

/** `share`: how much of each point the product covers. */
export function sceneOf(one: GroundCase, thing: Pick<Raster, 'width' | 'height'> & { readonly data: ArrayLike<number> }, seed: number): { readonly photo: Raster; readonly share: Uint8Array } {
  const [width, height] = one.size, random = randomFrom(seed + 1), scale = (Math.min(width, height) * one.fill) / Math.max(thing.width, thing.height);
  const w = thing.width * scale, h = thing.height * scale, left = width * one.at[0] - w / 2, top = height * one.at[1] - h / 2, foot = top + h;
  // The shadow, on a quarter of the size: the thing laid flat on the floor, once or twice, and a dark line where it stands.
  const by = 4, sw = Math.ceil(width / by), sh = Math.ceil(height / by), unit = Math.max(w, h) / by, cast = new Float32Array(sw * sh).fill(1), alpha = thing.data;
  const lay = (lean: number, flat: number, strength: number, soft: number) => {
    const plane = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) {
      const up = (foot - 0.03 * h - (y + 0.5) * by) / flat;
      if (up > -0.02 * h && up < h) plane[y * sw + x] = read(alpha, thing.width, thing.height, ((x + 0.5) * by - left - lean * up) / scale, (h - up) / scale, 4, 3) / 255;
    }
    blur(plane, sw, sh, Math.round(soft * unit)).forEach((value, i) => { cast[i]! *= 1 - strength * Math.min(1, value); });
  };
  const lean = random() < 0.5 ? -1 : 1;
  if (one.shadow === 'soft') lay(0.5 * lean, 0.12, 0.45, 0.022);
  else if (one.shadow === 'hard') lay(0.9 * lean, 0.3, 0.42, 0.003);
  else { lay(0.8, 0.22, 0.3, 0.014); lay(-0.7, 0.2, 0.22, 0.02); }
  lay(0, 0.03, 0.55, 0.008);
  const [from, to] = [rgbOf(one.ground[0]!), rgbOf(one.ground.at(-1)!)], data = new Uint8ClampedArray(width * height * 4), share = new Uint8Array(width * height), out = [0, 0, 0];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x, t = one.side ? x / width : y / height, dark = read(cast, sw, sh, Math.min(sw - 1, Math.max(0, x / by - 0.5)), Math.min(sh - 1, Math.max(0, y / by - 0.5)));
    // The corners a little darker, as a lens makes them, and a grain that no two points share.
    const lens = 1 - 0.1 * ((x / width - 0.5) ** 2 + (y / height - 0.5) ** 2), grain = (random() + random() - 1) * 3;
    for (let c = 0; c < 3; c += 1) out[c] = (from[c]! * (1 - t) + to[c]! * t) * dark * lens;
    const u = (x + 0.5 - left) / scale - 0.5, v = (y + 0.5 - top) / scale - 0.5, inside = u > -1 && v > -1 && u < thing.width && v < thing.height, covers = inside ? read(alpha, thing.width, thing.height, u, v, 4, 3) / 255 : 0;
    if (covers > 0) for (let c = 0; c < 3; c += 1) out[c] = out[c]! * (1 - covers) + covers * LINEAR[Math.round(read(alpha, thing.width, thing.height, Math.min(thing.width - 1, Math.max(0, u)), Math.min(thing.height - 1, Math.max(0, v)), 4, c))]!;
    for (let c = 0; c < 3; c += 1) data[i * 4 + c] = encoded(out[c]!) + grain;
    data[i * 4 + 3] = 255; share[i] = Math.round(255 * covers);
  }
  return { photo: { width, height, data }, share };
}
