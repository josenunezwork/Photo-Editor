/** Select Subject inside a box: a program's way to say which of several things it means. */
import type { Compositor } from '@/engine/Compositor';
import { refineFullSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutFull';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { BOX_EDGE, cutOutInBox, OUTLINE_EDGE, sharpenCut, type PixelBox } from '@/lib/selection/boxCutout';
import { downscaleRgbaIfNeeded } from '@/lib/vector/traceColor';
import type { Document } from '@/model/Document';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { findSubjectInPicture } from '@/ui/canvas/put-behind-lazy/thingInPicture';

/** Ground on each side of the box that is looked at too, as a share of it. The finder of single subjects wants less, or it sees the neighbors. */
const AROUND = 0.25, AROUND_FINDER = 0.08;
/** A part smaller than this share of the largest does not say how far a thing reaches. */
const CRUMB = 0.08;
/** What reaches over less of the box than this is not what the box was drawn around. */
const LEAST_FIT = 0.25;

interface Cutting { readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly data: Uint8Array }
interface Found { readonly fit: number; readonly mask: Float32Array }

/** `mask` without the parts that lie mostly outside the box, and how well what is left fills it: 1 when both have the same bounds. */
export function fitToBox(mask: Float32Array, width: number, height: number, box: PixelBox): Found | null {
  const { components, labels } = labelComponents(Uint8Array.from(mask, (value) => (value >= 0.5 ? 1 : 0)), width, height);
  const inside = new Map<number, number>();
  for (let y = Math.max(0, box.y); y < Math.min(height, box.y + box.height); y += 1) {
    for (let x = Math.max(0, box.x); x < Math.min(width, box.x + box.width); x += 1) {
      const label = labels[y * width + x]!;
      if (label) inside.set(label, (inside.get(label) ?? 0) + 1);
    }
  }
  const own = components.filter(({ id, pixels }) => (inside.get(id) ?? 0) * 2 >= pixels);
  if (own.length === 0) return null;
  const kept = mask.slice(), stays = new Set(own.map(({ id }) => id)), rim = 3;
  // The soft edge round a neighbor has no label and goes with it.
  for (const { box: of, id } of components) {
    if (stays.has(id)) continue;
    for (let y = Math.max(0, of.y - rim); y < Math.min(height, of.y + of.height + rim); y += 1) {
      for (let x = Math.max(0, of.x - rim); x < Math.min(width, of.x + of.width + rim); x += 1) if (!stays.has(labels[y * width + x]!)) kept[y * width + x] = 0;
    }
  }
  const largest = Math.max(...own.map(({ pixels }) => pixels)), parts = own.filter(({ pixels }) => pixels >= largest * CRUMB).map(({ box: of }) => of);
  const left = Math.min(...parts.map(({ x }) => x)), top = Math.min(...parts.map(({ y }) => y)), right = Math.max(...parts.map((of) => of.x + of.width)), bottom = Math.max(...parts.map((of) => of.y + of.height));
  const both = Math.max(0, Math.min(right, box.x + box.width) - Math.max(left, box.x)) * Math.max(0, Math.min(bottom, box.y + box.height) - Math.max(top, box.y));
  return { fit: both / ((right - left) * (bottom - top) + box.width * box.height - both), mask: kept };
}

function sampleOf({ data, height, width }: Cutting, longest: number) {
  const small = downscaleRgbaIfNeeded(data, width, height, width * height * Math.min(1, longest / Math.max(width, height)) ** 2);
  return { width: small.width, height: small.height, data: new Uint8Array(small.rgba) };
}

/** The app's own finder of subjects, in the box and a little around it. */
async function byFinder(cutting: Cutting, id: string, signal: AbortSignal): Promise<Float32Array | null> {
  const { data, height, width } = cutting;
  const { selection } = await findSubjectInPicture({
    id, sampleKey: id, width, height, read: (longest) => sampleOf(cutting, longest), readAsync: async (longest) => sampleOf(cutting, longest),
    refine: (seed, grid, stop) => refineFullSubjectCutout(width, height, data.slice(), seed, grid, stop),
  }, null, signal);
  return selection?.bounds ? selection.data : null;
}

/** By color and edges against the ground around the box, then fitted to the picture at its own size. */
async function byGround(cutting: Cutting, box: PixelBox, signal: AbortSignal): Promise<Float32Array | null> {
  const { data, height, width } = cutting, small = sampleOf(cutting, BOX_EDGE), scale = small.width / width;
  const thing = await cutOutInBox(small, { x: Math.round(box.x * scale), y: Math.round(box.y * scale), width: Math.round(box.width * scale), height: Math.round(box.height * scale) }, () => new Promise((resolve) => { setTimeout(resolve, 0); }));
  if (!thing || signal.aborted) return null;
  const larger = sampleOf(cutting, OUTLINE_EDGE), sharp = sharpenCut(larger, thing, small.width, small.height);
  const alpha = await refineFullSubjectCutout(width, height, data.slice(), sharp.map((value) => value * 255), { width: larger.width, height: larger.height }, signal);
  return alpha && Float32Array.from(alpha, (value) => value / 255);
}

/** The thing in the box, as large as the photo; null when nothing there fits the box. */
export async function findSubjectInBox(source: Document, box: PixelBox, renderer: Compositor, signal: AbortSignal): Promise<Selection | null> {
  const cutTo = async (around: number): Promise<Cutting | null> => {
    const left = Math.max(0, Math.floor(box.x - box.width * around)), top = Math.max(0, Math.floor(box.y - box.height * around));
    const width = Math.min(source.width, Math.ceil(box.x + box.width * (1 + around))) - left, height = Math.min(source.height, Math.ceil(box.y + box.height * (1 + around))) - top;
    const read = await renderer.readCompositeRegionPixelsSrgbAsync({ ...source, selection: null }, { x: left, y: top, w: width, h: height }, signal);
    return read && { left, top, width, height, data: new Uint8Array(read.data) };
  };
  let best: { readonly at: Cutting; readonly found: Found } | null = null;
  for (const [around, find] of [[AROUND, byGround], [AROUND_FINDER, (at: Cutting) => byFinder(at, `${source.id}:${String(source.revision)}:${Object.values(box).join()}`, signal)]] as const) {
    const at = await cutTo(around);
    if (!at) return null;
    const own = { x: box.x - at.left, y: box.y - at.top, width: box.width, height: box.height }, mask = await find(at, own, signal);
    const found = mask && fitToBox(mask, at.width, at.height, own);
    if (found && (!best || found.fit > best.found.fit)) best = { at, found };
  }
  if (!best || best.found.fit < LEAST_FIT) return null;
  const { at, found: { mask } } = best, whole = new Float32Array(source.width * source.height);
  for (let y = 0; y < at.height; y += 1) whole.set(mask.subarray(y * at.width, (y + 1) * at.width), (at.top + y) * source.width + at.left);
  return createSelectionFromNormalizedMask(source.width, source.height, whole);
}
