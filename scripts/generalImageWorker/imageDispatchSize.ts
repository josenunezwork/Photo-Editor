import { AsyncLocalStorage } from 'node:async_hooks';

/** The pixel size of the image a provider adapter is about to upload (its canvas, after any crop or magnification). */
export interface ImageDispatchSize { readonly width: number; readonly height: number }

const context = new AsyncLocalStorage<(size: ImageDispatchSize) => void>();

/**
 * Runs one image-service dispatch with a listener for the sent image size. Display only: the size feeds the
 * worker's 'dispatched' stream line and never changes what is sent, held or recorded.
 */
export function withImageDispatchSize<T>(onSize: (size: ImageDispatchSize) => void, dispatch: () => Promise<T>): Promise<T> {
  return context.run(onSize, dispatch);
}

/** Called by an adapter just before it records its disclosure; a no-op outside withImageDispatchSize. */
export function reportImageDispatchSize(width: number, height: number): void {
  context.getStore()?.({ width, height });
}
