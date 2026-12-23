/**
 * What an on-device removal takes beside the object: its cast shadow, only on evidence. Being dark is not evidence. A
 * plank seam or a dark tile is as dark as a shadow and touches the object too, but it is thin, or the surface further
 * out holds the same darkness. What fails stays in the photo. A mirror image is no shadow and is never taken here.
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

export interface LocalRemovalShadowInput {
  readonly source: Source;
  /** The object with its rim. */
  readonly core: Uint8Array;
  readonly bound: Uint8Array | null;
  readonly protectedMask: Uint8Array | null;
}

/** The sure cast shadow of the object (0/255, outside `core`), or null when none is sure. */
export function measureLocalRemovalShadow({ source, core, bound, protectedMask }: LocalRemovalShadowInput): Uint8Array | null {
  const found = detectAttachedObjectShadow({ source, core, bound, protectedMask });
  if (!found) return null;
  // The detector may count what mirrors the object as its shadow.
  const reflected = found.reflectionPixels ? detectAttachedReflection({ source, core, bound, protectedMask })?.mask : null;
  const shadow = reflected ? found.mask.map((value, i) => reflected[i] ? 0 : value) : found.mask;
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
