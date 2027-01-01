import type { Compositor } from '@/engine/Compositor';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { replaceLayers, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { HistoryState } from '@/state/history';

import { updateMovedLayerOffsets } from './gestureGeometry';

/** The layers of a merge on a canvas that holds what they draw past the photo, and where its corner lies on the photo. */
export interface MergeRoom {
  readonly document: Document;
  /** Whether a layer as large as this may take their place; else the room only shows whether something lies outside. */
  readonly mayBeKept: boolean;
  /** Something lies still further out, where the room does not show it. */
  readonly goesOn: boolean;
  readonly x: number;
  readonly y: number;
}

/** So far past the photo a merge looks for what it cuts off when it has no room to keep it. */
const LOOK = 256;

/** Null when nothing that is merged can reach past the photo. */
export function mergeRoomPastEdges(target: Document, photo: Document, history: HistoryState, compositor: Compositor): MergeRoom | null {
  const frame = compositor.drawnFrame(target);
  if (!frame) return null;
  const most = compositor.caps.maxTextureSize;
  const fits = Math.max(frame.w, frame.h) <= most && admitDocumentByteGrowth({
    afterDocument: replaceLayers(photo, [...photo.layers, createRasterLayer({ height: frame.h, name: '', width: frame.w })], photo.activeLayerId),
    beforeDocument: photo,
    history,
    historyBytes: history.estimatedMemoryBytes,
  }).admitted;
  if (fits) return { document: onFrame(target, frame), goesOn: false, mayBeKept: true, x: frame.x, y: frame.y };
  const [left, width] = nearEdges(frame.x, frame.w, target.width, most), [top, height] = nearEdges(frame.y, frame.h, target.height, most);
  const { artwork } = frame;
  const goesOn = artwork.x < left || artwork.y < top || artwork.x + artwork.w > left + width || artwork.y + artwork.h > top + height;
  return { document: onFrame(target, { h: height, w: width, x: left, y: top }), goesOn, mayBeKept: false, x: left, y: top };
}

/** Where a side of the smaller room starts, and its length. */
function nearEdges(from: number, length: number, photo: number, most: number): readonly [number, number] {
  const spare = Math.max(0, Math.min(LOOK, Math.floor((most - photo) / 2)));
  const start = Math.max(from, -spare);
  return [start, Math.min(from + length, photo + spare) - start];
}

function onFrame(target: Document, { h: height, w: width, x, y }: { readonly h: number; readonly w: number; readonly x: number; readonly y: number }): Document {
  // Everything moves, so an unlinked mask must not stay behind as it does when a person moves its layer.
  const linked = { ...target, layers: target.layers.map((layer) => ({ ...layer, maskLinked: true })) };
  const moved = updateMovedLayerOffsets(linked, Object.fromEntries(target.layers.map(({ id, offset }) => [id, offset])), -x, -y);
  // A group or adjustment without a mask works on the whole canvas; its frame says so.
  const layers = moved.layers.map((layer) => (layer.type === 'raster' || layer.hasMask
    ? layer : { ...layer, offset: { x: 0, y: 0 }, size: { w: width, h: height }, sourceSize: { w: width, h: height } }));
  return { ...target, height, layers, revision: target.revision + 1, width };
}

/** What a step of 8-bit rounding on the way moves a channel at most (`MERGE_ROUNDING` in `useLayerMergeActions`). */
const SAME = 3;
/** The rim of a turned layer rounds a stray pixel further, so a few may, for this many pixels of the photo's sides. */
const SIDE_PER_STRAY = 10;

/** Rounding at a turned layer's corner may look like the photo's edge for this many pixels. */
const EDGE_STRAY = 16;

/**
 * Whether the picture gets suddenly weaker right past the photo's edge, as when a photo is merged with something that
 * hangs over: a blur of the larger layer would then make the photo's edge see-through. A fade that crosses the edge goes
 * on as steeply as it came.
 */
function endsAtPhotoEdge(inside: ReadbackPixels, room: ReadbackPixels, { x, y }: Pick<MergeRoom, 'x' | 'y'>): boolean {
  const { height, width } = inside;
  const alpha = (from: ReadbackPixels, column: number, row: number) => from.data[(row * from.width + column) * 4 + 3]!;
  let found = 0;
  const look = (column: number, row: number, dx: number, dy: number) => {
    const c = column + dx - x, r = row + dy - y;
    if (c < 0 || r < 0 || c >= room.width || r >= room.height) return;
    const edge = alpha(inside, column, row), slope = Math.abs(edge - alpha(inside, column - dx, row - dy));
    if (edge - alpha(room, c, r) > SAME + 2 * slope) found += 1;
  };
  for (let row = 0; row < height; row += 1) { look(0, row, -1, 0); look(width - 1, row, 1, 0); }
  for (let column = 0; column < width; column += 1) { look(column, 0, 0, -1); look(column, height - 1, 0, 1); }
  return found > EDGE_STRAY;
}

/** Whether the photo's pixels and those of the room are the same where both are. */
function agreeOnPhoto(inside: ReadbackPixels, around: ReadbackPixels, { x, y }: Pick<MergeRoom, 'x' | 'y'>): boolean {
  const from = inside.data, into = around.data, rowBytes = inside.width * 4;
  let stray = (inside.width + inside.height) / SIDE_PER_STRAY;
  for (let row = 0; row < inside.height; row += 1) {
    const start = row * rowBytes, shift = ((row - y) * around.width - x) * 4 - start;
    for (let at = start; at < start + rowBytes; at += 4) {
      const a = from[at + 3]!, b = into[at + shift + 3]!;
      // By what shows: a clear pixel's color says nothing.
      const apart = (channel: number) => Math.abs(from[at + channel]! * a - into[at + shift + channel]! * b) > SAME * 255;
      if (Math.abs(a - b) > SAME || apart(0) || apart(1) || apart(2)) {
        stray -= 1;
        if (stray < 0) return false;
      }
    }
  }
  return true;
}

interface Drawn { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly shows: boolean; readonly runsOut: boolean }

/**
 * The box of the photo with every pixel drawn outside it, in the room's pixels; whether any of those can be seen, and
 * whether one that can lies on a side that was widened: those are clear when the room holds everything.
 */
function drawnPastPhoto({ data, height, width }: ReadbackPixels, photo: { readonly height: number; readonly width: number }, { x, y }: Pick<MergeRoom, 'x' | 'y'>): Drawn {
  let left = -x, top = -y, right = left + photo.width, bottom = top + photo.height, runsOut = false, shows = false;
  const [photoLeft, photoTop, photoRight, photoBottom] = [left, top, right, bottom];
  for (let row = 0; row < height; row += 1) {
    const besidePhoto = row >= photoTop && row < photoBottom;
    for (let column = 0; column < width; column += 1) {
      if (besidePhoto && column === photoLeft) column = photoRight;
      const alpha = column < width ? data[(row * width + column) * 4 + 3]! : 0;
      if (alpha === 0) continue;
      if (alpha > SAME) {
        shows = true;
        runsOut ||= (column === 0 && photoLeft > 0) || (row === 0 && photoTop > 0)
          || (column === width - 1 && photoRight < width) || (row === height - 1 && photoBottom < height);
      }
      left = Math.min(left, column); right = Math.max(right, column + 1);
      top = Math.min(top, row); bottom = Math.max(bottom, row + 1);
    }
  }
  return { bottom, left, right, runsOut, shows, top };
}

/** What becomes of a merge: its pixels, where their corner lies on the photo, and whether something that showed outside is lost. */
export interface JoinedMerge {
  readonly cutOff: boolean;
  readonly pixels: ReadbackPixels;
  readonly x: number;
  readonly y: number;
}

/**
 * The photo's own pixels inside those of the room, so that inside the photo nothing changes at all, as large as what is
 * drawn. Only the photo's, when the two were drawn differently there, as by a vignette or a blur that goes by the
 * canvas's middle or edge: then what lies outside would not fit on. Only the photo's too where the photo itself ends at
 * its edge, where the drawing goes on past the room, and where nothing outside can be seen. `around` is null when the
 * room could not be drawn.
 */
export function joinPastEdges(inside: ReadbackPixels, around: ReadbackPixels | null, room: MergeRoom | null): JoinedMerge {
  const photoOnly = (cutOff: boolean): JoinedMerge => ({ cutOff, pixels: inside, x: 0, y: 0 });
  if (!room) return photoOnly(false);
  if (!around) return photoOnly(true);
  const { bottom, left, right, runsOut, shows, top } = drawnPastPhoto(around, inside, room);
  if (!shows) return photoOnly(room.goesOn);
  const { width } = around;
  if (!room.mayBeKept || runsOut || endsAtPhotoEdge(inside, around, room) || !agreeOnPhoto(inside, around, room)) return photoOnly(true);
  const [w, h] = [right - left, bottom - top], data = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) {
    const start = ((row + top) * width + left) * 4;
    data.set(around.data.subarray(start, start + w * 4), row * w * 4);
  }
  const [x, y] = [left + room.x, top + room.y];
  for (let row = 0; row < inside.height; row += 1) {
    data.set(inside.data.subarray(row * inside.width * 4, (row + 1) * inside.width * 4), ((row - y) * w - x) * 4);
  }
  return { cutOff: false, pixels: { data, height: h, width: w }, x, y };
}
