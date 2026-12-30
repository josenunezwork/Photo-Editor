/**
 * The finished picture from the layers, without a browser, as Photoshop mixes them: on the stored bytes, not in linear light.
 * What it cannot draw truthfully it refuses by name instead of leaving it out.
 */
import { blendF } from '@/engine/blendReference';
import { getBlendModeDefinition } from '@/engine/blendModes';
import { PSD_TO_EDITOR_BLEND } from '@/lib/project/photoshopMixing';
import type { BlendMode, Layer as PsdLayer } from 'ag-psd';

import { adjustedBy } from './adjusted';
import { effectNotDrawn, effectsOn, withEffects } from './effects';
import { blankPicture, inkBox, type Picture } from './pictures';

export interface Drawable {
  readonly name: string;
  readonly hidden: boolean;
  readonly opacity: number;
  readonly fillOpacity: number;
  readonly blendMode: BlendMode;
  readonly clipping: boolean;
  /** Bottom first; null when this is no group. */
  readonly inside: readonly Drawable[] | null;
  readonly facts: PsdLayer;
  /** Its picture still shows words that were changed since. */
  readonly isStale: boolean;
  /** Why its new words could not be drawn. */
  readonly whyStale?: string | null;
  pixels(): Picture | null;
  /** 0 to 255 for a place on the canvas. */
  coverage(): ((x: number, y: number) => number) | null;
}

/** The app counts these from another kind of lightness than Photoshop, or by chance. */
const NOT_DRAWN: ReadonlySet<BlendMode> = new Set(['dissolve', 'hue', 'saturation', 'color', 'luminosity', 'darker color', 'lighter color', 'hard mix']);
/** With these Photoshop's Fill is something else than its Opacity. */
const FILL_DIFFERS: ReadonlySet<BlendMode> = new Set(['color burn', 'linear burn', 'color dodge', 'linear dodge', 'vivid light', 'linear light', 'hard mix', 'difference']);

const isOpenRange = (range: readonly number[] | undefined): boolean => !range || (range[0] === 0 && range[1] === 0 && range[2] === 255 && range[3] === 255);

/** Why this one layer cannot be drawn here, or null. */
function whyNot(layer: Drawable): string | null {
  const { mask, vectorMask, adjustment, knockout, blendingRanges, channelBlendingRestrictions, artboard, vectorFill } = layer.facts;
  const effect = effectNotDrawn(layer.facts.effects);
  if (effect) return effect;
  if (adjustment && (!adjustedBy(adjustment) || layer.blendMode !== 'normal')) return `it is an adjustment layer (${adjustment.type})`;
  if (artboard) return 'it is an artboard';
  if (layer.isStale) return layer.whyStale ?? 'its words were changed and only Photoshop can set them';
  if (mask && !mask.disabled && mask.userMaskFeather) return 'its mask has a soft edge from Photoshop';
  if (vectorMask && !vectorMask.disable && (layer.inside || !vectorFill)) return 'it is cut by a vector mask';
  if (NOT_DRAWN.has(layer.blendMode)) return `of its blend mode “${layer.blendMode}”`;
  if (layer.fillOpacity < 1 && FILL_DIFFERS.has(layer.blendMode)) return `of its Fill together with “${layer.blendMode}”`;
  if (knockout) return 'it knocks out what lies below';
  if (channelBlendingRestrictions?.length) return 'it paints only some color channels';
  if (blendingRanges && ![blendingRanges.compositeGrayBlendSource, blendingRanges.compositeGraphBlendDestinationRange, ...blendingRanges.ranges.flatMap(({ destRange, sourceRange }) => [sourceRange, destRange])].every(isOpenRange)) return 'of its Blend If';
  if (!layer.inside && vectorFill && !layer.pixels()) return vectorFill.type === 'color' ? 'it is a shape without a stored picture' : 'its fill is a gradient or a pattern';
  return null;
}

/** Effects that lie around a layer: what is clipped to it does not touch them. */
const OUTSIDE: ReadonlySet<string> = new Set(['dropShadow', 'outerGlow', 'stroke']);

/** Every reason in the visible part of the tree. */
export function whatCannotBeDrawn(layers: readonly Drawable[]): string[] {
  return layers.flatMap((layer, at) => {
    if (layer.hidden) return [];
    const painted = effectsOn(layer.facts.effects).filter((effect) => !OUTSIDE.has(effect));
    const why = whyNot(layer) ?? (painted.length && layers[at + 1]?.clipping ? 'it carries clipped layers and effects painted on it' : null);
    return [...(why ? [`“${layer.name}”: ${why}`] : []), ...whatCannotBeDrawn(layer.inside ?? [])];
  });
}

/** Photoshop's published formulas where the app's reference has none, or GIMP's: `b` below, `s` above. */
const OWN: Partial<Record<BlendMode, (b: number, s: number) => number>> = {
  'color burn': (b, s) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - (1 - b) / s),
  'color dodge': (b, s) => (b <= 0 ? 0 : s >= 1 ? 1 : b / (1 - s)),
  'vivid light': (b, s) => (s <= 0.5 ? (s <= 0 ? 0 : 1 - (1 - b) / (2 * s)) : s >= 1 ? 1 : b / (2 * (1 - s))),
  'soft light': (b, s) => (s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (Math.sqrt(b) - b)),
  divide: (b, s) => (s <= 0 ? 1 : b / s),
};

const tables = new Map<BlendMode, Uint8Array>();
/** What each pair of bytes gives, below by above. Every mode drawn here works on one channel at a time. */
function tableOf(mode: BlendMode): Uint8Array {
  const known = tables.get(mode);
  if (known) return known;
  const editor = PSD_TO_EDITOR_BLEND.get(mode);
  if (!editor) throw new Error(`This kit does not know the blend mode “${mode}”.`);
  const { fIndex } = getBlendModeDefinition(editor), own = OWN[mode], table = new Uint8Array(65_536);
  for (let below = 0; below < 256; below += 1) for (let above = 0; above < 256; above += 1) {
    const b = below / 255, s = above / 255;
    table[below << 8 | above] = Math.round(255 * Math.max(0, Math.min(1, own ? own(b, s) : blendF(fIndex, [b, b, b], [s, s, s])[0])));
  }
  tables.set(mode, table);
  return table;
}

function mix(ground: Picture, over: Picture, mode: BlendMode, share: number, coverage: ((x: number, y: number) => number) | null, keepsShape: boolean): void {
  const table = mode === 'normal' || mode === 'pass through' ? null : tableOf(mode), to = ground.data, from = over.data;
  const first = Math.max(ground.left, over.left), last = Math.min(ground.left + ground.width, over.left + over.width);
  // Where a layer covers wholly, or nothing lies below it, the pixel is that of the layer.
  const isPlain = !table && share === 1 && !coverage && !keepsShape && to.byteOffset % 4 === 0 && from.byteOffset % 4 === 0, pixelsTo = isPlain ? new Uint32Array(to.buffer, to.byteOffset, to.length >> 2) : null, pixelsFrom = isPlain ? new Uint32Array(from.buffer, from.byteOffset, from.length >> 2) : null;
  for (let y = Math.max(ground.top, over.top); y < Math.min(ground.top + ground.height, over.top + over.height); y += 1) {
    let at = ((y - ground.top) * ground.width + first - ground.left) * 4, source = ((y - over.top) * over.width + first - over.left) * 4;
    for (let x = first; x < last; x += 1, at += 4, source += 4) {
      if (pixelsTo) { const cover = from[source + 3]!; if (cover === 0) continue; if (cover === 255 || to[at + 3] === 0) { pixelsTo[at >> 2] = pixelsFrom![source >> 2]!; continue; } }
      let above = from[source + 3]! / 255 * share;
      if (above > 0 && coverage) above *= coverage(x, y) / 255;
      if (above === 0) continue;
      const below = to[at + 3]! / 255;
      if (keepsShape && below === 0) continue;
      const alpha = keepsShape ? below : above + below - above * below;
      // Of what is seen here: from above where nothing lies below, mixed where both are, from below for the rest.
      const alone = keepsShape ? 0 : above * (1 - below) / alpha, both = keepsShape ? above : above * below / alpha;
      for (let channel = 0; channel < 3; channel += 1) {
        const b = to[at + channel]!, s = from[source + channel]!;
        to[at + channel] = s * alone + (table ? table[b << 8 | s]! : s) * both + b * (1 - alone - both);
      }
      to[at + 3] = alpha * 255;
    }
  }
}

const effectTable = (mode: BlendMode): Uint8Array | null => (mode === 'normal' ? null : tableOf(mode));

/** The part of a layer that can be seen on this ground, with its mask in it and `room` for what its effects reach. */
function inked(ground: Picture, picture: Picture, coverage: ((x: number, y: number) => number) | null): Picture | null {
  const box = inkBox(picture);
  if (!box) return null;
  // A part of the canvas needs no more than what may reach into it.
  const reach = 400, left = Math.max(box.left, ground.left - reach), top = Math.max(box.top, ground.top - reach), right = Math.min(box.right, ground.left + ground.width + reach), bottom = Math.min(box.bottom, ground.top + ground.height + reach);
  if (right <= left || bottom <= top) return null;
  const out = blankPicture(right - left, bottom - top, left, top);
  for (let y = top; y < bottom; y += 1) {
    const from = ((y - picture.top) * picture.width + left - picture.left) * 4, to = (y - top) * out.width * 4;
    out.data.set(picture.data.subarray(from, from + out.width * 4), to);
    if (coverage) for (let x = left; x < right; x += 1) out.data[to + (x - left) * 4 + 3] = out.data[to + (x - left) * 4 + 3]! * coverage(x, y) / 255;
  }
  return out;
}

/** A picture with its shadows, strokes and overlays, laid on the ground. */
function drawWithEffects(ground: Picture, layer: Drawable, picture: Picture, coverage: ((x: number, y: number) => number) | null, keepsShape: boolean): void {
  const shape = inked(ground, picture, coverage);
  if (!shape) return;
  const { below, own } = withEffects(shape, layer.facts.effects!, layer.fillOpacity, effectTable);
  for (const one of below) mix(ground, one.picture, one.mode, layer.opacity, null, keepsShape);
  mix(ground, own, layer.blendMode === 'pass through' ? 'normal' : layer.blendMode, layer.opacity, null, keepsShape);
}

/** Levels, curves and the like change what lies below them. */
function adjust(ground: Picture, layer: Drawable): void {
  const paint = adjustedBy(layer.facts.adjustment!)!, coverage = layer.coverage(), { data } = ground, share = layer.opacity * layer.fillOpacity;
  for (let at = 0; at < data.length; at += 4) {
    if (!data[at + 3]) continue;
    const pixel = at / 4, part = share * (coverage ? coverage(ground.left + pixel % ground.width, ground.top + Math.floor(pixel / ground.width)) / 255 : 1);
    if (part > 0) for (let channel = 0; channel < 3; channel += 1) data[at + channel] = data[at + channel]! * (1 - part) + paint[channel]![data[at + channel]!]! * part;
  }
}

function drawOne(ground: Picture, layer: Drawable, keepsShape: boolean): void {
  if (layer.hidden) return;
  if (layer.facts.adjustment) { adjust(ground, layer); return; }
  const share = layer.opacity * layer.fillOpacity;
  if (effectsOn(layer.facts.effects).length) {
    const reach = 400, wide = layer.inside && blankPicture(ground.width + reach * 2, ground.height + reach * 2, ground.left - reach, ground.top - reach);
    if (wide) drawAll(wide, layer.inside!);
    const pixels = wide ?? layer.pixels();
    if (pixels) drawWithEffects(ground, layer, pixels, layer.coverage(), keepsShape);
    return;
  }
  if (!layer.inside) {
    const pixels = layer.pixels();
    if (pixels) mix(ground, pixels, layer.blendMode, share, layer.coverage(), keepsShape);
    return;
  }
  const coverage = layer.coverage();
  if (layer.blendMode !== 'pass through' || keepsShape) {
    const own = blankPicture(ground.width, ground.height, ground.left, ground.top);
    drawAll(own, layer.inside);
    mix(ground, own, layer.blendMode, share, coverage, keepsShape);
  } else if (share === 1 && !coverage) drawAll(ground, layer.inside);
  else {
    const after: Picture = { ...ground, data: ground.data.slice() };
    drawAll(after, layer.inside);
    for (let at = 0; at < ground.data.length; at += 4) {
      const pixel = at / 4, part = share * (coverage ? coverage(ground.left + pixel % ground.width, ground.top + Math.floor(pixel / ground.width)) / 255 : 1);
      const before = ground.data[at + 3]! * (1 - part), later = after.data[at + 3]! * part, alpha = before + later;
      if (alpha > 0) for (let channel = 0; channel < 3; channel += 1) ground.data[at + channel] = (ground.data[at + channel]! * before + after.data[at + channel]! * later) / alpha;
      ground.data[at + 3] = alpha;
    }
  }
}

function drawAll(ground: Picture, layers: readonly Drawable[]): void {
  for (let at = 0; at < layers.length; at += 1) {
    const base = layers[at]!, clipped: Drawable[] = [];
    while (layers[at + 1]?.clipping) clipped.push(layers[at += 1]!);
    if (base.hidden) continue;
    if (!clipped.some(({ hidden }) => !hidden)) { drawOne(ground, base, false); continue; }
    // A layer and what is clipped to it are mixed among themselves first, inside its shape.
    const own = blankPicture(ground.width, ground.height, ground.left, ground.top);
    if (base.inside) drawAll(own, base.inside);
    else { const pixels = base.pixels(); if (pixels) mix(own, pixels, 'normal', 1, null, false); }
    for (const layer of clipped) drawOne(own, layer, true);
    if (effectsOn(base.facts.effects).length) { drawWithEffects(ground, base, own, base.coverage(), false); continue; }
    mix(ground, own, base.blendMode, base.opacity * base.fillOpacity, base.coverage(), false);
  }
}

export function drawLayers(ground: Picture, layers: readonly Drawable[]): Picture {
  const reasons = whatCannotBeDrawn(layers);
  if (reasons.length) throw new Error(`This cannot be drawn truthfully here, because ${reasons.slice(0, 5).join('; ')}${reasons.length > 5 ? `; and ${(reasons.length - 5).toString()} more` : ''}. Hide those layers first, or work with layer.picture(), which gives the stored pixels.`);
  drawAll(ground, layers);
  return ground;
}
