/** The form of a logo that can be seen on a thing of nearly its own color, as shops have one drawn for dark cloth: one that is a single ink all light, or all dark on a light thing; any other as it is, with a light or dark edge round it. What is drawn inside a logo is never painted over. */
import { deltaE2000Lab, median, srgb8ToLab } from '@/lib/marketplace/color';

import { inkBox, type Picture } from './pictures';

const LIGHT = [244, 241, 234] as const, DARK = [28, 28, 30] as const;
/** Below this lightness (Lab) a thing takes the light form. */
const HALF_LIGHT = 55;
/** Within so many steps of its middle color, but for so few pixels, a logo is of one ink. Lettering on a badge is a few hundredths of it, and dark on dark it is still lettering. */
const ONE_INK = 8, MOST = 0.998;
/** The edge, as a share of the logo's shorter side, and at least in pixels. */
const EDGE = 0.03, LEAST_EDGE = 2;

export interface ShownLogo { readonly logo: Picture; /** What was done to it, to go on “it was printed …”. */ readonly how: string }
/** `under`: the lightness of what it lies on. The logo comes free of its ground. */
export function shownLogo(given: Picture, under: number): ShownLogo {
  const { data, height, width } = given, solid: number[] = [], tone = under < HALF_LIGHT ? LIGHT : DARK, called = under < HALF_LIGHT ? 'light' : 'dark';
  for (let p = 0; p < width * height; p += Math.max(1, Math.floor(width * height / 20_000))) if (data[p * 4 + 3]! > 200) solid.push(p);
  const colorOf = (p: number): ReturnType<typeof srgb8ToLab> => srgb8ToLab(data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!), usual = srgb8ToLab(median(solid.map((p) => data[p * 4]!)), median(solid.map((p) => data[p * 4 + 1]!)), median(solid.map((p) => data[p * 4 + 2]!)));
  if (solid.length && !isSheet(given) && solid.filter((p) => deltaE2000Lab(colorOf(p), usual) < ONE_INK).length >= solid.length * MOST) {
    const out = data.slice();
    for (let at = 0; at < out.length; at += 4) out.set(tone, at);
    return { logo: { ...given, data: out }, how: `in a ${called} color` };
  }
  return { logo: edged(given, tone), how: `with a thin ${called} edge round it` };
}

/** A label that fills its whole box would be an empty patch in one color. */
function isSheet(logo: Picture): boolean {
  const box = inkBox(logo);
  if (!box) return false;
  let full = 0, all = 0;
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { all += 1; full += Number(logo.data[(y * logo.width + x) * 4 + 3]! > 200); }
  return full > all * 0.9;
}

function edged({ data, height, width, ...more }: Picture, tone: readonly [number, number, number]): Picture {
  const by = Math.max(LEAST_EDGE, Math.round(Math.min(width, height) * EDGE)), wide = width + by * 2, high = height + by * 2, out = new Uint8ClampedArray(wide * high * 4), round: (readonly [number, number])[] = [];
  for (let v = -by; v <= by; v += 1) for (let u = -by; u <= by; u += 1) if (Math.hypot(u, v) <= by + 0.3) round.push([u, v]);
  const edge = new Uint8Array(wide * high), isRim = (x: number, y: number): boolean => ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).some(([u, v]) => { const s = x + u, t = y + v; return s < 0 || t < 0 || s >= width || t >= height || data[(t * width + s) * 4 + 3]! < 128; });
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (data[(y * width + x) * 4 + 3]! < 128) continue;
    edge[(y + by) * wide + x + by] = 1;
    if (isRim(x, y)) for (const [u, v] of round) edge[(y + by + v) * wide + x + by + u] = 1;
  }
  for (let p = 0; p < edge.length; p += 1) {
    const x = p % wide - by, y = Math.floor(p / wide) - by, from = x >= 0 && y >= 0 && x < width && y < height ? (y * width + x) * 4 : -1, share = from < 0 ? 0 : data[from + 3]! / 255;
    if (!edge[p] && !share) continue;
    // The logo's own soft rim lies over the edge, so no old ground shows between them.
    for (let c = 0; c < 3; c += 1) out[p * 4 + c] = share * (from < 0 ? 0 : data[from + c]!) + (1 - share) * tone[c]!;
    out[p * 4 + 3] = edge[p] ? 255 : data[from + 3]!;
  }
  return { ...more, width: wide, height: high, data: out };
}
