import { graphicsMemoryJustRefused, TextureRefusedError } from '@/engine/gl/textureRefusedError';

import { useDocumentTabsStore } from './documentTabsStore';

const LEAD = 'This device is out of graphics memory, so ';

const STILL_IN_HISTORY = 'It is still in History';

const REFUSED = {
  edit: 'the change was not made',
  other: 'that could not be done',
  undo: `the step could not be undone yet. ${STILL_IN_HISTORY}`,
  redo: `the step could not be redone yet. ${STILL_IN_HISTORY}`,
} as const;

type RefusedStep = keyof typeof REFUSED;

/** A Redo whose copy of the edit found no room when the edit was made: the photo stays as Undo left it. */
export class RedoCopyMissingError extends TextureRefusedError {}

const REDO_COPY_MISSING = 'This step cannot be redone: this device had no graphics memory to keep a copy for Redo. Your photo is unchanged.';

/** What makes room on the graphics card: other photos hold it only when there are any. */
export function graphicsMemoryAdvice(then: string): string {
  const others = useDocumentTabsStore.getState().tabs.length > 1;
  return `Close other ${others ? 'photos' : 'apps or browser tabs'}, then ${then}.`;
}

export function graphicsMemorySentence(during: RefusedStep): string {
  return `${LEAD}${REFUSED[during]}. ${graphicsMemoryAdvice('try again')}`;
}

/** Whether `message` says that the graphics card is full; all such notices share one card. */
export function isGraphicsMemorySentence(message: string): boolean {
  return message.startsWith(LEAD) || message === REDO_COPY_MISSING;
}

/** `reason`, for a failed read or edit of pixels, or the plain sentence about graphics memory when that was why. */
export function pixelFailureReason(reason: string, during: RefusedStep = 'edit'): string {
  return graphicsMemoryJustRefused() ? graphicsMemorySentence(during) : reason;
}

let lastId = 0;

const told = new WeakSet<TextureRefusedError>();

/** A drag or a frame may be refused again at once; one sentence stands for all of it. */
const ONE_REFUSAL_MS = 2_000;
let lastShown = { about: '', at: -Infinity };

/** Whether a sentence about graphics memory says something new, rather than the same refusal again. */
export function graphicsRefusalIsNew(message: string): boolean {
  // An edit and its read are one refusal in two wordings; an Undo or Redo is always its own.
  const about = message === REDO_COPY_MISSING || message.includes(STILL_IN_HISTORY) ? message : 'edit';
  const now = performance.now();
  const isNew = about !== lastShown.about || now - lastShown.at > ONE_REFUSAL_MS;
  lastShown = { about, at: now };
  return isNew;
}

/** Whether a notice was already made for this very refusal. */
export function graphicsRefusalWasTold(error: TextureRefusedError): boolean {
  return told.has(error);
}

/** The notice for an edit, Undo or Redo the graphics card had no room for; null when `error` is about something else. */
export function graphicsMemoryNotice(error: unknown, during: RefusedStep): { id: number; message: string } | null {
  if (!(error instanceof TextureRefusedError)) return null;
  told.add(error);
  // Counted below zero, apart from the store's own numbers, so the canvas shows each one once.
  lastId -= 1;
  return { id: lastId, message: error instanceof RedoCopyMissingError ? REDO_COPY_MISSING : graphicsMemorySentence(during) };
}
