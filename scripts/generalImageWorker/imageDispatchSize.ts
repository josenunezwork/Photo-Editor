import { AsyncLocalStorage } from 'node:async_hooks';

/** The pixel size of the image a provider adapter is about to upload (its canvas, after any crop or magnification). */
export interface ImageDispatchSize { readonly width: number; readonly height: number }

/** Display-only listeners for one image-service dispatch. */
export interface ImageDispatchListeners {
  readonly onSize: (size: ImageDispatchSize) => void;
  readonly onUploadStarting: () => void;
}

const context = new AsyncLocalStorage<ImageDispatchListeners>();

/**
 * Runs one image-service dispatch with listeners for the sent image size and the start of the upload. Display only:
 * they feed the worker's 'dispatched' stream line and never change what is sent, held or recorded.
 */
export function withImageDispatchSize<T>(listeners: ImageDispatchListeners, dispatch: () => Promise<T>): Promise<T> {
  return context.run(listeners, dispatch);
}

/** Called by an adapter just before it records its disclosure; a no-op outside withImageDispatchSize. */
export function reportImageDispatchSize(width: number, height: number): void {
  context.getStore()?.onSize({ width, height });
}

/** Called by an adapter after its last not-sent check, right before the provider fetch; a no-op outside withImageDispatchSize. */
export function reportImageUploadStarting(): void {
  context.getStore()?.onUploadStarting();
}
