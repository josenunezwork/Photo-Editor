import { useSyncExternalStore } from 'react';

export interface HubOpenTransitionFrame {
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly revokeOnClear?: boolean;
}

const warmupCallbacks = new Set<() => void>();
const listeners = new Set<() => void>();
const pendingFullResolutionUpgrades = new Map<string, Promise<void>>();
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

/** Tracks an in-flight full-resolution layer swap so immediate exports wait for full pixels. */
export function registerPendingFullResolutionUpgrade(documentId: string, pending: Promise<void>): void {
  const tracked = pending.finally(() => {
    if (pendingFullResolutionUpgrades.get(documentId) === tracked) {
      pendingFullResolutionUpgrades.delete(documentId);
    }
  });
  pendingFullResolutionUpgrades.set(documentId, tracked);
}

export async function awaitPendingFullResolutionUpgrade(documentId: string): Promise<void> {
  const pending = pendingFullResolutionUpgrades.get(documentId);
  if (pending) {
    await pending;
  }
}
