import { useSyncExternalStore } from 'react';

let openCount = 0;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

const isOpen = () => openCount > 0;

/** Marks a `GeometryProgressDialog` as mounted so `AutomationIsolationGuard` steps aside without leaving a hidden live region. */
export function enterGeometryProgress(): () => void {
  openCount += 1;
  if (openCount === 1) for (const listener of [...listeners]) listener();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    openCount = Math.max(0, openCount - 1);
    if (openCount === 0) for (const listener of [...listeners]) listener();
  };
}

export function useGeometryProgressOpen(): boolean {
  return useSyncExternalStore(subscribe, isOpen, isOpen);
}
