import { useSyncExternalStore } from 'react';

let seat: HTMLElement | null = null;
let shown = false;
let watcher: ResizeObserver | null = null;
const listeners = new Set<() => void>();

function measure() {
  // No box means the rail gave its place to the compact row of sections.
  const next = seat !== null && seat.getClientRects().length > 0;
  if (next === shown) return;
  shown = next;
  for (const listener of listeners) listener();
}

/** Ref for the place the Hub's side rail keeps for the Activity button. */
export function hubActivitySeatRef(node: HTMLElement | null): void {
  watcher?.disconnect();
  watcher = null;
  seat = node;
  if (node && typeof ResizeObserver === 'function') {
    watcher = new ResizeObserver(measure);
    watcher.observe(node);
  }
  measure();
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const visibleSeat = () => shown ? seat : null;

/** Where the Activity button docks, so it covers no photo; null while the rail is not on screen. */
export function useHubActivitySeat(): HTMLElement | null {
  return useSyncExternalStore(subscribe, visibleSeat, visibleSeat);
}
