/**
 * The real thing under the new light. Inside of what is taken over there is often something that stayed: papers beside
 * a new lamp, a jar without the hand that held it, its label. The image model drew it anew, nearly the same. Wherever
 * the lines of the photo lie on the lines of the drawing, the photo's own pixels are used, and of the drawing only the
 * light on them. So lettering stays the real one.
 */
import { grown, linesOf, lightOf, made, shrunk, soft, softer, type Plane, type Planes } from './plane';

/** How well lines must lie on each other: from here on some, and from there on all of the photo's own. */
const SOME = 0.62, ALL = 0.8;
/** Of 255: fainter lines than this are grain and say nothing. */
const FAINT = 2.2;

/** Of 255, meant over a few pixels: so far off, once lit alike, it is what lay behind or beside the thing and is gone now. */
const ALIKE = 9, OTHER = 18;
/** Of the strength of the lines in a small window, how much may be left when one is taken from the other: sand keeps its grain, whatever light falls on it. */
const LEFT = 0.45, LEFT_ALL = 0.8, GRAIN = 2.6;

export interface Real {
  /** 0 to 1: how much of the photo's own pixels. */
  readonly weight: Plane;
  /** The slow light of both, by which the photo's pixels are lit anew. */
  readonly was: Planes; readonly now: Planes;
  /** What is then still missing to the drawing over a few pixels, for each color. */
  readonly rest: Planes;
  /** How well the lines fit, -1 to 1, and whether both have any. */
  readonly fits: Plane; readonly lined: Uint8Array;
}

/** `was`: the photo's pixels, lying as the drawing lies. `isThere`: where it has any. */
export function realIn(was: Planes, now: Planes, isThere: (p: number) => boolean): Real {
  const { height, width } = was[0], long = Math.max(width, height), fine = Math.max(1, Math.round(long / 1400)), by = Math.max(6, Math.round(long / 110)), lights = [was, now].map((of) => soft(lightOf(of), fine)) as [Plane, Plane], [a, b] = lights.map((of) => linesOf(of, by)) as [Plane, Plane];
  const aa = soft(made(a, (p) => a.of[p]! ** 2), by), bb = soft(made(b, (p) => b.of[p]! ** 2), by), ab = soft(made(a, (p) => a.of[p]! * b.of[p]!), by), floor = FAINT * FAINT, lined = new Uint8Array(width * height);
  const fits = made(a, (p) => { if (aa.of[p]! > floor && bb.of[p]! > floor) lined[p] = 1; return ab.of[p]! / Math.sqrt((aa.of[p]! + floor / 2) * (bb.of[p]! + floor / 2)); });
  const asked = askedOf(was, now), other = grown(recolored(was, now), a);
  const raw = made(a, (p) => (lined[p] && isThere(p) ? Math.min(1, Math.max(0, (fits.of[p]! - SOME) / (ALL - SOME))) * Math.min(1, Math.max(0, (OTHER_COLOR - other.of[p]!) / (OTHER_COLOR - SAME_COLOR))) : 0));
  let weight = raw, light = lightsOf(asked, weight, by);
  // A strong edge fits for all that lies near it, also for the bricks behind a drum. Lit alike they must look alike, pixel by pixel; what does not gives no light either.
  for (let n = 0; n < 2; n += 1) {
    const out = [0, 0, 0], [wr, wg, wb] = light.was, [nr, ng, nb] = light.now, hair = made(a, (p) => { const x = p % width, l = lights[1].of; return Math.max(Math.abs(l[x < width - 1 ? p + 1 : p]! - l[x ? p - 1 : p]!), Math.abs(l[p + width < l.length ? p + width : p]! - l[p >= width ? p - width : p]!)) / 2; });
    const bright = made(a, () => 0), off = made(a, (p) => { bright.of[p] = lights[1].of[p]!; if (!raw.of[p]) return 0; relit(out, was[0].of[p]!, was[1].of[p]!, was[2].of[p]!, wr.of[p]!, wg.of[p]!, wb.of[p]!, nr.of[p]!, ng.of[p]!, nb.of[p]!); bright.of[p] = brightness(out[0]!, out[1]!, out[2]!) - 4; return Math.max(0, Math.max(Math.abs(out[0]! - now[0].of[p]!), Math.abs(out[1]! - now[1].of[p]!), Math.abs(out[2]! - now[2].of[p]!)) - hair.of[p]!); }), near = soft(off, Math.max(2, Math.round(long / 450)));
    const close = Math.max(3, Math.round(long / 350)), own = linesOf(soft(bright, fine), close * 2), drew = linesOf(lights[1], close * 2), power = (of: (p: number) => number): Plane => soft(made(a, (p) => of(p) ** 2), close), left = power((p) => own.of[p]! - drew.of[p]!), most = power((p) => own.of[p]!), other = power((p) => drew.of[p]!);
    const grain = (p: number): number => (left.of[p]! < GRAIN * GRAIN ? 1 : Math.min(1, Math.max(0, (LEFT_ALL - Math.sqrt(left.of[p]! / (Math.max(most.of[p]!, other.of[p]!) + 0.01))) / (LEFT_ALL - LEFT))));
    weight = made(raw, (p) => raw.of[p]! * Math.min(1, Math.max(0, (OTHER - near.of[p]!) / (OTHER - ALIKE))) * grain(p));
    if (n === 0) light = lightsOf(asked, weight, by);
  }
  settled(was, now, weight, lights, raw, light, isThere);
  light = lightsOf(asked, weight, by);
  const calm = made(weight, (p) => (Math.abs(a.of[p]!) + Math.abs(b.of[p]!) < CALM ? weight.of[p]! : 0)), lit = [0, 1, 2].map(() => made(a, () => 0)), full = shrunk(made(calm, (p) => calm.of[p]! + 0.0005));
  for (let p = 0; p < calm.of.length; p += 1) if (calm.of[p]! > 0) { relit(OUT, was[0].of[p]!, was[1].of[p]!, was[2].of[p]!, light.was[0].of[p]!, light.was[1].of[p]!, light.was[2].of[p]!, light.now[0].of[p]!, light.now[1].of[p]!, light.now[2].of[p]!); for (let c = 0; c < 3; c += 1) lit[c]!.of[p] = (now[c]!.of[p]! - OUT[c]!) * calm.of[p]!; }
  const near = Math.max(2, Math.round(by / 4)), all = softer(full, near), rest = lit.map((one) => { const sum = softer(shrunk(one), near); return grown(made(sum, (p) => held(sum.of[p]! / all.of[p]!, -MOST_REST, MOST_REST)), weight); }) as unknown as Planes;
  // A soft rim to the inside: one step further out lies what was refused.
  const rim = Math.max(2, Math.round(by / 3)), eased = softer(made(weight, (p) => (weight.of[p]! > 0.5 ? 1 : 0)), rim);
  return { weight: made(weight, (p) => Math.min(weight.of[p]!, Math.max(0, eased.of[p]! * 2 - 1))), was: light.was, now: light.now, rest, fits, lined };
}
/** The slow light. How much brighter each place became is asked of every pixel alike, and over a wide place, or a bright strip of old ground beside a black thing would speak for both. */
function lightsOf({ more, was }: Asked, weight: Plane, by: number): { was: Planes; now: Planes } {
  const far = Math.max(2, Math.round(by * 2.5 / 4)), much = shrunk(weight), all = softer(made(much, (p) => much.of[p]! + 0.0005), far), mean = (of: Plane): Plane => { const sum = softer(made(much, (p) => of.of[p]! * (much.of[p]! + 0.0005)), far); return made(much, (p) => sum.of[p]! / all.of[p]!); };
  const old = was.map(mean), now = old.map((one, c) => { const by = mean(more[c]!); return made(one, (p) => (one.of[p]! + 4) * by.of[p]! - 4); });
  return { was: old.map((one) => grown(one, weight)) as unknown as Planes, now: now.map((one) => grown(one, weight)) as unknown as Planes };
}
/** What `lightsOf` needs, small: the photo, and how many times brighter each place is in the drawing. */
interface Asked { readonly was: readonly Plane[]; readonly more: readonly Plane[] }
const askedOf = (was: Planes, now: Planes): Asked => { const old = was.map(shrunk), to = now.map(shrunk); return { was: old, more: old.map((one, c) => made(one, (p) => held((to[c]!.of[p]! + 4) / (one.of[p]! + 4), 0.33, 3))) }; };
/** How far the color itself went to another one, of 255 and apart from brighter and darker: a yellow ground that is gray now is another ground, whatever lines run over it. */
function recolored(was: Planes, now: Planes): Plane {
  const old = was.map(shrunk), to = now.map(shrunk);
  return made(old[0]!, (p) => { const more = brightness(to[0]!.of[p]!, to[1]!.of[p]!, to[2]!.of[p]!) / brightness(old[0]!.of[p]!, old[1]!.of[p]!, old[2]!.of[p]!); return Math.max(...old.map((one, c) => Math.abs(to[c]!.of[p]! - one.of[p]! * more))); });
}
const SAME_COLOR = 26, OTHER_COLOR = 42;
/** Fainter than this what the drawing has there is no new thing but something invented; a photo with stronger lines than that is no blank sheet; and of what lies around it so much must have stayed. */
const INVENTED = 26, BLANK = 4, AROUND = 0.6, MOST_BLANK = 0.05;
/** The strokes of a letter drawn a hair beside their place differ much, but they lie in the middle of what fits. */
const INSIDE = 0.85, MOST_STROKE = 0.004;
/** Blank places in the middle of a thing that stayed count as the thing: an image model likes to print something on an empty sheet. And a few pixels that fit by chance, alone in what is new, are no thing. */
function settled(was: Planes, now: Planes, weight: Plane, lights: readonly [Plane, Plane], fits: Plane, slow: { was: Planes; now: Planes }, isThere: (p: number) => boolean): void {
  const { height, width } = weight, count = width * height, seen = new Uint8Array(count), change = made(weight, (p) => { relit(OUT, was[0].of[p]!, was[1].of[p]!, was[2].of[p]!, slow.was[0].of[p]!, slow.was[1].of[p]!, slow.was[2].of[p]!, slow.now[0].of[p]!, slow.now[1].of[p]!, slow.now[2].of[p]!); return Math.max(Math.abs(OUT[0]! - now[0].of[p]!), Math.abs(OUT[1]! - now[1].of[p]!), Math.abs(OUT[2]! - now[2].of[p]!)); }), alike = soft(change, 3), [own, drew] = lights.map((of) => { const lines = linesOf(of, 5); return made(of, (p) => lines.of[p]! ** 2); }) as [Plane, Plane];
  const isThing = (p: number): boolean => weight.of[p]! >= 0.5, isBlank = (p: number): boolean => !isThing(p) && isThere(p) && alike.of[p]! < INVENTED, isStroke = (p: number): boolean => !isThing(p) && fits.of[p]! > 0;
  for (const is of [isThing, isStroke, isBlank]) { seen.fill(0); for (let start = 0; start < count; start += 1) {
    if (seen[start] || !is(start)) continue;
    const place = [start];
    let edge = 0, thing = 0, mine = 0, theirs = 0;
    seen[start] = 1;
    for (let n = 0; n < place.length; n += 1) {
      const p = place[n]!, x = p % width;
      mine += own.of[p]!; theirs += drew.of[p]!;
      for (const q of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) { if (q < 0 || q >= count) continue; if (is(q)) { if (!seen[q]) { seen[q] = 1; place.push(q); } } else { edge += 1; if (isThing(q)) thing += 1; } }
    }
    if (is === isThing) { if (place.length < count * 0.0004) for (const p of place) weight.of[p] = 0; } else if (is === isStroke) { if (place.length < count * MOST_STROKE && thing > edge * INSIDE) for (const p of place) weight.of[p] = 1; } else if (place.length < count * MOST_BLANK && thing > edge * AROUND && mine < place.length * BLANK * BLANK && mine < theirs * 1.5) for (const p of place) weight.of[p] = 1;
  } }
}

/** On lines it says nothing: a stroke drawn bolder than it is would leave a gray haze around the real one. */
const OUT = [0, 0, 0], MOST_REST = 12, CALM = 7;
const brightness = (r: number, g: number, b: number): number => r * 0.3 + g * 0.59 + b * 0.11 + 4;
const held = (v: number, least: number, most: number): number => (v < least ? least : v > most ? most : v);
/** Into `out`: the photo's color `r g b` under the drawing's light; `w…` and `n…` are the slow light of photo and drawing there. */
export function relit(out: number[], r: number, g: number, b: number, wr: number, wg: number, wb: number, nr: number, ng: number, nb: number): void {
  const bright = brightness(wr, wg, wb), mean = brightness(nr, ng, nb) / bright, all = brightness(r, g, b) / bright, kr = (nr + 4) / (wr + 4), kg = (ng + 4) / (wg + 4), kb = (nb + 4) / (wb + 4);
  // Where the thing has another color now, only its light and shade are the photo's; else each color is brought over by itself.
  const other = held((Math.max(Math.abs(Math.log(kr / mean)), Math.abs(Math.log(kg / mean)), Math.abs(Math.log(kb / mean))) - 0.15) / 0.2, 0, 1), same = 1 - other;
  out[0] = held(((r + 4) * held(kr, 0.33, 3) * same + (nr + 4) * all * other) - 4, 0, 255);
  out[1] = held(((g + 4) * held(kg, 0.33, 3) * same + (ng + 4) * all * other) - 4, 0, 255);
  out[2] = held(((b + 4) * held(kb, 0.33, 3) * same + (nb + 4) * all * other) - 4, 0, 255);
}
