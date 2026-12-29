import { readLinkedFile } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { outlineOfMask } from '@/lib/segmentation/photoThings';
import type { ThingPrint } from '@/lib/segmentation/sameThing';
import type { AllPhotosRequest } from '@/state/giveEditStore';
import { promptSegmentationClient } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';
import type { PromptPoint, SameThingFound } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';
import { oneAtATime, reasonOfPhoto } from '@/ui/projects/give-edit-lazy/giveEdit';
import { GIVE_EDIT_COPY } from '@/ui/projects/give-edit-lazy/giveEditCopy';
import { createOffscreenPhotos, opensOffscreen, type OffscreenPhotos } from '@/ui/projects/give-edit-lazy/offscreenGiveEdit';
import { ALL_PHOTOS_COPY as COPY } from './allPhotosCopy';
import { photoStamp } from './allPhotosEdit';

/** The finder reads a photo at most this long, as it read the marked one. */
const LOOK_EDGE = 1024;
/** The search begins again once the person has done nothing for this long. */
const REST_MS = 700;

/** What a photo showed. `size` is the photo's, in the proportions the outline was found in; `was` is its {@link photoStamp} then. */
export type PhotoAnswer =
  | { readonly thing: SameThingFound; readonly size: { readonly width: number; readonly height: number }; readonly was: string }
  | { readonly thing: null; readonly note?: string };

/** Looks for one marked thing in other photos of its project, one photo after another. Nothing leaves this device. */
export interface AllPhotosSearch {
  /** With `at` (in shares of the photo) somebody pointed the thing out there. */
  look(ref: LibraryDocumentRef, at?: PromptPoint): Promise<PhotoAnswer>;
  dispose(): void;
}

export function searchAllPhotos({ frame, mark }: Pick<AllPhotosRequest, 'frame' | 'mark'>): AllPhotosSearch {
  const stop = new AbortController(), { signal } = stop;
  const client = promptSegmentationClient(), turn = oneAtATime();
  let canvas: Promise<OffscreenPhotos> | null = null, print: Promise<ThingPrint> | null = null;
  const remember = async (): Promise<ThingPrint> => {
    const made = await client.print({ frame, outline: outlineOfMask(mark.mask, mark.width, mark.height), signal });
    if (!made.ok || !made.value) throw new Error(COPY.noFinder);
    return made.value;
  };
  const look = async (ref: LibraryDocumentRef, at?: PromptPoint): Promise<PhotoAnswer> => {
    signal.throwIfAborted();
    const { source } = ref;
    const linked = source.kind === 'handle' || source.kind === 'folder' ? await readLinkedFile(source, { mustBe: ref, prompt: true, stillWanted: () => !signal.aborted }) : null;
    if (linked && !linked.ok) return { thing: null, note: linked.reason === 'replaced' ? linked.error.message : GIVE_EDIT_COPY.unreadable };
    const file = linked?.ok ? linked.file : null;
    if (!opensOffscreen(file)) return { thing: null, note: COPY.notSearched };
    const marked = await (print ??= remember().catch((error: unknown) => { print = null; throw error; }));
    const photos = await (canvas ??= createOffscreenPhotos().catch((error: unknown) => { canvas = null; throw error; }));
    signal.throwIfAborted();
    const photo = await photos.open(ref, file).catch((error: unknown) => {
      const note = reasonOfPhoto(error);
      if (note === null) throw error;
      return note;
    });
    if (typeof photo === 'string') return { thing: null, note: photo };
    const { document, renderer } = photo;
    let small;
    try { small = await renderer.captureCompositeSampleAsync({ ...document, selection: null }, LOOK_EDGE, signal); } finally { photo.release(); }
    signal.throwIfAborted();
    if (!small) throw new Error(GIVE_EDIT_COPY.unreadable);
    const { data, height, width } = small;
    const answer = await client.sameThing({ frame: { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, print: marked, ...(at ? { at } : {}), signal });
    if (!answer.ok) throw new Error(COPY.noFinder);
    if (answer.value) return { thing: answer.value, size: { width: document.width, height: document.height }, was: photoStamp({ ref, file }, document) };
    return { thing: null, ...(at ? { note: COPY.nothingThere } : {}) };
  };
  return {
    look: (ref, at) => turn(() => look(ref, at)),
    dispose: () => {
      stop.abort();
      void turn(async () => { (await canvas)?.dispose(); }).catch(() => undefined);
    },
  };
}

/** Tells when the person has let go of everything for a moment, so that the search never works beside a hand at work. */
export function watchForRest() {
  let last = -Infinity, isHeld = false;
  const down = () => { isHeld = true; }, moved = () => { last = performance.now(); };
  const up = () => { isHeld = false; moved(); };
  // Every control that loses the focus says blur too; only the window's own means that the button's release is not heard here.
  const away = (event: Event) => { if (event.target === window) up(); };
  const events = [['pointerdown', down], ['pointerup', up], ['pointercancel', up], ['blur', away], ['wheel', moved], ['keydown', moved]] as const;
  for (const [name, heard] of events) window.addEventListener(name, heard, { capture: true, passive: true });
  return {
    rest: async (signal: AbortSignal): Promise<void> => {
      while (!signal.aborted && (isHeld || performance.now() - last < REST_MS)) await new Promise((resolve) => { setTimeout(resolve, 100); });
    },
    stop: () => { for (const [name, heard] of events) window.removeEventListener(name, heard, true); },
  };
}
