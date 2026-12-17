import { useSyncExternalStore } from 'react';
import type { CursorPosition } from '@/model/EditorValueTypes';

/**
 * The document pixel under the canvas pointer, or null when the pointer is off
 * the photo. It changes on every pointer move, so it lives outside the editor
 * store: a write there notifies every `useEditorStore` subscriber in the app
 * and runs every selector, which cost ~20 ms of main thread per second of
 * hover. Do not move it back into `EditorState`; read it with
 * `useCanvasPointer()` (one React update per animation frame at most) or
 * `canvasPointer()` (imperative, always current).
 */
let pointer: CursorPosition | null = null;
const listeners = new Set<() => void>();

export function canvasPointer(): CursorPosition | null {
  return pointer;
}

export function publishCanvasPointer(next: CursorPosition | null): void {
  if (pointer === next || (pointer && next && pointer.x === next.x && pointer.y === next.y)) return;
  pointer = next;
  for (const listener of [...listeners]) listener();
}

/** Synchronous: called on every change. UI readers use the frame-coalesced hook instead. */
export function subscribeCanvasPointer(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function subscribeOncePerFrame(listener: () => void): () => void {
  let frame: number | null = null;
  const unsubscribe = subscribeCanvasPointer(() => {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      listener();
    });
  });
  return () => {
    unsubscribe();
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
}

export function useCanvasPointer(): CursorPosition | null {
  return useSyncExternalStore(subscribeOncePerFrame, canvasPointer, canvasPointer);
}
