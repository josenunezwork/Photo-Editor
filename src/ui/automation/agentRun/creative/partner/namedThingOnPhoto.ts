import type { DesktopSegmentRequest } from '@/lib/platform/host/desktopBridgeContract';
import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { findNamedThing, type LookForWords, type NamedPlace, type NamedThing } from '@/lib/segmentation/findNamedThing';
import { hasFinderByName } from '@/lib/segmentation/finderByName';
import { deepestPoint } from '@/lib/segmentation/sam2EdgeRefine';
import type { Document } from '@/model/Document';
import type { ReadPhoto } from './armClickOnPhoto';
import { readAskAreaPhoto } from './area/askAreaPhotoRead';
import { noteAskAreaThingSize, type AskAreaThing } from './area/askAreaThings';

/** Longest side of the photo the thing is looked for in; its edge is then fitted to the photo's own size. */
const LOOK_EDGE = 1280;
/** A thing larger than this share of the photo is the photo. */
const MOST_OF_IT = .8;
/** The first word waits for the model to start. Past this the person is asked, as without a finder. */
const LONGEST_MS = 90_000;

/** Whether this app may have a finder by name at all: only the Mac app does, and only where its model is set up. */
export const mayFindByName = (host: PlatformHost = getPlatformHost()): boolean => host.models !== null;

/** What was found on the photo, as Ask draws and numbers things. `all` is every one of them in one outline. */
export interface FoundOnPhoto {
  readonly found: NamedThing['found'];
  readonly things: readonly AskAreaThing[];
  readonly all: AskAreaThing | null;
  readonly width: number;
  readonly height: number;
}

/** The Mac app's text finder for one photo. Null from it, or from the app, means there is no finder here. */
function finderOf(models: NonNullable<PlatformHost['models']>, photo: Pick<DesktopSegmentRequest, 'width' | 'height' | 'rgba'>): LookForWords {
  return async text => {
    const reply = await models.segment({ model: 'sam31', ...photo, text }).catch(() => null);
    return reply?.ok && reply.value.named && reply.value.width === photo.width && reply.value.height === photo.height ? { outlines: reply.value.named, all: reply.value.alpha } : null;
  };
}

/** The photo as it is open now, through Ask's own reader, which does not hold the window. */
export const readOpenPhoto = ({ id, revision }: Document): ReadPhoto => async (edge, signal) => {
  const read = await readAskAreaPhoto({ documentId: id, revision }, edge, () => null, true);
  return read && !signal.aborted ? { width: read.width, height: read.height, data: new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength) } : null;
};

function thingOf({ alpha, box, area }: NamedPlace, name: string, at: number, width: number, height: number): AskAreaThing {
  const { left, top, right, bottom } = box, frame = { x: Math.round(left * width), y: Math.round(top * height), width: Math.round((right - left) * width), height: Math.round((bottom - top) * height) };
  const deep = deepestPoint(alpha, width, frame)?.point;
  const thing: AskAreaThing = {
    id: `named-${String(at)}`, name, area, alpha, person: false, x: deep ? deep.x / width : (left + right) / 2, y: deep ? deep.y / height : (top + bottom) / 2,
    box: { left, top, width: right - left, height: bottom - top }, picture: { size: 0, rgba: new Uint8ClampedArray(0) },
  };
  noteAskAreaThingSize(thing, width, height);
  return thing;
}

/** The last search nobody has shown yet: Ask looks before it drafts, and its question then shows the same finds. */
let lastFound: { readonly key: string; readonly found: FoundOnPhoto } | null = null;
const keyOf = ({ id, revision }: Document, name: string): string => JSON.stringify([id, revision, name]);

/** Whether the thing stands somewhere in the photo. False where it is not there, or is nearly all of it ("the hall"): the wish is then for the whole photo. */
export async function standsInPhoto(document: Document, name: string, signal: AbortSignal): Promise<boolean> {
  const found = await findOnPhoto(document, name, false, signal, () => undefined);
  if (!found || found.found === 'none' || found.things.some(({ area }) => area > MOST_OF_IT)) return false;
  lastFound = { key: keyOf(document, name), found };
  return true;
}

/** Looks for `name` ("the spoon", "the bottle on the left") in the open photo, on this device. Null where this app has no finder by name, or it gave no answer in time. */
export async function findOnPhoto(document: Document, name: string, takesOut: boolean, signal: AbortSignal, onLooking: () => void, host: PlatformHost = getPlatformHost()): Promise<FoundOnPhoto | null> {
  const { models } = host;
  if (!models) return null;
  if (!await hasFinderByName(host) || signal.aborted) return null;
  const known = !takesOut && lastFound?.key === keyOf(document, name) ? lastFound.found : null;
  lastFound = null;
  if (known) return known;
  onLooking();
  const photo = await readOpenPhoto(document)(LOOK_EDGE, signal);
  if (!photo) return null;
  const { width, height, data: rgba } = photo;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>(resolve => { timer = setTimeout(() => { resolve(null); }, LONGEST_MS); });
  try {
    const named = await Promise.race([findNamedThing(name, finderOf(models, { width, height, rgba }), { width, height, takesOut, signal }), late]);
    if (!named || signal.aborted) return null;
    const things = named.places.map((place, at) => thingOf(place, name, at, width, height));
    if (things.length < 2) return { found: named.found, things, all: things[0] ?? null, width, height };
    const every = new Uint8Array(width * height);
    for (const { alpha } of things) for (let i = 0; i < every.length; i += 1) if (alpha[i]! > 127) every[i] = 255;
    const all: AskAreaThing = { ...things[0]!, id: 'named-all', alpha: every };
    noteAskAreaThingSize(all, width, height);
    return { found: named.found, things, all, width, height };
  } finally {
    clearTimeout(timer);
  }
}

/** The found thing as large as the photo, soft at its edge and fitted to the photo's own pixels. */
export async function markOfFound(document: Document, { alpha }: AskAreaThing, { width, height }: Pick<FoundOnPhoto, 'width' | 'height'>, signal: AbortSignal): Promise<Float32Array | null> {
  const { markFromOutline } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector'), photo = { documentId: document.id, revision: document.revision };
  const readAt = (edge: number) => readAskAreaPhoto(photo, edge, () => null, true);
  return signal.aborted ? null : markFromOutline({ docWidth: document.width, docHeight: document.height, read: () => readAt(Math.max(document.width, document.height)), readAt }, { alpha, width, height }, signal);
}
