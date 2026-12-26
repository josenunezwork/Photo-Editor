import { bitsBeforeReduction } from '@/lib/image/depthNoteOnce';
import type { Document } from '@/model/Document';

export const LAYERS_LEFT_OUT_MESSAGE = 'Some of its layers, masks, effects or colors can’t be read, so it was left as it is. To edit it without them, open it in a tab.';
/** For a run, which has no dialog to choose Save Flattened in. */
export const TOO_LARGE_MESSAGE = 'This photo is too large to save with its layers on this device.';

/** A run leaves this photo as it is and goes on with the others. The message is the reason, in words for the person. */
export class PhotoLeftAloneError extends Error {
  override readonly name: string = 'PhotoLeftAloneError';
}

/** A photo's file holds something that could not be read, so a copy saved in its place would lose it. */
export class LayersLeftOutError extends PhotoLeftAloneError {
  override readonly name = 'LayersLeftOutError';

  constructor() {
    super(LAYERS_LEFT_OUT_MESSAGE);
  }
}

/** Why a run leaves out this one photo, or null for a failure that every other photo would meet too. A refused save carries the photo's own reason as its cause. */
export function reasonLeftAlone(error: unknown): string | null {
  const own = error instanceof Error && error.cause instanceof PhotoLeftAloneError ? error.cause : error;
  return own instanceof PhotoLeftAloneError ? own.message : null;
}

/** The photo last opened for a moment without all its layers. Only one is open like that at a time, and its id never comes back. */
export const openedWithoutLayers: { documentId: string | null } = { documentId: null };

/** In a tab the person sees what a file came without, and saving it is their choice. Work that opens a photo itself has to ask here. */
export function assertNoLayersLeftOut(documentId: string): void {
  if (documentId === openedWithoutLayers.documentId) throw new LayersLeftOutError();
}

/**
 * What something the reader could not take over costs the photo: a `part` of it is missing, a layer has another `look`, or
 * it looks the same and only `editing` it as before is no longer possible.
 */
export type ReadingLoss = 'part' | 'look' | 'editing';

/** What a photo lost on reading that nobody can see. */
export interface UnseenLoss {
  /** Bits per channel in the file, when they are more than the 8 a project keeps. */
  readonly bits: number | null;
  readonly editing: boolean;
  /** First-page / first-frame note for multi-page TIFFs or moving GIFs opened by a run. */
  readonly firstPictureNote?: string;
}

/** By document, for photos opened by a run: its save has to say it, because nobody saw the photo open. */
export const unseenLosses = new Map<string, UnseenLoss>();

/** By `tileDocumentId` of the copy that recorded steps saved: the same in words, for the run's results while this page is open. */
export const savedCopyNotes = new Map<string, string>();

const FIRST_PICTURE_NOTE_PATTERN = /Opened (?:page|frame) 1(?: of \d+)? of “[^”]+”\./u;

function extractFirstPictureNote(warning: string | null, extraNotes?: readonly string[]): string | undefined {
  for (const note of extraNotes ?? []) {
    const matched = FIRST_PICTURE_NOTE_PATTERN.exec(note);
    if (matched) return matched[0];
  }
  if (!warning) return undefined;
  return FIRST_PICTURE_NOTE_PATTERN.exec(warning)?.[0];
}

/** For a run that decodes a photo itself and shows its `warning` to nobody. */
export function rememberReducedBits({ bitDepth, id }: Document, warning: string | null, extraNotes?: readonly string[]): void {
  const bits = bitDepth === 16 ? bitDepth : bitsBeforeReduction(warning);
  const firstPictureNote = extractFirstPictureNote(warning, extraNotes);
  if (bits !== null || firstPictureNote !== undefined) {
    unseenLosses.set(id, { bits, editing: false, ...(firstPictureNote ? { firstPictureNote } : {}) });
  }
}
