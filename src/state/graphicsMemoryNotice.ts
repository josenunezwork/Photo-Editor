import { TextureRefusedError } from '@/engine/gl/textureRefusedError';

const REFUSED = {
  edit: 'This device is out of graphics memory, so the change was not made. Close other documents, then try again.',
  undo: 'This device is out of graphics memory, so the step could not be undone yet. It is still in History. Close other documents, then try again.',
  redo: 'This device is out of graphics memory, so the step could not be redone yet. It is still in History. Close other documents, then try again.',
} as const;

let lastId = 0;

/** The notice for an edit, Undo or Redo the graphics card had no room for; null when `error` is about something else. */
export function graphicsMemoryNotice(error: unknown, during: keyof typeof REFUSED): { id: number; message: string } | null {
  if (!(error instanceof TextureRefusedError)) return null;
  // Counted below zero, apart from the store's own numbers, so the canvas shows each one once.
  lastId -= 1;
  return { id: lastId, message: REFUSED[during] };
}
