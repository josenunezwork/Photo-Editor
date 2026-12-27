/**
 * The numbered map of the open photo, for a program that calculates better than it aims, and what a sum over its numbers
 * selects. The numbers are kept with the open photo, so that they stay with their places while it is edited.
 */
import type { Compositor } from '@/engine/Compositor';
import { readPartExpression } from '@/lib/photoMap/partExpression';
import { MOST_PARTS, PART_MAP_EDGE } from '@/lib/photoMap/mapLimits';
import type { MapPicture, PartMap } from '@/lib/photoMap/partsOfPhoto';
import { makePhotoMap, selectByMap } from '@/lib/photoMap/photoMapWork';
import { promptObjectModelAllowed } from '@/lib/segmentation/promptObjectModelChoice';
import type { Document } from '@/model/Document';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { ASK_OBJECT_SELECTOR_EDGE } from '@/ui/canvas/segmentation-lazy/askObjectSelector';
import { promptSegmentationClient } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';
import { nameForFinder } from '@/ui/canvas/segmentation-lazy/thingByFinder';

const COPY = {
  unread: 'The photo cannot be read right now. Run the command again in a moment.',
  noMap: 'This photo has no map yet. Run editor.select.photo-map first: it gives the parts their numbers.',
  newSize: 'The photo has another size than when its map was made. Run editor.select.photo-map again for new numbers.',
  nothing: 'Nothing is left of the photo with this sum. Leave out what takes too much away.',
} as const;

/** The longer side of the picture with the numbers on it. */
const SHOWN_EDGE = 1024;
/** Maps kept, the last ones used. Each is one byte for each pixel of a small picture. */
const KEPT = 6;

interface KeptMap { readonly width: number; readonly height: number; readonly map: PartMap }
const kept = new Map<string, KeptMap>();

type Reader = Pick<Compositor, 'captureCompositeSampleAsync' | 'captureCompositeReadbackWitness' | 'compositeReadbackWitnessMatches' | 'readCompositeRegionPixelsSrgbAsync'>;

/** The things the object finder sees, each as an outline on the map's picture. None where the finder is not on this device: nothing is downloaded for this. */
async function findThings(photo: Document, renderer: Reader, width: number, height: number, signal: AbortSignal): Promise<readonly Uint8Array[]> {
  const client = promptSegmentationClient();
  if (!promptObjectModelAllowed() || !await client.isCached()) return [];
  const sampleKey = nameForFinder(renderer as Compositor, photo), frame = await renderer.captureCompositeSampleAsync(photo, ASK_OBJECT_SELECTOR_EDGE, signal);
  if (!frame) return [];
  const read = await client.encode({ sampleKey, frame: { width: frame.width, height: frame.height, rgba: new Uint8Array(frame.data) }, transfer: true, mayDownload: false, signal });
  const found = read.ok ? await client.things({ sampleKey, words: [], signal }) : null;
  if (!found?.ok) return [];
  const { things, width: across, height: down } = found.value;
  return things.map(({ alpha }) => Uint8Array.from({ length: width * height }, (_, i) =>
    (alpha[Math.floor((Math.floor(i / width) + 0.5) * down / height) * across + Math.floor(((i % width) + 0.5) * across / width)]! >= 128 ? 1 : 0)));
}

function asJpeg(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): string {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  canvas.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0);
  return canvas.toDataURL('image/jpeg', 0.82);
}

async function sample(bare: Document, renderer: Pick<Reader, 'captureCompositeSampleAsync'>, edge: number, signal: AbortSignal): Promise<MapPicture | null> {
  const read = await renderer.captureCompositeSampleAsync(bare, edge, signal, undefined, true);
  return read && { width: read.width, height: read.height, data: new Uint8Array(read.data) };
}

/** Every number with its facts, and with `picture` the photo with the numbers on it. `renew` numbers the photo anew. */
export async function readPhotoMap(source: Document, renderer: Reader, { picture, renew }: { readonly picture: boolean; readonly renew: boolean }, signal: AbortSignal): Promise<{ readonly wrong: string } | { readonly map: object }> {
  const bare: Document = { ...source, selection: null }, small = await sample(bare, renderer, PART_MAP_EDGE, signal), shown = picture ? await sample(bare, renderer, SHOWN_EDGE, signal) : null;
  if (!small || (picture && !shown)) return { wrong: COPY.unread };
  const before = kept.get(source.id), known = !renew && before?.width === source.width && before.height === source.height ? before.map : null;
  const things = known ? [] : await findThings(bare, renderer, small.width, small.height, signal);
  const { lines, map, numbered } = await makePhotoMap({ picture: small, known, things, scale: source.width / small.width, shown }, signal);
  kept.delete(source.id); kept.set(source.id, { width: source.width, height: source.height, map });
  for (const id of kept.keys()) if (kept.size > KEPT) kept.delete(id);
  return { map: {
    width: source.width, height: source.height, numbers: map.parts + map.things.length, sameNumbersAsBefore: known !== null, parts: lines,
    ...(numbered && shown ? { picture: asJpeg(numbered, shown.width, shown.height) } : {}),
  } };
}

/** What a sum over the numbers selects; with `picture` also the photo with the rest dark, and the numbers. */
export async function selectPartsBySum(source: Document, renderer: Pick<Reader, 'captureCompositeSampleAsync' | 'readCompositeRegionPixelsSrgbAsync'>, sum: string, picture: boolean, signal: AbortSignal): Promise<{ readonly wrong: string } | { readonly selection: Selection; readonly note: string; readonly picture?: string }> {
  const known = kept.get(source.id);
  if (!known) return { wrong: COPY.noMap };
  if (known.width !== source.width || known.height !== source.height) return { wrong: COPY.newSize };
  const read = readPartExpression(sum, Math.min(MOST_PARTS, known.map.parts + known.map.things.length));
  if ('wrong' in read) return read;
  const bare: Document = { ...source, selection: null }, shown = picture ? await sample(bare, renderer, SHOWN_EDGE, signal) : null;
  const seen = await renderer.readCompositeRegionPixelsSrgbAsync(bare, { x: 0, y: 0, w: source.width, h: source.height }, signal);
  if (!seen || seen.width !== source.width || seen.height !== source.height) return { wrong: COPY.unread };
  const data = new Uint8Array(seen.data.buffer as ArrayBuffer, seen.data.byteOffset, seen.data.byteLength);
  const found = await selectByMap({ photo: { width: seen.width, height: seen.height, data: data.byteLength === data.buffer.byteLength ? data : data.slice() }, map: known.map, node: read.node, shown }, signal);
  if (!found) return { wrong: COPY.nothing };
  const { beside, box, share } = found;
  return {
    selection: createSelectionFromNormalizedMask(source.width, source.height, found.mask),
    note: `Selected ${share < 1 ? share.toFixed(2) : share.toFixed(1)}% of the photo, box ${box.join(',')}.${beside.length > 0 ? ` Beside it and not selected: ${beside.slice(0, 8).join(' ')}. If one of them is part of the same thing, name it too.` : ''}`,
    ...(found.picture && shown ? { picture: asJpeg(found.picture, shown.width, shown.height) } : {}),
  };
}
