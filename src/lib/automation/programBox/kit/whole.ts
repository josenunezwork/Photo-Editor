/** Guards against placing a cut-off thing free in the open where the flat edge of its source photo would show. */
import type { ProgramBoxAnew, ProgramBoxLaid, ProgramBoxVariant } from '@/lib/automation/programBox/programBox';

import type { Box, Picture } from './pictures';
import { rememberStood } from './standing';

export interface PlacedLayer {
  readonly name: string;
  readonly shown: boolean;
  readonly inside: readonly PlacedLayer[] | null;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  picture(): Picture;
}

const SIDES = ['left', 'top', 'right', 'bottom'] as const;
const EDGE_TOLERANCE = 2;

const shadows = new WeakSet<Picture>();
const cutOffByLayer = new WeakMap<object, readonly string[]>();
const shadowLayers = new WeakSet<object>();
const added = new WeakSet<object>();
const laid = new WeakMap<Picture, readonly ProgramBoxLaid[]>();
const setAs = new WeakMap<object, ProgramBoxAnew>();

/** Marks a generated shadow picture so it never counts as a backing photo that hides a cut-off edge. */
export function markShadow<T extends Picture>(picture: T): T {
  shadows.add(picture);
  return picture;
}

/** Says of a cut-out how it was set on its new ground: a finished picture remembers it with the place. */
export function markAnew<T extends Picture>(picture: T, anew: ProgramBoxAnew): T { setAs.set(picture, anew); return picture; }

/** Records a picture's cut-off sides and shadow role on the layer that holds it. */
export function rememberLayer<T extends object>(layer: T, picture: Picture & { readonly cutOff?: readonly string[] }): T {
  added.add(layer);
  if (picture.cutOff?.length) cutOffByLayer.set(layer, [...picture.cutOff]);
  else cutOffByLayer.delete(layer);
  const anew = setAs.get(picture);
  if (anew) setAs.set(layer, anew);
  else setAs.delete(layer);
  if (shadows.has(picture)) shadowLayers.add(layer);
  else shadowLayers.delete(layer);
  return rememberStood(layer, picture);
}

/** What covers so much of both sides is the ground, and nothing that was laid on it. */
const GROUND = 0.9;
/** Remembers with a finished picture where things and words were laid on it, for whoever looks at it close. */
export function rememberLaid(picture: Picture, layers: readonly PlacedLayer[]): Picture {
  const { height, width } = picture, places = layers.flatMap((layer) => {
    if (layer.inside || !layer.shown || !added.has(layer) || shadowLayers.has(layer)) return [];
    const left = Math.max(0, layer.left), top = Math.max(0, layer.top), right = Math.min(width, layer.left + layer.width), bottom = Math.min(height, layer.top + layer.height);
    return right <= left || bottom <= top || (right - left > width * GROUND && bottom - top > height * GROUND) ? [] : [{ left, top, right, bottom, ...(setAs.has(layer) ? { anew: setAs.get(layer)! } : {}) }];
  });
  if (places.length) laid.set(picture, places);
  return picture;
}
/** The next step of a line made this picture out of that one: what was set anew there is so still. */
export function carryAnew(from: Picture, to: Picture): void {
  const set = from === to ? [] : (laid.get(from) ?? []).filter(({ anew }) => anew), there = laid.get(to) ?? [];
  if (set.length && from.width === to.width && from.height === to.height && !there.some(({ anew }) => anew)) laid.set(to, [...there, ...set]);
}
const paper = new WeakMap<Picture, number>();
/** Pixels for each inch of paper, for this very picture: one that is made smaller or cut out of it has none. */
export function rememberDpi(picture: Picture, dpi: number | null): Picture { if (dpi) paper.set(picture, dpi); return picture; }
export const dpiOn = (picture: Picture): { readonly dpi?: number } => { const dpi = paper.get(picture); return dpi ? { dpi } : {}; };
const openOnes = new WeakMap<Uint8ClampedArray, { readonly state: number; readonly sum: number }>();
const sumOf = ({ buffer, byteLength, byteOffset }: Uint8ClampedArray): number => { let sum = 0; for (const pixel of new Uint32Array(buffer, byteOffset, byteLength / 4)) sum = Math.imul(sum ^ pixel, 0x01000193) + 1 | 0; return sum; };
/** These pixels are the open picture in this state, with its new layers. */
export function rememberOpen(picture: Picture, state: number): Picture { openOnes.set(picture.data, { state, sum: sumOf(picture.data) }); return picture; }
/** Not once the program has painted into them by hand. */
export const openOn = ({ data }: Picture): { readonly ofOpen?: number } => { const its = openOnes.get(data); return its && its.sum === sumOf(data) ? { ofOpen: its.state } : {}; };
const variants = new WeakMap<Picture, ProgramBoxVariant>();
/** For whoever looks at one of many files made from one: only where it differs is there anything to see. */
export function rememberVariant(picture: Picture, of: string, places: readonly Box[] | null): Picture {
  const { height, width } = picture;
  variants.set(picture, { of, places: places && places.map((one) => ({ left: Math.max(0, Math.floor(one.left)), top: Math.max(0, Math.floor(one.top)), right: Math.min(width, Math.ceil(one.right)), bottom: Math.min(height, Math.ceil(one.bottom)) })).filter((one) => one.right > one.left && one.bottom > one.top) });
  return picture;
}
export const variantOf = (picture: Picture | undefined): { readonly variant?: ProgramBoxVariant } => { const variant = picture && variants.get(picture); return variant ? { variant } : {}; };
export const laidOn = (picture: Picture): { readonly laid?: readonly ProgramBoxLaid[] } => { const places = laid.get(picture); return places ? { laid: places } : {}; };

/** Tight [left, top, right, bottom] bounds of solid pixels in canvas coordinates, or null when nothing is solid. */
function solidEnds(picture: Picture): readonly [number, number, number, number] | null {
  const { data, height, left, top, width } = picture;
  let minX = width, minY = height, maxX = 0, maxY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3]! >= 128) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x + 1 > maxX) maxX = x + 1;
        if (y + 1 > maxY) maxY = y + 1;
      }
    }
  }
  return maxX > minX && maxY > minY ? [minX + left, minY + top, maxX + left, maxY + top] : null;
}

/** Throws if any visible layer with `cutOff` sides leaves one of those flat cuts exposed inside the document. */
export function checkWhole(width: number, height: number, layers: readonly PlacedLayer[]): void {
  const visible = layers.filter((layer) => !layer.inside && layer.shown);
  if (!visible.some((layer) => cutOffByLayer.has(layer))) return;
  visible.forEach((layer, index) => {
    const cutOff = cutOffByLayer.get(layer);
    if (!cutOff?.length) return;
    const at = solidEnds(layer.picture());
    if (!at) return;
    const frames: readonly (readonly [number, number, number, number])[] = [
      [0, 0, width, height],
      ...visible
        .slice(0, index)
        .filter((below) => !shadowLayers.has(below) && below.width > layer.width * 0.9 && below.height > layer.height * 0.9)
        .map((below): readonly [number, number, number, number] => [below.left, below.top, below.left + below.width, below.top + below.height]),
    ];
    const open = cutOff.filter((side) => {
      const k = SIDES.indexOf(side as (typeof SIDES)[number]);
      if (k < 0) return false;
      return !frames.some((frame, frameIndex) =>
        frameIndex > 0
          ? Math.abs(at[k]! - frame[k]!) <= EDGE_TOLERANCE
          : k < 2
            ? at[k]! <= frame[k]! + EDGE_TOLERANCE
            : at[k]! >= frame[k]! - EDGE_TOLERANCE,
      );
    });
    if (open.length) {
      const sides = open.join(' and ');
      throw new Error(
        `“${layer.name || 'A thing'}” is cut off flat at the ${sides}: the given photo ends there, and here one would see the cut. Lay it so that this side is on that edge of the picture, or have the missing rest drawn first with \`imagine\`.`,
      );
    }
  });
}
