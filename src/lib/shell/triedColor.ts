import { useSyncExternalStore } from 'react';

import type { ToolbarColorTarget } from '@/lib/shell/toolbarColors';

/**
 * The color a person rests on without taking it. It lives here and never in the editor store: whatever shows it goes
 * back to the real color by itself, and Recent, History and the paint colors never hear of it.
 */
interface TriedColor { readonly target: ToolbarColorTarget; readonly color: string }

let tried: TriedColor | null = null;
const listeners = new Set<() => void>();

export function tryColor(target: ToolbarColorTarget, color: string): void {
  if (tried?.target === target && tried.color === color) return;
  tried = { target, color };
  listeners.forEach((listener) => listener());
}

export function clearTriedColor(): void {
  if (!tried) return;
  tried = null;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The color being tried on this target, or null when it shows its own. */
export function useTriedColor(target: ToolbarColorTarget): string | null {
  return useSyncExternalStore(subscribe, () => (tried?.target === target ? tried.color : null), () => null);
}
