import { useSyncExternalStore } from 'react';

/**
 * Tiny boot-safe seam between the Filter menu / Search Commands and the lazy Background Blur
 * surface. Keeps start-up bytes negligible while Background Blur loads on first use.
 */
let openCount = 0;
let open = false;
let editActive = false;
let onCloseSync: (() => void) | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of [...listeners]) listener(); };
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function requestBackgroundBlur(): void {
  if (open) return;
  openCount += 1;
  open = true;
  notify();
}

export function closeBackgroundBlur(): void {
  editActive = false;
  if (!open) return;
  onCloseSync?.();
  open = false;
  notify();
}

export function registerBackgroundBlurCloseSync(handler: (() => void) | null): void {
  onCloseSync = handler;
}

export function setBackgroundBlurEditActive(active: boolean): void {
  editActive = active;
}

export const isBackgroundBlurEditActive = (): boolean => editActive;
export const useBackgroundBlurRequestCount = (): number => useSyncExternalStore(subscribe, () => openCount);
export const useBackgroundBlurOpen = (): boolean => useSyncExternalStore(subscribe, () => open);
