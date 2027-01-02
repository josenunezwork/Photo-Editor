/**
 * The finished picture that lies in a Photoshop file is Photoshop's own work. What is drawn here is measured against it while the file
 * is still as it was given; and where nothing changed, its pixels stay.
 */
import { getCompositeImageData } from 'ag-psd';

import { readPhotoshopFile } from '@/lib/project/photoshopColorModes';

import { isReadWhereItLies, joinPsd, type PsdParts } from './container';
import { drawLayers, type Drawable } from './draw';
import { effectsOn, reachOf } from './effects';
import { blankPicture, type Box, type Picture } from './pictures';

/** The finished picture stands last in a file, so a copy or download that broke off lacks a part of it. */
export function isCutShort({ channels, depth, height, picture, version, width }: PsdParts): boolean {
  if (picture.length < 2) return true;
  const view = new DataView(picture.buffer, picture.byteOffset, picture.length), packing = view.getUint16(0), rows = channels * height, wide = version === 2 ? 4 : 2;
  if (packing === 0) return picture.length - 2 < rows * Math.ceil((width * depth) / 8);
  if (packing !== 1) return false;
  let needed = 2 + rows * wide;
  if (picture.length < needed) return true;
  for (let row = 0; row < rows; row += 1) needed += wide === 4 ? view.getUint32(2 + row * 4) : view.getUint16(2 + row * 2);
  return picture.length < needed;
}

/** Resource 1057 says in its fifth byte whether the finished picture shows the layers; a file without it is taken at its word. */
const isMarkedOld = ({ resources }: PsdParts): boolean => resources.some(({ data, id }) => id === 1057 && data.length > 4 && data[4] === 0);

/** The finished picture as the file holds it; null when there is none, only an empty one, a part of one, or one that the file itself calls old. */
export function storedPicture(file: PsdParts): Picture | null {
  if (file.depth !== 8 || file.mode !== 3 || file.channels < 3 || isCutShort(file) || isMarkedOld(file)) return null;
  try {
    const { channels, height, picture, version, width } = file;
    // Read where it lies. The rows of a .psb have longer numbers before them, and only the reader of whole files is told so.
    const imageData = version === 1 && isReadWhereItLies(width, height) ? getCompositeImageData({ width, height, channels, colorMode: 3, bitsPerChannel: 8, rawCompositeData: picture }) : readPhotoshopFile(joinPsd({ ...file, records: [], resources: [], blocks: [] }), { useImageData: true, skipThumbnail: true }).imageData;
    if (imageData?.width !== file.width || imageData.height !== file.height) return null;
    // Nobody else holds what was just unpacked, so it is changed in place.
    const data = imageData.data instanceof Uint8ClampedArray ? imageData.data as Uint8ClampedArray<ArrayBuffer> : new Uint8ClampedArray(imageData.data), hasLayers = file.records.length > 0;
    // Photoshop mixes white into what is half clear. Beside layers that say the picture has no clear places, a fourth channel is a saved selection.
    for (let at = 0; at < data.length; at += 4) {
      const cover = data[at + 3]!;
      if (hasLayers && !file.mergedAlpha) data[at + 3] = 255;
      else if (file.mergedAlpha && cover !== 0 && cover !== 255) for (let channel = 0; channel < 3; channel += 1) data[at + channel] = data[at + channel]! * 255 / cover + 255 - 255 * 255 / cover;
    }
    const first = data.slice(0, 4);
    // Programs that write no finished picture leave one color there.
    for (let at = 4; at < data.length; at += 4) if (data[at] !== first[0] || data[at + 1] !== first[1] || data[at + 2] !== first[2] || data[at + 3] !== first[3]) return { width: file.width, height: file.height, left: 0, top: 0, data };
    return null;
  } catch { return null; }
}

/** Where both differ to the eye: more than a soft edge drawn a little differently. */
export interface Unlike { /** Share of the canvas, 0 to 1. */ readonly share: number; /** Average difference, 0 to 255. */ readonly mean: number; readonly boxes: readonly Box[] }
const CELL = 16;
export function unlike(one: Picture, other: Picture): Unlike {
  const across = Math.ceil(one.width / CELL), counts = new Uint16Array(across * Math.ceil(one.height / CELL));
  let sum = 0;
  const from = one.data, to = other.data, { width } = one;
  for (let y = 0, at = 0; at < from.length; y += 1) {
    const row = Math.floor(y / CELL) * across;
    for (let x = 0; x < width; x += 1, at += 4) {
      const cover = from[at + 3]!, coverTo = to[at + 3]!;
      let off: number;
      // Most of a picture is whole in both: there the difference is that of the numbers.
      if (cover === 255 && coverTo === 255) off = Math.max(Math.abs(from[at]! - to[at]!), Math.abs(from[at + 1]! - to[at + 1]!), Math.abs(from[at + 2]! - to[at + 2]!));
      else {
        const a = cover / 255, b = coverTo / 255;
        off = Math.max(Math.abs(from[at]! * a + 255 * (1 - a) - to[at]! * b - 255 * (1 - b)), Math.abs(from[at + 1]! * a + 255 * (1 - a) - to[at + 1]! * b - 255 * (1 - b)), Math.abs(from[at + 2]! * a + 255 * (1 - a) - to[at + 2]! * b - 255 * (1 - b)));
      }
      sum += off;
      if (off > 20) counts[row + Math.floor(x / CELL)]! += 1;
    }
  }
  const boxes: Box[] = [];
  // A third of a cell: letters set half a pixel beside their place do not fill that.
  counts.forEach((count, n) => { if (count > CELL * CELL * 0.33) boxes.push({ left: n % across * CELL, top: Math.floor(n / across) * CELL, right: (n % across + 1) * CELL, bottom: (Math.floor(n / across) + 1) * CELL }); });
  return { share: boxes.length * CELL * CELL / (one.width * one.height), mean: sum / (one.data.length / 4), boxes };
}

/** All a layer paints, with its effects. */
export function paintedBox(layer: Drawable, box: Box): Box {
  const reach = effectsOn(layer.facts.effects).length ? reachOf(layer.facts.effects) : 0;
  return { left: box.left - reach, top: box.top - reach, right: box.right + reach, bottom: box.bottom + reach };
}

/** `base` with these places drawn anew from the layers. */
export function patched(base: Picture, layers: readonly Drawable[], places: readonly Box[]): Picture {
  const boxes = joined(places, base);
  if (boxes.length === 1) {
    const only = boxes[0]!;
    if (only.left === 0 && only.top === 0 && only.right === base.width && only.bottom === base.height) {
      return { ...base, data: drawLayers(blankPicture(base.width, base.height, 0, 0), layers).data };
    }
  }
  const drawn = boxes.map((place) => drawLayers(blankPicture(place.right - place.left, place.bottom - place.top, place.left, place.top), layers));
  const out: Picture = { ...base, data: base.data.slice() };
  for (const { data, height, left, top, width } of drawn) for (let y = 0; y < height; y += 1) out.data.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + top) * out.width + left) * 4);
  return out;
}
/** Places that touch become one, all of them inside the canvas. */
function joined(places: readonly Box[], { height, width }: Picture): Box[] {
  const all = places.map(({ bottom, left, right, top }) => ({ left: Math.max(0, Math.floor(left)), top: Math.max(0, Math.floor(top)), right: Math.min(width, Math.ceil(right)), bottom: Math.min(height, Math.ceil(bottom)) })).filter(({ bottom, left, right, top }) => right > left && bottom > top);
  for (let again = true; again;) {
    again = false;
    for (let a = 0; a < all.length && !again; a += 1) for (let b = a + 1; b < all.length; b += 1) {
      const one = all[a]!, two = all[b]!;
      if (one.left > two.right || two.left > one.right || one.top > two.bottom || two.top > one.bottom) continue;
      all.splice(b, 1);
      all[a] = { left: Math.min(one.left, two.left), top: Math.min(one.top, two.top), right: Math.max(one.right, two.right), bottom: Math.max(one.bottom, two.bottom) };
      again = true;
      break;
    }
  }
  return all;
}
