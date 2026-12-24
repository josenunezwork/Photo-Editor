/** The one download that holds the editor's chrome: the bars and panels `AppShell` seats and the controls over the photo. */
import { SurfaceGroup } from './LazySurfaceBoundary';

let pending: Promise<typeof import('./lazyEditorChrome')> | null = null;

export function importEditorChrome(): Promise<typeof import('./lazyEditorChrome')> {
  pending ??= import('./lazyEditorChrome').catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}

/** One file holds them all, so a missing file is one notice with one Try Again. */
export const editingTools = new SurfaceGroup('Editing Tools');
