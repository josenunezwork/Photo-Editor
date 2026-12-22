/**
 * What an on-device removal takes beside the object: its cast shadow and its mirror image, each only on evidence.
 * Being dark is not evidence. A plank seam or a dark tile is as dark as a shadow and touches the object too, but it is
 * thin, or the surface further out holds the same darkness. A picture printed under the object matches it upside down
 * like a mirror image, but it does not fade with distance. What fails stays in the photo.
 */
import {
  CONFIDENT_SHADOW_MIN_PIXELS, detectAttachedObjectShadow, detectAttachedReflection, measureAttachedShadowConfidence,
} from './objectShadowGrounding';

type Source = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

/** Half the width under which a dark streak is a seam or a joint, not a cast shadow (the object counts as part of it). */
const STREAK_RADIUS = 4;
const EDGE_PX = 2;
/** The surface is read in this band around the object and its shadow, past a gap for the shadow's faint edge. */
const SURFACE_GAP = 6;
const SURFACE_BAND = 40;
/** A surface pixel below this share of the lit surface is as dark as a shadow... */
const SURFACE_DARK_RATIO = 0.85;
/** ...and with this share of such pixels the darkness is the surface's own pattern. */
const SURFACE_DARK_SHARE = 0.2;
/** A detector's matte can stop this many rows above the line where the object meets its mirror image. */
const CONTACT_ROWS = 3;
/** ...and this many columns inside the object's sides, so the mirror image is this much wider than its match. */
const MIRROR_SIDE_PX = 2;
/** The far bands of a mirror image carry at most this share of the strength of its near bands. */
const MIRROR_FADE = 0.8;
/** Contrast (rms, 8-bit levels) the object needs in a band of rows for its strength there to be measured. */
const MIRROR_MIN_STRUCTURE = 6;
/** The mirror image is followed from the contact line in bands of this many rows... */
const MIRROR_BAND_ROWS = 4;
/** ...while a band still matches the object this well (correlation)... */
const MIRROR_BAND_CORRELATION = 0.6;
/** ...or the object is too plain there to compare, for fewer bands in a row than this. */
const MIRROR_MAX_PLAIN_BANDS = 6;

export interface LocalRemovalShadowInput {
  readonly source: Source;
  /** The object with its rim. */
  readonly core: Uint8Array;
  /** The object's matte before its rim was grown: the rim can grow into a mirror image of the same colour. */
  readonly beforeRim: Uint8Array;
  readonly bound: Uint8Array | null;
  readonly protectedMask: Uint8Array | null;
}

/** The sure shadow and mirror image of the object (0/255, outside `core`), or null when neither is sure. */
export function measureLocalRemovalShadow(input: LocalRemovalShadowInput): Uint8Array | null {
  const mirror = mirrorImageOf(input);
  const cast = castShadowOf(input, mirror);
  if (!cast || !mirror) return cast ?? mirror;
  return cast.map((value, i) => value || mirror[i]!);
}

function castShadowOf({ source, core, bound, protectedMask }: LocalRemovalShadowInput, mirror: Uint8Array | null): Uint8Array | null {
  const found = detectAttachedObjectShadow({ source, core, bound, protectedMask });
  if (!found) return null;
  // The detector may count a mirror image it matched as shadow: only what `mirrorImageOf` proved stays, and separately.
  const reflected = found.reflectionPixels ? detectAttachedReflection({ source, core, bound, protectedMask })?.mask : null;
  const shadow = found.mask.map((value, i) => reflected?.[i] || mirror?.[i] ? 0 : value);
  if (!measureAttachedShadowConfidence({ source, core, shadow }).confident) return null;
  if (surfaceHoldsDarkPattern(source, core, shadow, protectedMask)) return null;
  const broad = withoutStreaks(shadow, core, source.width, source.height);
  return broad.filter(Boolean).length >= CONFIDENT_SHADOW_MIN_PIXELS ? broad : null;
}

/** Whether the surface around the object and its shadow is itself as dark in many places: tiles, slats, a check. */
function surfaceHoldsDarkPattern(source: Source, core: Uint8Array, shadow: Uint8Array, protectedMask: Uint8Array | null): boolean {
  const { width, height, data } = source;
  const body = Uint8Array.from(core, (value, i) => value >= 128 || shadow[i] ? 1 : 0);
  const near = spread(body, width, height, SURFACE_GAP), far = spread(near, width, height, SURFACE_BAND);
  const light: number[] = [];
  for (let i = 0; i < far.length; i++) {
    if (far[i] && !near[i] && !protectedMask?.[i]) light.push(data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!);
  }
  if (!light.length) return true;
  light.sort((a, b) => a - b);
  const lit = light[Math.floor(light.length * 0.75)]!;
  return light[Math.floor(light.length * SURFACE_DARK_SHARE)]! < SURFACE_DARK_RATIO * lit;
}

/**
 * The shadow without its parts narrower than `2 * STREAK_RADIUS + 1` pixels, the object counted as part of it. Its
 * rounded corners and ragged edge, a couple of pixels wide, stay.
 */
function withoutStreaks(shadow: Uint8Array, core: Uint8Array, width: number, height: number): Uint8Array {
  const outside = Uint8Array.from(shadow, (value, i) => value || core[i]! >= 128 ? 0 : 1);
  const centres = spread(outside, width, height, STREAK_RADIUS).map(value => value ? 0 : 1);
  const wide = spread(centres, width, height, STREAK_RADIUS).map((value, i) => value && !outside[i] ? 1 : 0);
  const broad = spread(wide, width, height, EDGE_PX);
  return shadow.map((value, i) => value && broad[i] ? 255 : 0);
}

/** The object's mirror image from the line where it meets the object, or null when it is not sure. */
function mirrorImageOf({ source, core, beforeRim, bound, protectedMask }: LocalRemovalShadowInput): Uint8Array | null {
  const allowed = (i: number) => core[i]! < 128 && !protectedMask?.[i] && (!bound || bound[i]! > 0);
  let best: { mask: Uint8Array; correlation: number } | null = null;
  for (let rows = 0; rows <= CONTACT_ROWS; rows++) {
    const object = extendedDown(beforeRim, source.width, rows);
    const reflection = detectAttachedReflection({ source, core: object, bound, protectedMask });
    if (!reflection || reflection.pixels < CONFIDENT_SHADOW_MIN_PIXELS || reflection.correlation <= (best?.correlation ?? 0)) continue;
    const pairs = mirroredPairs(source, object).filter(pair => allowed(pair.below));
    const depth = mirrorDepth(source, pairs);
    if (!depth) continue;
    const mask = Uint8Array.from(core, (_, i) => allowed(i) && object[i]! >= 128 && beforeRim[i]! < 128 ? 255 : 0);
    for (const pair of pairs) if (pair.row < depth) mask[pair.below] = 255;
    const wide = spread(mask, source.width, source.height, MIRROR_SIDE_PX);
    best = { mask: mask.map((value, i) => value || (wide[i] && allowed(i)) ? 255 : 0), correlation: reflection.correlation };
  }
  return best?.mask ?? null;
}

/** The matte with the lowest pixel of each column repeated `rows` times below it. */
function extendedDown(matte: Uint8Array, width: number, rows: number): Uint8Array {
  if (!rows) return matte;
  const out = matte.slice();
  for (let x = 0; x < width; x++) {
    let i = matte.length - width + x;
    while (i >= 0 && matte[i]! < 128) i -= width;
    if (i >= 0) for (let row = 1; row <= rows && i + row * width < matte.length; row++) out[i + row * width] = 255;
  }
  return out;
}

interface MirroredPair { readonly row: number; readonly above: number; readonly below: number }

/** Each object pixel with the pixel that mirrors it below the contact line, `row` rows from that line. */
function mirroredPairs({ width, height }: Source, object: Uint8Array): readonly MirroredPair[] {
  const pairs: MirroredPair[] = [];
  for (let x = 0; x < width; x++) {
    let bottom = height - 1;
    while (bottom >= 0 && object[bottom * width + x]! < 128) bottom--;
    for (let row = 0; bottom - row >= 0 && bottom + 1 + row < height; row++) {
      const above = (bottom - row) * width + x;
      if (object[above]! < 128) break;
      pairs.push({ row, above, below: above + (2 * row + 1) * width });
    }
  }
  return pairs;
}

/** How the rows `from`..`to` below repeat the object: `strength` is the slope, or null when the object is too plain there. */
function repeats({ data }: Source, pairs: readonly MirroredPair[], from: number, to: number): { strength: number; correlation: number } | null {
  const band = pairs.filter(pair => pair.row >= from && pair.row < to);
  if (!band.length) return null;
  let objectVariance = 0, belowVariance = 0, shared = 0;
  for (let c = 0; c < 3; c++) {
    let a = 0, b = 0;
    for (const { above, below } of band) { a += data[above * 4 + c]!; b += data[below * 4 + c]!; }
    a /= band.length; b /= band.length;
    for (const { above, below } of band) {
      const da = data[above * 4 + c]! - a, db = data[below * 4 + c]! - b;
      objectVariance += da * da; belowVariance += db * db; shared += da * db;
    }
  }
  if (objectVariance / (band.length * 3) < MIRROR_MIN_STRUCTURE ** 2) return null;
  return { strength: shared / objectVariance, correlation: belowVariance ? shared / Math.sqrt(objectVariance * belowVariance) : 0 };
}

/**
 * How many rows below the contact line the surface mirrors the object, or 0 when that is not sure. Every band of rows
 * must repeat the object, and more weakly further out, as a glossy surface does. Only bands that repeat it count, so the
 * plain margin under a printed picture cannot pass for fading.
 */
function mirrorDepth(source: Source, pairs: readonly MirroredPair[]): number {
  const strengths: number[] = [];
  let depth = 0, plain = 0;
  for (let from = 0; plain < MIRROR_MAX_PLAIN_BANDS; from += MIRROR_BAND_ROWS) {
    const band = repeats(source, pairs, from, from + MIRROR_BAND_ROWS);
    if (!band) { plain++; continue; }
    if (band.strength <= 0 || band.correlation < MIRROR_BAND_CORRELATION) break;
    strengths.push(band.strength);
    depth = from + MIRROR_BAND_ROWS;
    plain = 0;
  }
  // The last band can hold the end of a printed picture, which weakens it: it proves nothing.
  const whole = strengths.slice(0, -1), half = Math.floor(whole.length / 2);
  if (!half) return 0;
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  return sum(whole.slice(-half)) <= MIRROR_FADE * sum(whole.slice(0, half)) ? depth : 0;
}

/** A 0/1 plane grown by `radius` pixels in every direction, diagonals included. */
export function spread(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const pass = (input: Uint8Array, lines: number, length: number, line: number, step: number) => {
    const out = new Uint8Array(input.length);
    for (let l = 0; l < lines; l++) {
      let last = -1;
      for (let p = 0; p < length; p++) {
        if (!input[l * line + p * step]) continue;
        const end = Math.min(length - 1, p + radius);
        for (let q = Math.max(last + 1, p - radius); q <= end; q++) out[l * line + q * step] = 1;
        last = end;
      }
    }
    return out;
  };
  return pass(pass(mask, height, width, width, 1), width, height, 1, width);
}
