import { useSyncExternalStore, type RefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import type { CableSearch } from '@/lib/cables/findCables';
import { publishSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import type { ShowNotification } from '@/lib/platform/notifications';
import { useEditorStore } from '@/state/editorStore';
import type { WholeLayerPixelOpRun } from '@/ui/canvas/pixelOps/wholeLayerPixelOpRun';

export type ActiveFindOverlay = 'none' | 'specks' | 'cables';
export interface InitialCableSearch { readonly documentId: string; readonly layerId: string; readonly search: CableSearch }
/** What the canvas lends the finders to keep their work with, whether a window stands open or a program gave the values. */
export interface FindPorts {
  readonly commitLayerTileCommand: WholeLayerPixelOpRun['commitLayerTileCommand'];
  readonly compositorRef: RefObject<Compositor | null>;
  readonly dirtyRef: { current: boolean };
  readonly editIsActive: () => boolean;
  readonly showToast: ShowNotification;
}
type CableProbe = (signal: AbortSignal) => Promise<{ readonly count: number } | null>;

let active: ActiveFindOverlay = 'none', pendingInitial: InitialCableSearch | null = null, lastRemovedCount: number | null = null, activeProbe: CableProbe | null = null, ports: FindPorts | null = null;
const listeners = new Set<() => void>();
const setOverlay = (next: ActiveFindOverlay) => {
  if (active === next) return;
  active = next;
  publishSelectionOverlayActive('find-specks', next !== 'none');
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const openOverlay = (kind: 'specks' | 'cables') => {
  const s = useEditorStore.getState();
  if (!s.document) return;
  if (s.quickMaskActive) s.toggleQuickMask();
  setOverlay(kind);
};

export const getActiveFindOverlay = (): ActiveFindOverlay => active;
export const openFindSpecks = (): void => openOverlay('specks');
export const closeFindSpecks = (): void => { if (active === 'specks') setOverlay('none'); };
export const useFindSpecksOpen = (): boolean => useSyncExternalStore(subscribe, () => active === 'specks');
export const useFindCablesOpen = (): boolean => useSyncExternalStore(subscribe, () => active === 'cables');
export const useAnyFindOverlayOpen = (): boolean => useSyncExternalStore(subscribe, () => active !== 'none');
export function openFindCables(initial?: InitialCableSearch): void { pendingInitial = initial ?? null; lastRemovedCount = null; openOverlay('cables'); }
export function closeFindCables(removedCount?: number): void { pendingInitial = null; lastRemovedCount = removedCount && removedCount > 0 ? removedCount : null; if (active === 'cables') setOverlay('none'); }
export function takeInitialCableSearch(): InitialCableSearch | null { const v = pendingInitial; pendingInitial = null; return v; }
export function takeLastRemovedCablesCount(): number | null { const v = lastRemovedCount; lastRemovedCount = null; return v; }
export function registerCableProbe(probe: CableProbe | null): () => void { activeProbe = probe; return () => { if (activeProbe === probe) activeProbe = null; }; }
export const hasCableProbe = (): boolean => activeProbe !== null;
export async function openFindCablesIfFound(signal: AbortSignal): Promise<number> {
  if (!activeProbe || signal.aborted) return 0;
  try { return (await activeProbe(signal))?.count ?? 0; } catch { return 0; }
}
export function registerFindPorts(next: FindPorts): () => void { ports = next; return () => { if (ports === next) ports = null; }; }
export const findPorts = (): FindPorts | null => ports;
