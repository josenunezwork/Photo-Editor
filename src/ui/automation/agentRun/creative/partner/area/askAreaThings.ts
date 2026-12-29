import { useSyncExternalStore } from 'react';
import type { PromptThing } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';
import { noteAskAreaModelObject } from './askAreaBrushObject';
import { ASK_AREA_LIVE_COPY } from './askAreaLiveCopy';
import type { AskLiveClickCombine } from './askAreaPointer';
import type { PickObjectAtPointOptions } from './askAreaSegmentation';
import type { AskAreaWashMask } from './askAreaState';

/** One of the photo's things, found on this device without a click. Places are shares of the photo, 0 to 1. */
export interface AskAreaThing extends PromptThing {
  readonly id: string;
  /** What a screen reader says for the little picture: "Person or pet on the left". */
  readonly name: string;
  /** The share of the photo it covers. */
  readonly area: number;
}

/** The things of one photo at one revision, the likeliest first; their outlines are `width` x `height`. */
export interface AskAreaPhotoThings {
  readonly documentId: string;
  readonly revision: number;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly width: number;
  readonly height: number;
  readonly list: readonly AskAreaThing[];
}

/** As many places as the finder's look gives things (photoThings.ts), so the row's height never depends on the photo. */
export const ASK_AREA_THINGS_MOST = 8;

type ThingMarker = (thing: AskAreaThing, combine: AskLiveClickCombine) => void;

let current: AskAreaPhotoThings | null = null;
let expected: string | null = null;
let lit: AskAreaThing | null = null;
let marker: ThingMarker | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const emit = () => { for (const listener of [...listeners]) listener(); };

export function setAskAreaThings(next: AskAreaPhotoThings): void {
  if (current === next) return;
  current = next;
  expected = null;
  if (lit && !next.list.includes(lit)) lit = null;
  emit();
}

/**
 * The photo (its document id) a look is coming for, or null when none will. The row keeps its place from then on, so
 * the list above it does not move a second later under a pointer that is about to click there.
 */
export function expectAskAreaThings(documentId: string | null): void {
  if (expected === documentId) return;
  expected = documentId;
  emit();
}

export function useAskAreaThingsExpected(photo: Photo | null): boolean {
  return useSyncExternalStore(subscribe, () => expected, () => null) === photo?.id;
}

export function getAskAreaThings(): AskAreaPhotoThings | null { return current; }

type Photo = Readonly<{ id: string; revision: number; width: number; height: number }>;
const belongs = (things: AskAreaPhotoThings | null, photo: Photo | null) =>
  things !== null && photo !== null && things.documentId === photo.id && things.docWidth === photo.width && things.docHeight === photo.height;

/**
 * After an edit the things found before it stay until the next look. `lineUp` is false where the photo has another size
 * since then (a crop): their pictures still show, but their places are not those of the photo.
 */
export function useAskAreaThings(photo: Photo | null): Readonly<{ things: AskAreaPhotoThings | null; lineUp: boolean }> {
  const things = useSyncExternalStore(subscribe, getAskAreaThings, () => null);
  return { things: things?.documentId === photo?.id ? things : null, lineUp: belongs(things, photo) };
}

/** The thing whose little picture or whose place on the photo the pointer or focus is on: its outline shows on the photo. */
export function setAskAreaLitThing(thing: AskAreaThing | null): void {
  if (lit === thing) return;
  lit = thing;
  emit();
}

export function useAskAreaLitThing(): AskAreaThing | null {
  return useSyncExternalStore(subscribe, () => lit, () => null);
}

const outlines = new WeakMap<AskAreaThing, AskAreaWashMask>();
/** A thing found by its name is in no list: its outline comes with the size it was drawn at. */
export function noteAskAreaThingSize(thing: AskAreaThing, width: number, height: number): void {
  outlines.set(thing, { data: Float32Array.from(thing.alpha, value => value / 255), width, height });
}
/** The thing's outline as the photo's edges are drawn from (made once, when it is first lit). */
export function askAreaThingWash(thing: AskAreaThing): AskAreaWashMask {
  let wash = outlines.get(thing);
  if (!wash) {
    const { width, height } = current?.list.includes(thing) ? current : { width: thing.alpha.length, height: 1 };
    outlines.set(thing, wash = { data: Float32Array.from(thing.alpha, value => value / 255), width, height });
  }
  return wash;
}

const holds = (things: AskAreaPhotoThings, thing: AskAreaThing, x: number, y: number) =>
  thing.alpha[Math.min(things.height - 1, Math.floor(y * things.height)) * things.width + Math.min(things.width - 1, Math.floor(x * things.width))]! > 0;

/** The found thing at a document point of exactly this revision, the smallest when one stands on another. */
export function askAreaThingAt(photo: Photo, x: number, y: number): AskAreaThing | null {
  if (!current || !belongs(current, photo) || current.revision !== photo.revision || x < 0 || y < 0 || x >= photo.width || y >= photo.height) return null;
  let best = null as AskAreaThing | null;
  for (const thing of current.list) {
    if ((!best || thing.area < best.area) && holds(current, thing, x / photo.width, y / photo.height)) best = thing;
  }
  return best;
}

/** What a click on a thing that is marked already marks at a document point: the part of it there, or null where the finder has to be asked. */
export function askAreaPartAt(things: AskAreaPhotoThings, { parts = [], ...whole }: AskAreaThing, x: number, y: number): AskAreaThing | null {
  let best = null as AskAreaThing | null;
  for (const alpha of parts) {
    const part = { ...whole, alpha, area: shareOf(alpha) };
    if ((!best || part.area < best.area) && holds(things, part, x / things.docWidth, y / things.docHeight)) best = part;
  }
  return best;
}

/** The share of the photo an outline covers. */
function shareOf(alpha: Uint8Array): number {
  let cells = 0;
  for (let i = 0; i < alpha.length; i += 1) if (alpha[i]) cells += 1;
  return cells / alpha.length;
}

/** Sample points across one thing's box, each way. */
const SAMPLES = 24;
/** This much of a thing is marked when it counts as marked, and this much of the mark must be the marked things. */
const MOSTLY = 0.8, EXPLAINED = 0.6;

/** The things a mark (document-sized, 0..1) is made of; none when most of the mark is something else. */
export function askAreaThingsInMark(things: AskAreaPhotoThings, mask: Float32Array): ReadonlySet<AskAreaThing> {
  const { docWidth, docHeight, list } = things;
  const found = new Set<AskAreaThing>();
  if (mask.length !== docWidth * docHeight) return found;
  const step = Math.max(1, Math.floor(Math.sqrt(mask.length / 250_000)));
  let marked = 0, seen = 0;
  for (let y = 0; y < docHeight; y += step) for (let x = 0; x < docWidth; x += step) { seen += 1; if (mask[y * docWidth + x]! >= 0.5) marked += 1; }
  if (marked === 0) return found;
  let explained = 0;
  for (const thing of [...list].sort((a, b) => b.area - a.area)) {
    let inside = 0, both = 0, taken = 0;
    for (let row = 0; row < SAMPLES; row += 1) for (let column = 0; column < SAMPLES; column += 1) {
      const x = thing.box.left + ((column + 0.5) / SAMPLES) * thing.box.width, y = thing.box.top + ((row + 0.5) / SAMPLES) * thing.box.height;
      if (!holds(things, thing, x, y)) continue;
      inside += 1;
      if (mask[Math.min(docHeight - 1, Math.floor(y * docHeight)) * docWidth + Math.min(docWidth - 1, Math.floor(x * docWidth))]! >= 0.5) both += 1;
      if ([...found].some(other => holds(things, other, x, y))) taken += 1;
    }
    if (inside === 0 || both < inside * MOSTLY || taken > inside / 2) continue;
    found.add(thing);
    explained += thing.area;
  }
  return explained >= (marked / seen) * EXPLAINED ? found : new Set();
}

const PLACES = ASK_AREA_LIVE_COPY.thingPlaces;
/** Names by what the finder knows (a person or a pet, or a thing) and where it stands; a second one there is counted. */
export function nameAskAreaThings(found: readonly PromptThing[]): AskAreaThing[] {
  const used = new Map<string, number>();
  const third = (at: number) => (at < 0.36 ? 0 : at > 0.64 ? 2 : 1);
  return found.map((thing, index) => {
    const { box } = thing;
    const place = PLACES[third(box.top + box.height / 2) * 3 + third(box.left + box.width / 2)]!;
    const name = `${thing.person ? ASK_AREA_LIVE_COPY.thingPerson : ASK_AREA_LIVE_COPY.thingOther} ${place}`;
    const count = (used.get(name) ?? 0) + 1;
    used.set(name, count);
    return { ...thing, id: String(index), name: count > 1 ? `${name}, ${String(count)}` : name, area: shareOf(thing.alpha) };
  });
}

/**
 * The thing's outline as the mark a click on it would land; for taking it away, the outline a little wider, so no line
 * of it stays, but never into another thing that is marked (`keep`).
 */
export async function askAreaThingMask(things: AskAreaPhotoThings, thing: AskAreaThing, options: PickObjectAtPointOptions, keep: ReadonlySet<AskAreaThing> | null): Promise<Float32Array | null> {
  const { width, height } = things;
  const { sample, sampleAt } = options;
  const { markFromOutline } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
  if (options.signal.aborted) return null;
  const alpha = keep ? widened(thing, width, height) : thing.alpha;
  if (keep) for (const other of keep) if (other !== thing) for (let i = 0; i < alpha.length; i += 1) if (other.alpha[i]) alpha[i] = 0;
  const mask = await markFromOutline({ docWidth: options.docWidth, docHeight: options.docHeight, read: sample, ...(sampleAt ? { readAt: sampleAt } : {}) }, { alpha, width, height }, options.signal);
  return keep || !mask ? mask : noteAskAreaModelObject(mask);
}

/** The outline read up close may have moved outwards by about this share of the thing's longer side. */
const WIDER = 0.03;
function widened(thing: AskAreaThing, width: number, height: number): Uint8Array {
  const reach = Math.max(4, Math.round(WIDER * Math.max(thing.box.width * width, thing.box.height * height)));
  let from = thing.alpha;
  // Two passes of a square reach: along the rows, then down the columns.
  for (const [step, line, count, lines] of [[1, width, width, height], [width, 1, height, width]] as const) {
    const to = new Uint8Array(from.length);
    for (let l = 0; l < lines; l += 1) {
      for (let last = -Infinity, i = 0; i < count + reach; i += 1) {
        if (i < count && from[l * line + i * step]) last = i;
        const at = i - reach;
        if (at >= 0 && last >= at - reach) to[l * line + at * step] = 255;
      }
    }
    from = to;
  }
  return from;
}

/** The photo's overlay says how to mark a found thing; without it (Ask closed) a tap does nothing. Returns the undo. */
export function provideAskAreaThingMarker(next: ThingMarker): () => void {
  marker = next;
  return () => { if (marker === next) marker = null; };
}

export function markAskAreaThing(thing: AskAreaThing, combine: AskLiveClickCombine): void { marker?.(thing, combine); }
