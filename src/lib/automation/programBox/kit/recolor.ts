/** Recolors a solid-colored thing in OKLab while keeping its shading, either alone or blended into its photo without an edge rim. */
import { bareGround } from './bareGround';
import { keptParts, partsBack, type RecolorOptions } from './keptParts';
import { ofMainColor, pictureIn } from './mainColor';
import { thingTone } from './thingTone';
import { isPart } from './partOf';
import { byteOf, changedColors, colorTable, middleOf } from './byColor';
import { checkedPicture, readColor } from './pictures';
import type { Named } from './setting';

type Lab = readonly [number, number, number];

/** Of a byte. */
const LINEAR = Float64Array.from({ length: 256 }, (_, channel) => { const s = channel / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });

const srgb = (channel: number): number =>
  255 * (channel <= 0.0031308 ? 12.92 * Math.max(0, channel) : 1.055 * channel ** (1 / 2.4) - 0.055);

const byteShown = byteOf(srgb);

/** Converts sRGB 0..255 into OKLab so hue and chroma shift without losing shading. */
function rgbToOklab(r: number, g: number, b: number): Lab {
  const lr = LINEAR[r]!, lg = LINEAR[g]!, lb = LINEAR[b]!;
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** `shown`: how linear light becomes a value of the picture. */
function oklabToRgb(L: number, a: number, b: number, shown = srgb): readonly [number, number, number] {
  // Three factors, for `** 3` takes six times as long and most of the ground comes through here.
  const long = L + 0.3963377774 * a + 0.2158037573 * b, middle = L - 0.1055613458 * a - 0.0638541728 * b, short = L - 0.0894841775 * a - 1.291485548 * b;
  const l = long * long * long, m = middle * middle * middle, s = short * short * short;
  return [
    shown(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    shown(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    shown(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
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
/** On a white thing the side in the light is nearly as bright as a gleam, but it is wide: from PALE on, wholly from so much more, a gleam is only what is brighter than that side, or the lit side of a white candle would be milky in dark red. */
const PALE = 0.7, WHOLLY = 0.15, /** White holds its light and shade in few steps: that side gets up to so much lighter in a dark color, or the ribs of a vase are gone; wholly so where it is LIT_BY so much lighter than the middle. */ SHOWS = 0.09, LIT_BY = 0.06;
/** Next to white there is no room for the light on a thing: its lit side then ends at white, and the middle gives way by this part of what is wanting, no more than MOST_GIVEN; a thing lit by less than EVENLY gets just the color that was asked for. */
const GIVES = 0.5, MOST_GIVEN = 0.03, EVENLY = 0.02;
/** On a white, gray or black thing, or a pale one, print has a color of its own: so far from that of the thing it begins to be none of it, and from the second on it stays as it is. Colored light on white cloth is weaker. */
const PRINT = [0.045, 0.09] as const;

function recolorAlone(thing: Named, color: string): Named {
  const source = checkedPicture(thing);
  const [tr, tg, tb] = readColor(color);
  const [targetL, targetA, targetB] = rgbToOklab(tr, tg, tb);
  const { lit: litSide, mean: [mean, meanA, meanB] } = thingTone(source.data, rgbToOklab), black = Math.min(1, Math.max(0, DIM - mean) * 10), meanL = evenly(mean, black), end = Math.max(meanL, evenly(litSide, black)), lit = meanL + (end - meanL) * Math.min(1, Math.max(0, (mean - PALE) / WHOLLY));
  // A thing of a clear color can carry print or metal that has none of it: that is not the thing's color, and stays.
  const strong = Math.hypot(meanA, meanB), isColored = strong > COLORED, isTinged = strong > TINGED, dim = Math.max(0, DIM - meanL);
  // How much lighter than its middle the lit side would be in the new color, and the room there is up to white.
  const rise = meanL > 0 ? targetL * ((end + dim) / (meanL + dim) - 1) * LESS : 0, middle = targetL - Math.min(MOST_GIVEN, Math.max(0, rise - EVENLY - (1 - targetL)) * GIVES), squeezed = rise > 1 - middle ? (1 - middle) / rise : 1;
  const shows = lit > meanL ? SHOWS * (1 - targetL) * Math.min(1, (mean - PALE) / WHOLLY) * Math.min(1, (lit - meanL) / LIT_BY) ** 2 / (lit - meanL) : 0;
  const data = changedColors(source.data, (r, g, b, into) => {
    const [bare, y, z] = rgbToOklab(r, g, b), x = evenly(bare, black);
    const share = isTinged ? (y * meanA + z * meanB) / strong / (strong * Math.min(1, Math.max(0.05, x / Math.max(meanL, 0.01)))) : 1, of = x / Math.max(meanL, 0.01), aside = isColored ? 0 : Math.hypot(y - meanA * of, z - meanB * of), own = Math.min(1, Math.max(0, isColored ? share / BLENDED : Math.min((share - OTHER) / (SAME - OTHER), (PRINT[1] - aside) / (PRINT[1] - PRINT[0]))));
    if (own === 0) { into[0] = r; into[1] = g; into[2] = b; return; }
    // A lit side is a little less lighter in the new color than it was in the old one, or the eye takes it for another color; only a gleam goes on to white.
    const gleam = x > lit ? (x - lit) / Math.max(NO_GLEAM, 1 - lit) : 0, more = meanL > 0 ? (x + dim) / (meanL + dim) - 1 : 0, even = Math.min(1, more > 0 ? middle + targetL * more * LESS * squeezed + Math.min(x - meanL, Math.max(0, lit - meanL)) * shows : middle * (1 + more)), light = even + (1 - (1 - targetL) * (1 - gleam) - even) * gleam ** 2;
    // Its lit side is as strong in the new color as it was in the old one: clay stays clay there, and only a real gleam is white. A gray thing cannot tell, so its light pales the color.
    const chroma = x > meanL && meanL < 1 ? isColored ? 1 - Math.max(0, 1 - (y * meanA + z * meanB) / strong / strong) * Math.min(1, (x - meanL) / LIT) : 1 - gleam ** 2 * 0.8 : targetL > 0 ? light / targetL : 0;
    const full = Math.min(1.25, Math.max(0.25, chroma));
    // A little of a light of another color stays. The thing's own color is taken out along its hue, for in shade there is less of it, and the rest would be the opposite one.
    const along = isColored ? (y * meanA + z * meanB) / strong ** 2 : 1, made = oklabToRgb(light, targetA * full + (y - meanA * along) * 0.25, targetB * full + (z - meanB * along) * 0.25);
    into[0] = r + (made[0] - r) * own; into[1] = g + (made[1] - g) * own; into[2] = b + (made[2] - b) * own;
  });
  return { width: source.width, height: source.height, left: source.left, top: source.top, data, ...carried(thing) };
}

/** The mean of the new colors of those pixels whose old color is the thing's own. */
function meanWhere(data: Uint8ClampedArray, before: Uint8ClampedArray, isIn: (lab: Lab) => boolean): Lab {
  const sum = [0, 0, 0], { at: newAt, values: fresh } = colorTable(data.length >> 4, rgbToOklab), { at: ownAt, values: isOwn } = colorTable(data.length >> 4, (r, g, b) => [Number(isIn(rgbToOklab(r, g, b))), 0, 0]);
  let count = 0;
  for (let at = 0; at < data.length; at += 16) if (before[at + 3]! >= 200 && isOwn[ownAt(before[at]!, before[at + 1]!, before[at + 2]!)]!) { count += 1; const from = newAt(data[at]!, data[at + 1]!, data[at + 2]!); for (let c = 0; c < 3; c += 1) sum[c]! += fresh[from + c]!; }
  return [sum[0]! / Math.max(1, count), sum[1]! / Math.max(1, count), sum[2]! / Math.max(1, count)];
}

/** How far the light of a thing shines on its ground, as a share of its shorter side, and how much of it is taken: a shadow is a little warm by itself. Stronger than FAINT it is no shine but another thing of that color, except right at the edge; and a ground less even than EVEN has colors of its own. */
const SHINES = 0.7, FAINT = 0.05, EVEN = 0.012, TAKEN = 0.7, /** A shine lies straight between the ground and the color of the thing. So far aside of that, as a share of its strength, it is another color: a yellow sun beside a red badge has red in it and is none. */ ASIDE = 0.5, /** Of 255: a pixel of the edge that is covered less still has some of the old color. */ WHOLE = 235, /** So many times its own height a mirror image reaches down before nothing of it is left. */ MIRRORED = 1.6, /** With so much of the color of the thing a pixel right at it is a rest of the thing that the cut missed. */ LEFT_OVER = 0.35;
/** From each place the way to the nearest 0, along rows, columns and corners; a step down counts `down`. */
function farFrom(far: Float32Array, wide: number, high: number, down: number): void {
  for (let y = 0, p = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1, p += 1) {
    let is = far[p]!;
    if (is === 0) continue;
    if (x) { const by = far[p - 1]! + 1; if (by < is) is = Math.fround(by); }
    if (y) {
      const above = p - wide, by = far[above]! + down;
      if (by < is) is = Math.fround(by);
      if (x) { const aside = far[above - 1]! + 1.41; if (aside < is) is = Math.fround(aside); }
      if (x < wide - 1) { const aside = far[above + 1]! + 1.41; if (aside < is) is = Math.fround(aside); }
    }
    far[p] = is;
  }
  for (let y = high - 1, p = far.length - 1; y >= 0; y -= 1) for (let x = wide - 1; x >= 0; x -= 1, p -= 1) {
    let is = far[p]!;
    if (is === 0) continue;
    if (x < wide - 1) { const by = far[p + 1]! + 1; if (by < is) is = Math.fround(by); }
    if (y < high - 1) {
      const below = p + wide, by = far[below]! + 1;
      if (by < is) is = Math.fround(by);
      if (x) { const aside = far[below - 1]! + 1.41; if (aside < is) is = Math.fround(aside); }
      if (x < wide - 1) { const aside = far[below + 1]! + 1.41; if (aside < is) is = Math.fround(aside); }
    }
    far[p] = is;
  }
}
/** A clay mug throws a reddish light on the table around it. Once the mug is green, that light, and its mirror image on a table, are as much green as they were red; their brightness, and so the shadow, stays. */
function shineAgain({ data, height, width }: Named, own: Named, whole: Named, fresh: Named, left: number, top: number): void {
  // A mirror image on a table is as tall as its thing: so far down the way counts less.
  const reach = Math.max(4, Math.round(Math.min(own.width, own.height) * SHINES)), down = Math.min(1, reach / (own.height * MIRRORED)), room = Math.ceil(reach * 1.5), x0 = Math.max(0, left - room), y0 = Math.max(0, top - room), wide = Math.min(width, left + own.width + room) - x0, high = Math.min(height, top + own.height + Math.ceil(room / down)) - y0;
  if (wide <= 0 || high <= 0) return;
  const far = new Float32Array(wide * high).fill(Infinity);
  for (let y = 0; y < own.height; y += 1) for (let x = 0; x < own.width; x += 1) { const u = x + left - x0, v = y + top - y0; if (whole.data[(y * own.width + x) * 4 + 3]! > WHOLE && u >= 0 && v >= 0 && u < wide && v < high) far[v * wide + u] = 0; }
  farFrom(far, wide, high, down);
  const at = (p: number): number => ((Math.floor(p / wide) + y0) * width + p % wide + x0) * 4, { at: slotOf, values: labs } = colorTable(far.length, rgbToOklab), labAt = (p: number): number => { const i = at(p); return slotOf(data[i]!, data[i + 1]!, data[i + 2]!); };
  let rings = 0;
  for (let p = 0; p < far.length; p += 7) if (far[p]! > reach && far[p]! <= room) rings += 1;
  const ringL = new Float64Array(rings), ringA = new Float64Array(rings), ringB = new Float64Array(rings);
  rings = 0;
  for (let p = 0; p < far.length; p += 7) if (far[p]! > reach && far[p]! <= room) { const lab = labAt(p), l = labs[lab]!; if (l > 0.2) { ringL[rings] = l; ringA[rings] = labs[lab + 1]!; ringB[rings] = labs[lab + 2]!; rings += 1; } }
  if (rings < 40) return;
  const middle = (of: (n: number) => number): number => middleOf(Float64Array.from({ length: rings }, (_, n) => of(n)));
  // The color of the ground for each part of its brightness: in a shadow both go down together.
  const groundA = middle((n) => ringA[n]! / ringL[n]!), groundB = middle((n) => ringB[n]! / ringL[n]!), rough = middle((n) => Math.hypot(ringA[n]! - groundA * ringL[n]!, ringB[n]! - groundB * ringL[n]!));
  const { isIn, mean: [meanL, meanA, meanB] } = thingTone(own.data, rgbToOklab), toA = meanA - groundA * meanL, toB = meanB - groundB * meanL, [freshL, freshA, freshB] = meanWhere(fresh.data, own.data, isIn), byA = freshA - groundA * freshL - toA, byB = freshB - groundB * freshL - toB, long = Math.hypot(toA, toB);
  if (rough > EVEN || long < FAINT) return;
  const rimOf = reach * 0.03 + 3, isGround = bareGround({ wide, high, far, reach, room, rim: rimOf, ground: [groundA, groundB], rough, tintAt: (p, into) => { const lab = labAt(p), light = Math.max(labs[lab]!, 0.05); into[0] = labs[lab + 1]! / light; into[1] = labs[lab + 2]! / light; } });
  for (let y = 0, p = 0; y < high; y += 1) for (let x = 0, i = ((y + y0) * width + x0) * 4; x < wide; x += 1, p += 1, i += 4) {
    if (far[p]! === 0 || far[p]! >= reach) continue;
    const lab = slotOf(data[i]!, data[i + 1]!, data[i + 2]!), l = labs[lab]!, a = labs[lab + 1]!, b = labs[lab + 2]!, byRed = a - groundA * l, byYellow = b - groundB * l, much = (byRed * toA + byYellow * toB) / long, aside = Math.max(0, Math.abs(byRed * toB - byYellow * toA) / long - rough * 2);
    if (much <= 0 || aside >= much * ASIDE * 2) continue;
    const u = x + x0 - left, isBelow = u >= 0 && u < own.width && y + y0 - top > own.height * 0.95, rim = Math.max(0, 1 - far[p]! / rimOf), most = FAINT * (1 + rim * 4), takes = much * Math.min(1, 2 - aside / (much * ASIDE)) * Math.min(1, Math.max(0, 2 - much / most)) * (isBelow ? 1 : TAKEN + (1 - TAKEN) * rim) * Math.min(1, (1 - far[p]! / reach) / 0.6) * (isBelow ? 1 : Math.max(isGround(p), rim > 0 ? Math.min(1, (much / long - LEFT_OVER) / 0.15) : 0));
    if (takes > 0.001) { const [red, green, blue] = oklabToRgb(l, a + byA / long * takes, b + byB / long * takes, byteShown); data[i] = red; data[i + 1] = green; data[i + 2] = blue; }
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
      const from = (y * own.width + x) * 4, to = (py * base.width + px) * 4, seen = base.data[to + 3]!;
      if (own.data[from + 3] === 0 || seen === 0) continue;
      // Of a pixel that is itself half clear, the color is all the thing's: only the share of what is there counts.
      const cover = Math.min(1, own.data[from + 3]! / seen);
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
