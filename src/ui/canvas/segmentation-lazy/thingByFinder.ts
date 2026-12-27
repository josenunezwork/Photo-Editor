/**
 * The thing at a place of a photo as the object finder behind Ask's Point outlines it: it knows a watch with its strap, where
 * color and edge end at the dial. Only where the finder lies on this device already; nothing here asks for it or downloads it.
 */
import type { Compositor } from '@/engine/Compositor';
import { touched } from '@/lib/hand/touched';
import { promptObjectModelAllowed } from '@/lib/segmentation/promptObjectModelChoice';
import type { ObjectOutline } from '@/lib/selection/objectMark';
import type { Document } from '@/model/Document';

import { ASK_OBJECT_SELECTOR_EDGE, askObjectSelectorDeclined, askObjectSelectorWorkSize } from './askObjectSelector';
import { promptSegmentationClient } from './promptSegmentationClient';
import type { PromptFrame } from './promptSegmentationProtocol';

interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
export interface PhotoForFinder {
  /** The finder keeps what it has read of a photo for as long as it is asked by the same name. */
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** The photo at most `edge` pixels long. */
  readAt(edge: number): Promise<Pixels | null>;
}

let last: { readonly compositor: Compositor; readonly witness: NonNullable<ReturnType<Compositor['captureCompositeReadbackWitness']>>; readonly name: string } | null = null;
/** The name of a photo as it looks now. A selection makes a new revision of the document but leaves its pixels, and so keeps the name. The first one is that of Ask's Point. */
export function nameForFinder(compositor: Compositor, photo: Document): string {
  if (last?.compositor === compositor && compositor.compositeReadbackWitnessMatches(last.witness, photo)) return last.name;
  const witness = compositor.captureCompositeReadbackWitness(photo), name = `${photo.id}:${photo.revision}:${ASK_OBJECT_SELECTOR_EDGE}`;
  last = witness && { compositor, witness, name };
  return name;
}

const frameOf = async ({ readAt }: PhotoForFinder, edge: number): Promise<PromptFrame | null> => {
  const read = await readAt(edge);
  return read && { width: read.width, height: read.height, rgba: new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength) };
};
/** The person's yes comes first: without it the finder is not here, and asking its worker would only cost time. */
const isHere = async (): Promise<boolean> => promptObjectModelAllowed() && !askObjectSelectorDeclined() && await promptSegmentationClient().isCached();

let lastRead = '';
/** Lets the finder read the photo ahead of the first click, once for each look of it. */
export async function readPhotoForFinder(photo: PhotoForFinder): Promise<void> {
  if (photo.name === lastRead || !await isHere()) return;
  lastRead = photo.name;
  const frame = await frameOf(photo, ASK_OBJECT_SELECTOR_EDGE);
  if (frame) await promptSegmentationClient().encode({ sampleKey: photo.name, frame, transfer: true, mayDownload: false });
}

/** The thing at a place (in the photo's pixels), hard, on the finder's own grid; null where the finder is not here or finds nothing that the place lies in. */
export async function outlineByFinder(photo: PhotoForFinder, { x, y }: { readonly x: number; readonly y: number }, signal: AbortSignal): Promise<ObjectOutline | null> {
  if (!await isHere() || signal.aborted) return null;
  const { height, width } = askObjectSelectorWorkSize(photo.width, photo.height), at = { x: Math.min(width - 0.001, x * width / photo.width), y: Math.min(height - 0.001, y * height / photo.height) };
  const found = await promptSegmentationClient().select({
    sampleKey: photo.name, points: [at], mode: 'click', output: { width, height }, signal, mayDownload: false, frameOwned: true,
    frame: async () => { const frame = await frameOf(photo, ASK_OBJECT_SELECTOR_EDGE); if (!frame) throw new Error('no pixels'); return frame; },
    ...(Math.max(photo.width, photo.height) > ASK_OBJECT_SELECTOR_EDGE ? { source: edge => frameOf(photo, edge) } : {}),
  });
  const cover = found.ok ? touched(Float32Array.from(found.value.alpha, v => Number(v >= 128)), width, at) : null;
  if (!cover) return null;
  const alpha = new Uint8Array(width * height), { data, rect } = cover;
  for (let v = 0, i = 0; v < rect.h; v += 1) for (let u = 0; u < rect.w; u += 1, i += 1) if (data[i]) alpha[(v + rect.y) * width + u + rect.x] = 255;
  return alpha[Math.floor(at.y) * width + Math.floor(at.x)] ? { alpha, width, height } : null;
}
