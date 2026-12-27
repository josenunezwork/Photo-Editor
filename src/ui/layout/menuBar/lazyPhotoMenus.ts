/**
 * The menus only an open photo has (Image, Layer, Select, Filter), the list Search Commands shows and the next steps
 * read from it. Projects shows none of them, so start-up carries this doorway. The code comes as soon as a photo starts
 * to open or the editor shows, and in any case right after the first screen: `AutomationRoot` waits for it, so the
 * automation bridge never sees a command list with half its commands.
 */
import { useEffect, useSyncExternalStore } from 'react';

import { registerEditorEntryWarmup } from '@/lib/shell/hubOpenTransition';
import type { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { MENU_BAR_COPY } from '@/ui/layout/menuBarCopy';

interface PhotoMenusState {
  readonly menus: typeof import('./photoMenus') | null;
  readonly failed: boolean;
}

let state: PhotoMenusState = { menus: null, failed: false };
let loading: Promise<void> | null = null;
let failure: unknown = null;
const listeners = new Set<() => void>();

function publish(next: PhotoMenusState): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

/** One request however many ask. It never rejects; a failed one is forgotten, so the next wish tries again. */
export function loadPhotoMenus(): Promise<void> {
  return loading ??= import('./photoMenus').then(
    (menus) => publish({ menus, failed: false }),
    (error: unknown) => {
      loading = null;
      failure = error;
      publish({ menus: null, failed: true });
    },
  );
}

/** For what cannot show without them: rejects when they could not be fetched, so the surface says so and offers Retry. */
export async function requirePhotoMenus(): Promise<void> {
  await loadPhotoMenus();
  if (!state.menus) throw failure;
}

/** For a chosen row. The menus are here before a photo shows, so null means they could not be fetched: it says so and asks again. */
export function photoMenusForRow(actions: ReturnType<typeof useCanvasActions>): PhotoMenusState['menus'] {
  if (!state.menus) {
    void loadPhotoMenus();
    actions?.showToast(MENU_BAR_COPY.commandDidNotLoad, 'refused');
  }
  return state.menus;
}

registerEditorEntryWarmup(() => { void loadPhotoMenus(); });

const readPhotoMenus = () => state;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function usePhotoMenus(wanted: boolean): PhotoMenusState {
  useEffect(() => {
    if (wanted) void loadPhotoMenus();
  }, [wanted]);
  return useSyncExternalStore(subscribe, readPhotoMenus);
}
