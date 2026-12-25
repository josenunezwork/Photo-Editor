import { useSyncExternalStore } from 'react';

/** Whether a cut-out is open for mending. The canvas says so; the bars on the photo step aside, since their steps would act on the photo under it. */
let open = false;
const listeners = new Set<() => void>();

export function publishCutoutMending(next: boolean): void {
  if (open === next) return;
  open = next;
  for (const listener of [...listeners]) listener();
}

export function useCutoutMending(): boolean {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => open);
}
