import { useSyncExternalStore } from 'react';

/** The Safety Copies window opens from the Projects page, its Storage panel and Settings. It is shown on the Projects page. */
export type SafetyCopiesView = 'folder' | 'bring-back';
let open: SafetyCopiesView | null = null;
let initialBringBackFolder: FileSystemDirectoryHandle | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function showSafetyCopies(view: SafetyCopiesView | null, bringBackFolder?: FileSystemDirectoryHandle | null): void {
  open = view;
  initialBringBackFolder = view === 'bring-back' ? (bringBackFolder ?? null) : null;
  for (const listener of [...listeners]) listener();
}
export function takeInitialBringBackFolder(): FileSystemDirectoryHandle | null {
  const folder = initialBringBackFolder;
  initialBringBackFolder = null;
  return folder;
}
export const useSafetyCopiesView = (): SafetyCopiesView | null => useSyncExternalStore(subscribe, () => open);
export const SAFETY_COPIES_COMMAND = 'Safety Copies…';
export const BRING_BACK_COMMAND = 'Bring Back Projects…';
