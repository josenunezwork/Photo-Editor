import { TextureRefusedError } from '@/engine/gl/textureRefusedError';

const REFUSED = {
  edit: 'This device is out of graphics memory, so the change was not made. Close other photos, then try again.',
  other: 'This device is out of graphics memory, so that could not be done. Close other photos, then try again.',
  undo: 'This device is out of graphics memory, so the step could not be undone yet. It is still in History. Close other photos, then try again.',
  redo: 'This device is out of graphics memory, so the step could not be redone yet. It is still in History. Close other photos, then try again.',
} as const;

/** A Redo whose copy of the edit found no room when the edit was made: the photo stays as Undo left it. */
export class RedoCopyMissingError extends TextureRefusedError {}

const REDO_COPY_MISSING = 'This step cannot be redone: this device had no graphics memory to keep a copy for Redo. Your photo is unchanged.';

let lastId = 0;

const told = new WeakSet<TextureRefusedError>();

/** A drag or a frame may be refused again at once; one sentence stands for all of it. */
const ONE_REFUSAL_MS = 2_000;
let lastShownAt = -Infinity;

/** Whether a notice from {@link graphicsMemoryNotice} says something new, rather than the same refusal again. */
export function graphicsNoticeIsNew(id: number): boolean {
  if (id >= 0) return true;
  const now = performance.now();
  const isNew = now - lastShownAt > ONE_REFUSAL_MS;
  lastShownAt = now;
  return isNew;
}

/** Whether a notice was already made for this very refusal. */
export function graphicsRefusalWasTold(error: TextureRefusedError): boolean {
  return told.has(error);
}

/** The notice for an edit, Undo or Redo the graphics card had no room for; null when `error` is about something else. */
export function graphicsMemoryNotice(error: unknown, during: keyof typeof REFUSED): { id: number; message: string } | null {
  if (!(error instanceof TextureRefusedError)) return null;
  told.add(error);
  // Counted below zero, apart from the store's own numbers, so the canvas shows each one once.
  lastId -= 1;
  return { id: lastId, message: error instanceof RedoCopyMissingError ? REDO_COPY_MISSING : REFUSED[during] };
}

/** Moves History one step. False when the graphics card had no room for it, which the person has then read about. */
export function historyStepTaken(step: () => void): boolean {
  try {
    step();
    return true;
  } catch (error) {
    if (error instanceof TextureRefusedError) return false;
    throw error;
  }
}
