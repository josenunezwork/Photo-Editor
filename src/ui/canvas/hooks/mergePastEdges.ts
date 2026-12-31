import type { Compositor } from '@/engine/Compositor';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { revealAllOperation } from '@/lib/document/pastEdgesFrame';
import { replaceLayers, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import type { HistoryState } from '@/state/history';

import { updateMovedLayerOffsets } from './gestureGeometry';

/** The layers of a merge on a canvas that holds all of them, and where its corner lies on the photo. */
export interface MergeRoom {
  readonly document: Document;
  readonly x: number;
  readonly y: number;
}

/** Null when nothing that is merged reaches past the photo. */
export function mergeRoomPastEdges(target: Document): MergeRoom | null {
  // A clipped layer shows only on its base, however far it reaches.
  const box = revealAllOperation({ ...target, layers: target.layers.filter((layer) => !clippingBaseForLayer(target.layers, layer.id)) });
  if (!box) return null;
  const { height, width, x, y } = box;
  // Everything moves, so an unlinked mask must not stay behind as it does when a person moves its layer.
  const linked = { ...target, layers: target.layers.map((layer) => ({ ...layer, maskLinked: true })) };
  const moved = updateMovedLayerOffsets(linked, Object.fromEntries(target.layers.map(({ id, offset }) => [id, offset])), -x, -y);
  // A group or adjustment without a mask works on the whole canvas; its frame says so.
  const layers = moved.layers.map((layer) => (layer.type === 'raster' || layer.hasMask
    ? layer : { ...layer, offset: { x: 0, y: 0 }, size: { w: width, h: height }, sourceSize: { w: width, h: height } }));
  return { document: { ...target, height, layers, revision: target.revision + 1, width }, x, y };
}

/** Whether the graphics card can draw the room and the photo may hold a layer that large. */
export function mergeRoomFits({ document: { height, width } }: MergeRoom, photo: Document, history: HistoryState, compositor: Compositor): boolean {
  if (Math.max(width, height) > compositor.caps.maxTextureSize) return false;
  const merged = createRasterLayer({ height, name: '', width });
  return admitDocumentByteGrowth({
    afterDocument: replaceLayers(photo, [...photo.layers, merged], photo.activeLayerId),
    beforeDocument: photo,
    history,
    historyBytes: history.estimatedMemoryBytes,
  }).admitted;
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

/**
 * Puts the photo's own pixels into those of the room, so that inside the photo nothing changes at all. False, and
 * `around` not to be used, when the two were drawn differently there, as by a vignette or a blur that goes by the
 * canvas's middle or edge: then what lies outside would not fit on. False too where the photo itself ends at its edge.
 */
export function joinPastEdges(inside: ReadbackPixels, around: ReadbackPixels, { x, y }: MergeRoom): boolean {
  if (endsAtPhotoEdge(inside, around, { x, y })) return false;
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
  for (let row = 0; row < inside.height; row += 1) {
    into.set(from.subarray(row * rowBytes, (row + 1) * rowBytes), ((row - y) * around.width - x) * 4);
  }
  return true;
}
