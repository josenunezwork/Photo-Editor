import { useSyncExternalStore } from 'react';

export interface HubOpenTransitionFrame {
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly revokeOnClear?: boolean;
  /** Where the picture stands until `documentId` is the open document; from then on it follows the live view. */
  readonly viewport?: Readonly<{ panX: number; panY: number; zoom: number }>;
  readonly documentId?: string;
  /** Two Up shows the arriving photo in its own half already: nothing covers the canvas, which waits unseen until it has drawn. */
  readonly beside?: boolean;
}

const warmupCallbacks = new Set<() => void>();
const listeners = new Set<() => void>();
let currentFrame: HubOpenTransitionFrame | null = null;

function revokeFrameUrl(frame: HubOpenTransitionFrame | null): void {
  if (frame?.revokeOnClear && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(frame.src);
  }
}

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

/** Registers lazy editor surfaces that should preload on pointer-down or hover in the hub. */
export function registerEditorEntryWarmup(callback: () => void): () => void {
  warmupCallbacks.add(callback);
  return () => {
    warmupCallbacks.delete(callback);
  };
}

/** Starts loading editor chrome and stage overlays before navigation commits. */
export function warmEditorEntry(): void {
  for (const callback of warmupCallbacks) callback();
}

export function getHubOpenTransitionFrame(): HubOpenTransitionFrame | null {
  return currentFrame;
}

/** Holds the hub thumbnail on the editor stage until the WebGL compositor draws the opened document. */
export function setHubOpenTransitionFrame(next: HubOpenTransitionFrame | null): void {
  if (currentFrame === next) return;
  if (currentFrame && currentFrame.src !== next?.src) {
    revokeFrameUrl(currentFrame);
  }
  currentFrame = next;
  notifyListeners();
}

export function clearHubOpenTransitionFrame(): void {
  if (!currentFrame) return;
  const previous = currentFrame;
  currentFrame = null;
  revokeFrameUrl(previous);
  notifyListeners();
}

function subscribeHubOpenTransitionFrame(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHubOpenTransitionFrame(): HubOpenTransitionFrame | null {
  return useSyncExternalStore(
    subscribeHubOpenTransitionFrame,
    getHubOpenTransitionFrame,
    getHubOpenTransitionFrame,
  );
}

export { registerPendingFullResolutionUpgrade, awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
