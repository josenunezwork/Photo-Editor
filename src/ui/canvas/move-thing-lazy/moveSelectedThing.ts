import { enlargeMask } from '@/lib/selection/areaMaskFeather';
import type { Document } from '@/model/Document';

import { liftThing, openPhotoHere, THING_REFUSAL_COPY } from './liftThing';

const COPY = {
  hardPlace: 'Look at the place it left: it may need a touch-up.',
  nothingSelected: 'Select the thing first: editor.select.subject with a box close around it, or editor.select.parts. Its shadow comes along by itself.',
  nowhere: 'Say how far: right, down, or both, in pixels of the photo.',
} as const;

/** Move a Thing for a program: what is selected goes `by` so far, with its shadow, and the place it leaves is filled. One step of Undo. */
export async function moveSelectedThing({ selection }: Document, by: { readonly x: number; readonly y: number }, signal: AbortSignal): Promise<{ readonly note?: string } | { readonly wrong: string }> {
  if (!selection?.bounds) return { wrong: COPY.nothingSelected };
  if (by.x === 0 && by.y === 0) return { wrong: COPY.nowhere };
  const here = await openPhotoHere(signal);
  if ('refused' in here) return { wrong: THING_REFUSAL_COPY[here.refused] };
  const { document: { height, width }, photo } = here, drawn = enlargeMask(selection.data, width, height, photo.width, photo.height);
  const lifted = await liftThing(here, await photo.settle(drawn.slice(), drawn), false, signal, by);
  if ('refused' in lifted) return { wrong: THING_REFUSAL_COPY[lifted.refused] };
  return lifted.hardPlace ? { note: COPY.hardPlace } : {};
}
