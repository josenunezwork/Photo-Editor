/** Select Subject inside a box: a program's way to say which of several things it means. */
import type { Compositor } from '@/engine/Compositor';
import { refineFullSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutFull';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { downscaleRgbaIfNeeded } from '@/lib/vector/traceColor';
import type { Document } from '@/model/Document';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { findSubjectInPicture } from '@/ui/canvas/put-behind-lazy/thingInPicture';

export interface PhotoBox { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Clear ground on each side of the box, as a share of it: the finder has to see where the thing ends. */
const AROUND = 0.08;

/** The parts of `found` that lie mostly in the box: what only looks into the clear ground belongs to a neighbor. */
export function withoutNeighbors(found: Float32Array, width: number, height: number, box: PhotoBox): Float32Array | null {
  const solid = Uint8Array.from(found, (value) => (value >= 0.5 ? 1 : 0));
  const { components, labels } = labelComponents(solid, width, height);
  const inside = new Map<number, number>();
  for (let y = Math.max(0, box.y); y < Math.min(height, box.y + box.height); y += 1) {
    for (let x = Math.max(0, box.x); x < Math.min(width, box.x + box.width); x += 1) {
      const label = labels[y * width + x]!;
      if (label) inside.set(label, (inside.get(label) ?? 0) + 1);
    }
  }
  const strangers = components.filter(({ id, pixels }) => (inside.get(id) ?? 0) * 2 < pixels);
  if (strangers.length === components.length) return null;
  const own = found.slice(), gone = new Set(strangers.map(({ id }) => id)), rim = 3;
  // The soft edge round a neighbor has no label and goes with it.
  for (const { box: of } of strangers) {
    for (let y = Math.max(0, of.y - rim); y < Math.min(height, of.y + of.height + rim); y += 1) {
      for (let x = Math.max(0, of.x - rim); x < Math.min(width, of.x + of.width + rim); x += 1) {
        const at = y * width + x, label = labels[at]!;
        if (gone.has(label) || !label) own[at] = 0;
      }
    }
  }
  return own;
}

/** The thing in the box, as large as the photo; null when nothing stands out there. */
export async function findSubjectInBox(source: Document, box: PhotoBox, renderer: Compositor, signal: AbortSignal): Promise<Selection | null> {
  const left = Math.max(0, Math.floor(box.x - box.width * AROUND)), top = Math.max(0, Math.floor(box.y - box.height * AROUND));
  const w = Math.min(source.width, Math.ceil(box.x + box.width * (1 + AROUND))) - left, h = Math.min(source.height, Math.ceil(box.y + box.height * (1 + AROUND))) - top;
  const read = await renderer.readCompositeRegionPixelsSrgbAsync({ ...source, selection: null }, { x: left, y: top, w, h }, signal);
  if (!read) return null;
  const pixels = new Uint8Array(read.data);
  const sample = (longest: number) => {
    const small = downscaleRgbaIfNeeded(pixels, w, h, w * h * Math.min(1, longest / Math.max(w, h)) ** 2);
    return { width: small.width, height: small.height, data: new Uint8Array(small.rgba) };
  };
  const id = `${source.id}:${String(source.revision)}:${[left, top, w, h].join()}`;
  const picture = {
    id, sampleKey: id, width: w, height: h, read: sample, readAsync: async (longest: number) => sample(longest),
    refine: (seed: Uint8Array, grid: Parameters<typeof refineFullSubjectCutout>[4], stop: AbortSignal) => refineFullSubjectCutout(w, h, pixels.slice(), seed, grid, stop),
  };
  const inCutout = { x: Math.round(box.x) - left, y: Math.round(box.y) - top, width: Math.round(box.width), height: Math.round(box.height) };
  // Where the box still holds several things, the one in its middle is meant.
  for (const point of [null, { x: inCutout.x + inCutout.width / 2, y: inCutout.y + inCutout.height / 2 }]) {
    const { selection } = await findSubjectInPicture(picture, point, signal);
    const own = selection?.bounds ? withoutNeighbors(selection.data, w, h, inCutout) : null;
    if (!own) continue;
    const whole = new Float32Array(source.width * source.height);
    for (let y = 0; y < h; y += 1) whole.set(own.subarray(y * w, (y + 1) * w), (top + y) * source.width + left);
    return createSelectionFromNormalizedMask(source.width, source.height, whole);
  }
  return null;
}
