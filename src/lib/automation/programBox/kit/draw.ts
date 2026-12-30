/**
 * The finished picture from the layers, without a browser, as Photoshop mixes them: on the stored bytes, not in linear light.
 * What it cannot draw truthfully it refuses by name instead of leaving it out.
 */
import { blendF } from '@/engine/blendReference';
import { getBlendModeDefinition } from '@/engine/blendModes';
import { PSD_TO_EDITOR_BLEND } from '@/lib/project/photoshopMixing';
import type { BlendMode, Layer as PsdLayer } from 'ag-psd';

import { blankPicture, type Picture } from './pictures';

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
  const { effects, mask, vectorMask, adjustment, knockout, blendingRanges, channelBlendingRestrictions, artboard, vectorFill } = layer.facts;
  if (effects && !effects.disabled && Object.values(effects).flat().some((effect) => typeof effect === 'object' && effect !== null && (effect as { enabled?: boolean }).enabled !== false)) return 'it has layer effects';
  if (adjustment) return 'it is an adjustment layer';
  if (artboard) return 'it is an artboard';
  if (layer.isStale) return 'its words were changed and only Photoshop can set them';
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

/** Every reason in the visible part of the tree. */
export function whatCannotBeDrawn(layers: readonly Drawable[]): string[] {
  return layers.flatMap((layer) => {
    if (layer.hidden) return [];
    const why = whyNot(layer);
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
  for (let y = Math.max(ground.top, over.top); y < Math.min(ground.top + ground.height, over.top + over.height); y += 1) {
    let at = ((y - ground.top) * ground.width + first - ground.left) * 4, source = ((y - over.top) * over.width + first - over.left) * 4;
    for (let x = first; x < last; x += 1, at += 4, source += 4) {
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

function drawOne(ground: Picture, layer: Drawable, keepsShape: boolean): void {
  if (layer.hidden) return;
  const share = layer.opacity * layer.fillOpacity;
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
    mix(ground, own, base.blendMode, base.opacity * base.fillOpacity, base.coverage(), false);
  }
}

export function drawLayers(ground: Picture, layers: readonly Drawable[]): Picture {
  const reasons = whatCannotBeDrawn(layers);
  if (reasons.length) throw new Error(`This cannot be drawn truthfully here, because ${reasons.slice(0, 5).join('; ')}${reasons.length > 5 ? `; and ${(reasons.length - 5).toString()} more` : ''}. Hide those layers first, or work with layer.picture(), which gives the stored pixels.`);
  drawAll(ground, layers);
  return ground;
}
