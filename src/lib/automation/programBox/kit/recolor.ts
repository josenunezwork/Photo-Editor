/** Recolors a solid-colored thing in OKLab while keeping its shading, either alone or blended into its photo without an edge rim. */
import { keptParts, partsBack, type RecolorOptions } from './keptParts';
import { ofMainColor, pictureIn } from './mainColor';
import { isPart } from './partOf';
import { change, checkedPicture, readColor } from './pictures';
import type { Named } from './setting';

type Lab = readonly [number, number, number];

const linear = (channel: number): number => {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

const srgb = (channel: number): number =>
  255 * (channel <= 0.0031308 ? 12.92 * Math.max(0, channel) : 1.055 * channel ** (1 / 2.4) - 0.055);

/** Converts sRGB 0..255 into OKLab so hue and chroma shift without losing shading. */
function rgbToOklab(r: number, g: number, b: number): Lab {
  const lr = linear(r), lg = linear(g), lb = linear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb(L: number, a: number, b: number): readonly [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    srgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    srgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    srgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** Average OKLab of opaque pixels, sampled every fourth pixel first for speed. */
function meanOklab(data: Uint8ClampedArray): Lab {
  let sumL = 0, sumA = 0, sumB = 0, count = 0;
  for (let i = 0; i < data.length; i += 16) {
    if (data[i + 3]! < 200) continue;
    const [L, a, b] = rgbToOklab(data[i]!, data[i + 1]!, data[i + 2]!);
    sumL += L; sumA += a; sumB += b; count += 1;
  }
  if (!count) {
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! === 0) continue;
      const [L, a, b] = rgbToOklab(data[i]!, data[i + 1]!, data[i + 2]!);
      sumL += L; sumA += a; sumB += b; count += 1;
    }
  }
  const by = Math.max(1, count);
  return [sumL / by, sumA / by, sumB / by];
}

const carried = ({ cutOff, name }: Named): { readonly name?: string; readonly cutOff?: readonly string[] } => ({
  ...(name === undefined ? {} : { name }),
  ...(cutOff === undefined ? {} : { cutOff }),
});

/** From this chroma on, in OKLab, a thing has a clear color; a pixel is wholly the thing's from this share of it on; and so much lighter than the middle of the thing, its own strength of color counts in full. */
const COLORED = 0.05, BLENDED = 0.3, LIT = 0.1;
/** A thing of a pale or a dark color, still from this chroma on, has a color, too: only what lies on the other side of gray is no part of it, like the leather on a navy bag or the wax in a pale blue jar. */
const /** Below this lightness a small difference is noise in the black, and no light that a new color should show as much. */ DIM = 0.35, LESS = 0.6, TINGED = 0.02, OTHER = -0.7, SAME = -0.2;
/** Next to black one step of the 256 in a file is a large step in this lightness, and a black thing has only the blocks of its JPEG there: below TOE it goes on straight, so they stay as faint in the new color. `much`: 1 for a black thing, 0 for one on which black is another stuff. */
const TOE = 0.12, evenly = (light: number, much: number): number => (light < TOE ? light + ((light ** 3 / TOE ** 2 + 2 * TOE) / 3 - light) * much : light);

/** White letters are all as bright as a gleam. Lighter than the thing by less than this, in its lightness, nothing on it gleams. */
const NO_GLEAM = 0.05;
/** On a white thing the side in the light is nearly as bright as a gleam, but it is wide: from PALE on a gleam is only what is brighter than most of the thing, or the lit side of a white candle would be milky in dark red. */
const PALE = 0.7, MOST = 0.98;
function litOklab(data: Uint8ClampedArray, mean: number): number {
  const much = Math.min(1, Math.max(0, (mean - PALE) / 0.15));
  if (!much) return mean;
  const counts = new Uint32Array(256), stride = data.length > 160_000 ? 16 : 4;
  let all = 0, sum = 0, at = 0;
  for (let i = 0; i < data.length; i += stride) if (data[i + 3]! >= 250) { counts[Math.min(255, Math.round(rgbToOklab(data[i]!, data[i + 1]!, data[i + 2]!)[0] * 255))]! += 1; all += 1; }
  while (at < 255 && (sum += counts[at]!) < all * MOST) at += 1;
  return mean + Math.max(0, at / 255 - mean) * much;
}

function recolorAlone(thing: Named, color: string): Named {
  const source = checkedPicture(thing);
  const [tr, tg, tb] = readColor(color);
  const [targetL, targetA, targetB] = rgbToOklab(tr, tg, tb);
  const [mean, meanA, meanB] = meanOklab(source.data), black = Math.min(1, Math.max(0, DIM - mean) * 10), meanL = evenly(mean, black), lit = Math.max(meanL, litOklab(source.data, mean));
  // A thing of a clear color can carry print or metal that has none of it: that is not the thing's color, and stays.
  const strong = Math.hypot(meanA, meanB), isColored = strong > COLORED, isTinged = strong > TINGED, dim = Math.max(0, DIM - meanL);
  const painted = change(source, (r, g, b, alpha) => {
    const [bare, y, z] = rgbToOklab(r, g, b), x = evenly(bare, black);
    const share = isTinged ? (y * meanA + z * meanB) / strong / (strong * Math.min(1, Math.max(0.05, x / Math.max(meanL, 0.01)))) : 1, own = Math.min(1, Math.max(0, isColored ? share / BLENDED : (share - OTHER) / (SAME - OTHER)));
    if (own === 0) return [r, g, b, alpha];
    // A lit side is a little less lighter in the new color than it was in the old one, or the eye takes it for another color; only a gleam goes on to white.
    const gleam = x > lit ? (x - lit) / Math.max(NO_GLEAM, 1 - lit) : 0, even = meanL > 0 ? Math.min(1, targetL * (1 + ((x + dim) / (meanL + dim) - 1) * (x > meanL ? LESS : 1))) : targetL, light = even + (1 - (1 - targetL) * (1 - gleam) - even) * gleam ** 2;
    // Its lit side is as strong in the new color as it was in the old one: clay stays clay there, and only a real gleam is white. A gray thing cannot tell, so its light pales the color.
    const chroma = x > meanL && meanL < 1 ? isColored ? 1 - Math.max(0, 1 - (y * meanA + z * meanB) / strong / strong) * Math.min(1, (x - meanL) / LIT) : 1 - gleam ** 2 * 0.8 : targetL > 0 ? light / targetL : 0;
    const full = Math.min(1.25, Math.max(0.25, chroma));
    const made = oklabToRgb(light, targetA * full + (y - meanA) * 0.25, targetB * full + (z - meanB) * 0.25);
    return [r + (made[0] - r) * own, g + (made[1] - g) * own, b + (made[2] - b) * own, alpha];
  });
  return { ...painted, left: source.left, top: source.top, ...carried(thing) };
}

/** How far the light of a thing shines on its ground, as a share of its shorter side, and how much of it is taken: a shadow is a little warm by itself. Stronger than FAINT it is no shine but another thing of that color, except right at the edge; and a ground less even than EVEN has colors of its own. */
const SHINES = 0.7, FAINT = 0.05, EVEN = 0.012, TAKEN = 0.7, /** A shine lies straight between the ground and the color of the thing. So far aside of that, as a share of its strength, it is another color: a yellow sun beside a red badge has red in it and is none. */ ASIDE = 0.5, /** Of 255: a pixel of the edge that is covered less still has some of the old color. */ WHOLE = 235, /** So many times its own height a mirror image reaches down before nothing of it is left. */ MIRRORED = 1.6;
const middleOf = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;
/** A clay mug throws a reddish light on the table around it. Once the mug is green, that light, and its mirror image on a table, are as much green as they were red; their brightness, and so the shadow, stays. */
function shineAgain({ data, height, width }: Named, own: Named, whole: Named, fresh: Named, left: number, top: number): void {
  // A mirror image on a table is as tall as its thing: so far down the way counts less.
  const reach = Math.max(4, Math.round(Math.min(own.width, own.height) * SHINES)), down = Math.min(1, reach / (own.height * MIRRORED)), room = Math.ceil(reach * 1.5), x0 = Math.max(0, left - room), y0 = Math.max(0, top - room), wide = Math.min(width, left + own.width + room) - x0, high = Math.min(height, top + own.height + Math.ceil(room / down)) - y0;
  if (wide <= 0 || high <= 0) return;
  const far = new Float32Array(wide * high).fill(Infinity), near = (p: number, q: number, by: number): void => { if (far[q]! + by < far[p]!) far[p] = far[q]! + by; };
  for (let y = 0; y < own.height; y += 1) for (let x = 0; x < own.width; x += 1) { const u = x + left - x0, v = y + top - y0; if (whole.data[(y * own.width + x) * 4 + 3]! > WHOLE && u >= 0 && v >= 0 && u < wide && v < high) far[v * wide + u] = 0; }
  for (let p = 0; p < far.length; p += 1) { if (p % wide) near(p, p - 1, 1); if (p >= wide) { near(p, p - wide, down); if (p % wide) near(p, p - wide - 1, 1.41); if (p % wide < wide - 1) near(p, p - wide + 1, 1.41); } }
  for (let p = far.length - 1; p >= 0; p -= 1) { if (p % wide < wide - 1) near(p, p + 1, 1); if (p < far.length - wide) { near(p, p + wide, 1); if (p % wide) near(p, p + wide - 1, 1.41); if (p % wide < wide - 1) near(p, p + wide + 1, 1.41); } }
  const at = (p: number): number => ((Math.floor(p / wide) + y0) * width + p % wide + x0) * 4, labAt = (p: number): Lab => { const i = at(p); return rgbToOklab(data[i]!, data[i + 1]!, data[i + 2]!); }, ring: Lab[] = [];
  for (let p = 0; p < far.length; p += 7) if (far[p]! > reach && far[p]! <= room) { const lab = labAt(p); if (lab[0] > 0.2) ring.push(lab); }
  if (ring.length < 40) return;
  // The color of the ground for each part of its brightness: in a shadow both go down together.
  const groundA = middleOf(ring.map(([l, a]) => a / l)), groundB = middleOf(ring.map(([l, , b]) => b / l)), rough = middleOf(ring.map(([l, a, b]) => Math.hypot(a - groundA * l, b - groundB * l)));
  const [meanL, meanA, meanB] = meanOklab(own.data), toA = meanA - groundA * meanL, toB = meanB - groundB * meanL, [freshL, freshA, freshB] = meanOklab(fresh.data), byA = freshA - groundA * freshL - toA, byB = freshB - groundB * freshL - toB, long = Math.hypot(toA, toB);
  if (rough > EVEN || long < FAINT) return;
  for (let p = 0; p < far.length; p += 1) {
    if (far[p]! === 0 || far[p]! >= reach) continue;
    const [l, a, b] = labAt(p), byRed = a - groundA * l, byYellow = b - groundB * l, much = (byRed * toA + byYellow * toB) / long, aside = Math.max(0, Math.abs(byRed * toB - byYellow * toA) / long - rough * 2);
    if (much <= 0 || aside >= much * ASIDE * 2) continue;
    const u = p % wide + x0 - left, isBelow = u >= 0 && u < own.width && (p - p % wide) / wide + y0 - top > own.height * 0.95, rim = Math.max(0, 1 - far[p]! / (reach * 0.03 + 3)), most = FAINT * (1 + rim * 4), takes = much * Math.min(1, 2 - aside / (much * ASIDE)) * Math.min(1, Math.max(0, 2 - much / most)) * (isBelow ? 1 : TAKEN + (1 - TAKEN) * rim) * Math.min(1, (1 - far[p]! / reach) / 0.6);
    if (takes > 0.001) data.set(oklabToRgb(l, a + byA / long * takes, b + byB / long * takes), at(p));
  }
}

/** `thing` can be what is left of the `whole` one without its print. */
function recolorOnPhoto(photo: Named, thing: Named, color: string, whole?: Named): Named {
  const base = checkedPicture(photo), own = checkedPicture(thing);
  const fresh = recolorAlone(thing, color);
  const out = base.data.slice();
  const offsetX = own.left - base.left, offsetY = own.top - base.top;
  // At an edge pixel, photo = cover * thing + (1 - cover) * ground, so adding cover * (new - old) swaps the thing cleanly.
  for (let y = 0; y < own.height; y += 1) {
    const py = offsetY + y;
    if (py < 0 || py >= base.height) continue;
    for (let x = 0; x < own.width; x += 1) {
      const px = offsetX + x;
      if (px < 0 || px >= base.width) continue;
      const from = (y * own.width + x) * 4, cover = own.data[from + 3]! / 255;
      if (cover === 0) continue;
      const to = (py * base.width + px) * 4;
      for (let c = 0; c < 3; c += 1) out[to + c] = base.data[to + c]! + cover * (fresh.data[from + c]! - own.data[from + c]!);
    }
  }
  const made = { width: base.width, height: base.height, left: base.left, top: base.top, data: out };
  if (whole) shineAgain(made, own, whole, fresh, offsetX, offsetY);
  return { ...made, ...carried(photo) };
}

/** Gives a thing alone in a new color, or the whole photo with that thing recolored cleanly along its edge. */
export function recolor(thing: Named, color: string, how?: RecolorOptions): Named;
export function recolor(photo: Named, thing: Named, color: string, how?: RecolorOptions): Named;
export function recolor(photo: Named, place: readonly number[] | readonly (readonly number[])[], color: string, how?: RecolorOptions): Named;
export function recolor(first: Named, second: Named | string | readonly number[] | readonly (readonly number[])[], third?: string | RecolorOptions, fourth?: RecolorOptions): Named {
  if (typeof second === 'string' && typeof third !== 'string') { const thing = checkedPicture(first), { parts, rest } = keptParts(third ?? {}, thing); return rest === thing ? recolorAlone(first, second) : partsBack(recolorOnPhoto(first, rest, second), first, parts); }
  const place = typeof third === 'string' ? pictureIn(first, second) : null;
  if (typeof third === 'string' && place) { const { parts, rest } = keptParts(fourth ?? {}, place); return partsBack(recolorOnPhoto(first, ofMainColor(rest, first, fourth?.gaps, rgbToOklab), third), first, parts); }
  if (typeof third === 'string') { const thing = checkedPicture(second as Named), isColor = isPart(second as Named), { parts, rest } = keptParts(fourth ?? {}, thing, isColor); return partsBack(recolorOnPhoto(first, rest === thing ? second as Named : rest, third, isColor ? undefined : thing), first, parts); }
  throw new Error("recolor takes (thing, '#rrggbb') or (photo, thing, '#rrggbb'), and then {keep: [what stays]}.");
}
