/**
 * A layered file as a list, `layers(file).all`: each layer a picture of its own, top first. What is promised of it:
 * - Groups, adjustment layers and layers that hold no pixels are not in it. A hidden layer is, and says `hidden`.
 * - The picture is the layer alone as the design shows it: under its mask, at its opacity, inside the layer it is clipped to, with what its
 *   effects paint around it, no farther than the canvas, and trimmed to its ink. Where nothing of it shows it is one clear pixel.
 * - It is drawn when its pixels or its box are first read, so a list costs nothing to whoever asks only for names, words and fonts; a layer
 *   that cannot be drawn here says why at that moment, and the others are still there.
 * - `name` is one that only this layer has and that a file can have: its own, its whole path where another layer has the same, and a number
 *   behind that where a path is there twice. `set` takes every one of them.
 */
import { nameKey, oneLine } from '@/lib/automation/programBox/fileNames';

import { drawLayers } from './draw';
import { paintedBox } from './finished';
import type { Doc, Layer, LayerKind } from './kit';
import { blankPicture, cut, inkBox, type Box, type Picture } from './pictures';

export interface LayerPicture extends Picture {
  readonly name: string;
  readonly kind: LayerKind;
  /** Where its ink lies, in pixels of the file. */
  readonly box: Box;
  /** Null for what is no text layer. */
  readonly text: string | null;
  readonly fonts: readonly string[];
  /** Of words, a shape or a fill. */
  readonly colors: readonly string[];
  /** Its own eye is off, or that of a group around it or of the layer it is clipped to. */
  readonly hidden: boolean;
  /** 0 to 1, and in the picture already. */
  readonly opacity: number;
}

const isListed = (layer: Layer): boolean => !layer.inside && layer.kind !== 'adjustment' && ((layer.width > 0 && layer.height > 0) || layer.kind === 'fill');
const keyOf = (name: string): string => nameKey(name.trim());
/** A name for a file is `name` or `folder/name`, two folders deep at most, and no part of it begins with a point. */
function fileable(path: string): string {
  const parts = path.split('/').map((part) => oneLine(part).trim().replace(/^\.+/u, '').slice(0, 200) || 'Layer');
  return [...(parts.length > 3 ? [parts.slice(0, -2).join(' - ')] : []), ...parts.slice(parts.length > 3 ? -2 : 0)].join('/');
}

/** The layers of the list with the name each has in it, top first. */
export function namesIn(doc: Doc): Map<Layer, string> {
  const all = doc.all(), listed = all.filter(isListed), called = new Map<string, number>(), wanted = new Map<string, number>(), given = new Set<string>(), names = new Map<Layer, string>();
  for (const { name } of all) called.set(keyOf(name), (called.get(keyOf(name)) ?? 0) + 1);
  const plain = listed.map((layer) => fileable(called.get(keyOf(layer.name)) === 1 ? layer.name : layer.path));
  for (const name of plain) wanted.set(keyOf(name), (wanted.get(keyOf(name)) ?? 0) + 1);
  for (const [at, layer] of listed.entries()) {
    let name = wanted.get(keyOf(plain[at]!))! > 1 ? `${plain[at]!} 1` : plain[at]!;
    for (let n = 2; given.has(keyOf(name)); n += 1) name = `${plain[at]!} ${n.toString()}`;
    given.add(keyOf(name));
    names.set(layer, name);
  }
  return names;
}

/** How much of each pixel the layer that others are clipped to lets through, 0 to 1: its own shape under its mask, at its opacity. */
function shapeOf(frame: Layer, { height, left, top, width }: Picture): (x: number, y: number) => number {
  const { coverage, fillOpacity, inside, opacity, pixels } = frame.drawable(), cover = coverage(), share = opacity * fillOpacity;
  const own = inside ? drawLayers(blankPicture(width, height, left, top), inside) : pixels();
  return (x, y) => (!own || x < own.left || y < own.top || x >= own.left + own.width || y >= own.top + own.height ? 0 : own.data[((y - own.top) * own.width + x - own.left) * 4 + 3]! / 255 * (cover ? cover(x, y) / 255 : 1) * share);
}

function seenAlone(layer: Layer): Picture {
  layer.doc.assertCanWritePixels('The picture of a layer');
  const { doc } = layer, own = layer.drawable(), rect = layer.width > 0 ? { left: layer.left, top: layer.top, right: layer.right, bottom: layer.bottom } : { left: 0, top: 0, right: doc.width, bottom: doc.height }, reach = paintedBox(own, rect);
  const room = { left: Math.max(0, reach.left), top: Math.max(0, reach.top), right: Math.min(doc.width, reach.right), bottom: Math.min(doc.height, reach.bottom) }, nothing = blankPicture(1, 1, rect.left, rect.top);
  if (room.right <= room.left || room.bottom <= room.top) return nothing;
  const drawn = drawLayers(blankPicture(room.right - room.left, room.bottom - room.top, room.left, room.top), [{ ...own, hidden: false, clipping: false, blendMode: 'normal' }]), frame = layer.frame();
  if (frame) { const lets = shapeOf(frame, drawn); for (let y = 0, at = 3; y < drawn.height; y += 1) for (let x = 0; x < drawn.width; x += 1, at += 4) if (drawn.data[at]) drawn.data[at] = drawn.data[at]! * lets(x + drawn.left, y + drawn.top); }
  const seen = doc.colors.out(drawn), ink = inkBox(seen);
  return ink ? cut(seen, ink) : nothing;
}

function entryOf(layer: Layer, name: string): LayerPicture {
  let drawn: Picture | null = null;
  const seen = (): Picture => drawn ??= seenAlone(layer), frame = layer.frame(), boxOf = (): Box => { const { height, left, top, width } = seen(); return { left, top, right: left + width, bottom: top + height }; };
  const facts: Omit<LayerPicture, keyof Picture | 'box'> = { name, kind: layer.kind, text: layer.text, fonts: layer.fonts, colors: layer.colors, hidden: !layer.shown || (frame !== null && !frame.shown), opacity: layer.opacity };
  const late = (read: (picture: Picture) => unknown): PropertyDescriptor => ({ enumerable: true, get: () => read(seen()) });
  return Object.defineProperties({ ...facts }, {
    box: { enumerable: true, get: boxOf }, width: late((one) => one.width), height: late((one) => one.height), left: late((one) => one.left), top: late((one) => one.top), data: late((one) => one.data),
    // Printed, it is its facts and not its pixels; of one that cannot be drawn, why.
    toJSON: { value: () => { try { return { ...facts, box: boxOf() }; } catch (error) { return { ...facts, box: null, cannot: error instanceof Error ? error.message : String(error) }; } } },
  }) as LayerPicture;
}

export const listOf = (doc: Doc): LayerPicture[] => [...namesIn(doc)].map(([layer, name]) => entryOf(layer, name));
/** The layer that has this name in the list. */
export const listedAs = (doc: Doc, name: string): Layer | undefined => [...namesIn(doc)].find(([, own]) => keyOf(own) === keyOf(name))?.[0];
