import { AsyncLocalStorage } from 'node:async_hooks';

export interface ImageDispatchSize { readonly width: number; readonly height: number }

export interface ImageDispatchListeners {
  readonly onSize: (size: ImageDispatchSize) => void;
  readonly onUploadStarting: () => void;
}

const context = new AsyncLocalStorage<ImageDispatchListeners>();

export function withImageDispatchSize<T>(listeners: ImageDispatchListeners, dispatch: () => Promise<T>): Promise<T> {
  return context.run(listeners, dispatch);
}

export function reportImageDispatchSize(width: number, height: number): void {
  context.getStore()?.onSize({ width, height });
}

export function reportImageUploadStarting(): void {
  context.getStore()?.onUploadStarting();
}
